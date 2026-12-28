-- 회원 상품 등록 → 최종 관리자 승인 → 쇼핑몰 노출 (다니엘 12/28 '설계부터 만들기')
-- 실제 돈·주문은 없음. 승인된 상품은 판매처 링크로 이동만 한다.
begin;
create table if not exists public.member_products(
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 200),
  url text not null check (url ~ '^https://[^/\s]+\.[^/\s]+' and char_length(url) <= 1000),
  price_krw integer not null check (price_krw between 1 and 100000000),
  description text not null default '' check (char_length(description) <= 2000),
  images jsonb not null default '[]' check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 2 and octet_length(images::text) <= 900000),
  status text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
  review_note text,
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.member_products enable row level security;
revoke all on public.member_products from anon, authenticated;

-- 쇼핑몰 목록용 모양(기존 상품과 같은 필드). id는 하이픈 없는 32자리라 상품평·AI mall- 주문과도 맞는다.
create or replace function public.fosej_member_product_json(m public.member_products, p_owner_name text, p_full boolean) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', replace(m.id::text,'-',''), 'memberProductId', m.id, 'name', m.name, 'url', m.url, 'sellingPrice', m.price_krw,
    'description', m.description, 'images', m.images, 'status', case m.status when 'removed' then 'rejected' else m.status end,
    'ownerId', m.owner_id, 'ownerName', p_owner_name, 'category', '회원 등록 상품', 'hubDomain', 'goods', 'revision', m.revision,
    'created', m.created_at, 'priceRecordedAt', m.updated_at, 'memberSubmitted', true)
  || case when p_full then jsonb_build_object('reviewNote', m.review_note, 'reviewedAt', m.reviewed_at) else '{}'::jsonb end
$$;

-- 목록: 손님·회원은 승인된 것 + 내가 올린 것, 최종 관리자는 전부(지운 것 제외)
create or replace function public.fosej_member_products_v1() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me profiles; is_owner boolean := false;
begin
  if auth.uid() is not null then select * into me from profiles where id = auth.uid() and status = 'active'; is_owner := found and me.role = 'owner'; end if;
  return coalesce((select jsonb_agg(fosej_member_product_json(m, fosej_mask(p.name), is_owner or m.owner_id = me.id) order by m.updated_at desc)
    from member_products m join profiles p on p.id = m.owner_id
    where m.status <> 'removed' and (m.status = 'approved' or is_owner or m.owner_id = me.id)), '[]'::jsonb);
end $$;

-- 등록·수정: 회원이 올리면 검토 대기, 최종 관리자가 올리면 바로 승인. 수정하면 다시 검토.
create or replace function public.fosej_member_product_submit(p_id uuid, p_name text, p_url text, p_price integer, p_description text, p_images jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); m member_products; nm text := trim(coalesce(p_name,'')); u text := trim(coalesce(p_url,'')); img jsonb := coalesce(p_images,'[]'::jsonb); st text;
begin
  if char_length(nm) not between 2 and 200 then perform fosej_fail('상품 이름은 2~200자로 입력해 주세요.'); end if;
  if u !~ '^https://[^/\s]+\.[^/\s]+' or char_length(u) > 1000 then perform fosej_fail('판매처 상품 주소는 https:// 로 시작해야 합니다.'); end if;
  if u ~* '^https://([a-z0-9-]+\.)*suriking\.kr(/|$)' then perform fosej_fail('이 쇼핑몰 주소가 아니라 실제 판매처 상품 주소를 넣어 주세요.'); end if;
  if p_price is null or p_price not between 1 and 100000000 then perform fosej_fail('가격을 원 단위 숫자로 입력해 주세요.'); end if;
  if jsonb_typeof(img) <> 'array' or jsonb_array_length(img) > 2 or octet_length(img::text) > 900000 then perform fosej_fail('사진은 2장 이하, 합쳐서 약 0.9MB 이하로 올려 주세요.'); end if;
  if exists (select 1 from jsonb_array_elements_text(img) x where x !~ '^(https://|data:image/(jpeg|png|webp);base64,)') then perform fosej_fail('사진 형식을 확인해 주세요.'); end if;
  st := case when me.role = 'owner' then 'approved' else 'pending' end;
  if p_id is null then
    if me.role <> 'owner' and (select count(*) from member_products where owner_id = me.id and status = 'pending') >= 5 then perform fosej_fail('검토를 기다리는 상품이 5개 있습니다. 검토가 끝난 뒤 더 올려 주세요.'); end if;
    if me.role <> 'owner' and (select count(*) from member_products where owner_id = me.id and created_at > now() - interval '1 day') >= 10 then perform fosej_fail('하루에 10개까지 올릴 수 있습니다.'); end if;
    if exists (select 1 from member_products where owner_id = me.id and url = u and status in ('pending','approved')) then perform fosej_fail('같은 판매처 주소로 이미 올린 상품이 있습니다.'); end if;
    insert into member_products(owner_id, name, url, price_krw, description, images, status, reviewed_at)
      values (me.id, nm, u, p_price, left(coalesce(p_description,''),2000), img, st, case when st='approved' then now() end) returning * into m;
  else
    select * into m from member_products where id = p_id for update;
    if not found or m.status = 'removed' or (m.owner_id <> me.id and me.role <> 'owner') then perform fosej_fail('수정할 상품을 찾을 수 없습니다.'); end if;
    update member_products set name = nm, url = u, price_krw = p_price, description = left(coalesce(p_description,''),2000), images = img,
      status = case when me.role = 'owner' then 'approved' else 'pending' end, revision = revision + 1, updated_at = now(),
      review_note = case when me.role = 'owner' then review_note else null end, reviewed_at = case when me.role = 'owner' then now() else null end
      where id = m.id returning * into m;
  end if;
  -- 상품평·AI 주문용 목록(public.products): 승인된 것만 공개
  insert into products(id, name, url, price_krw, active) values (replace(m.id::text,'-',''), m.name, m.url, m.price_krw, m.status = 'approved')
    on conflict (id) do update set name = excluded.name, url = excluded.url, price_krw = excluded.price_krw, active = excluded.active;
  insert into audit_log(actor, action, target) values (me.id, case when p_id is null then '회원 상품 등록' else '회원 상품 수정' end, m.id::text);
  return fosej_member_product_json(m, fosej_mask(me.name), true);
end $$;

-- 검토: 최종 관리자만. 승인하면 쇼핑몰에 보이고 판매처로 이동 가능, 보류하면 안 보임.
create or replace function public.fosej_member_product_review(p_id uuid, p_approve boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_owner(); m member_products; n text := trim(coalesce(p_note,''));
begin
  select * into m from member_products where id = p_id for update;
  if not found or m.status = 'removed' then perform fosej_fail('검토할 상품을 찾을 수 없습니다.'); end if;
  if p_approve is not true and char_length(n) < 2 then perform fosej_fail('보류할 때는 이유를 2자 이상 적어 주세요.'); end if;
  update member_products set status = case when p_approve then 'approved' else 'rejected' end, review_note = nullif(left(n,300),''), reviewed_at = now(), updated_at = now()
    where id = m.id returning * into m;
  update products set active = (m.status = 'approved') where id = replace(m.id::text,'-','');
  insert into audit_log(actor, action, target) values (me.id, case when p_approve then '회원 상품 승인' else '회원 상품 보류' end, m.id::text);
  return fosej_member_product_json(m, null, true);
end $$;

-- 삭제: 등록한 회원 또는 최종 관리자. 기록은 남기고 쇼핑몰에서만 내린다.
create or replace function public.fosej_member_product_remove(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); m member_products;
begin
  select * into m from member_products where id = p_id for update;
  if not found or m.status = 'removed' or (m.owner_id <> me.id and me.role <> 'owner') then perform fosej_fail('지울 상품을 찾을 수 없습니다.'); end if;
  update member_products set status = 'removed', updated_at = now() where id = m.id;
  update products set active = false where id = replace(m.id::text,'-','');
  insert into audit_log(actor, action, target) values (me.id, '회원 상품 삭제', m.id::text);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.fosej_member_product_json(public.member_products, text, boolean) from public, anon, authenticated;
revoke all on function public.fosej_member_products_v1(), public.fosej_member_product_submit(uuid,text,text,integer,text,jsonb),
  public.fosej_member_product_review(uuid,boolean,text), public.fosej_member_product_remove(uuid) from public;
grant execute on function public.fosej_member_products_v1() to anon, authenticated;
grant execute on function public.fosej_member_product_submit(uuid,text,text,integer,text,jsonb), public.fosej_member_product_review(uuid,boolean,text),
  public.fosej_member_product_remove(uuid) to authenticated;
commit;
