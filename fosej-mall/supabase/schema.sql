-- FOSEJ Mall · Supabase 회원·FJ 장부 (v1, 2026-12-17)
-- Supabase 대시보드 → SQL Editor에 통째로 붙여 넣고 Run 하세요. 여러 번 실행해도 안전합니다.
-- 회원은 표를 직접 읽거나 고칠 수 없고(RLS, 정책 없음), 아래 함수로만 FJ가 움직입니다.


create table if not exists public.app_settings(key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.profiles(
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text not null,
  role text not null default 'operator' check (role in ('owner','operator')),
  status text not null default 'active' check (status in ('active','suspended')),
  balance bigint not null default 0 check (balance >= 0),
  pending_signup_bonus bigint not null default 0,
  bonus_granted boolean not null default false,
  created_at timestamptz not null default now());
alter table public.profiles add column if not exists witness_opt boolean not null default false;
alter table public.profiles add column if not exists witness_opt_at timestamptz;
create table if not exists public.signup_claims(email_hash text primary key, created_at timestamptz not null default now());
create table if not exists public.transfers(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount bigint not null check (amount <> 0),
  title text not null,
  kind text,
  related_id text,
  day date,
  target_key text,
  created_at timestamptz not null default now());
create index if not exists transfers_user on public.transfers(user_id, created_at);
create unique index if not exists transfers_attend_once on public.transfers(user_id, day) where kind = 'attendance';
create unique index if not exists transfers_review_once on public.transfers(user_id, target_key) where kind = 'review';
create table if not exists public.products(id text primary key, name text not null, url text not null, active boolean not null default true);
create table if not exists public.product_reviews(
  id uuid primary key default gen_random_uuid(),
  product_id text not null references public.products(id),
  user_id uuid not null references public.profiles(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  body text not null check (char_length(body) between 1 and 2000),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz, removed_by uuid);
create unique index if not exists reviews_request on public.product_reviews(user_id, request_id);
create unique index if not exists reviews_one_live on public.product_reviews(user_id, product_id) where removed_at is null;
create table if not exists public.redemptions(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount bigint not null, item text not null, month text not null,
  status text not null default 'requested' check (status in ('requested','fulfilled','rejected')),
  requested_at timestamptz not null default now(), processed_at timestamptz, note text);
create table if not exists public.audit_log(id bigserial primary key, actor uuid, action text not null, target text, created_at timestamptz not null default now());

alter table public.app_settings enable row level security;
alter table public.profiles enable row level security;
alter table public.signup_claims enable row level security;
alter table public.transfers enable row level security;
alter table public.products enable row level security;
alter table public.product_reviews enable row level security;
alter table public.redemptions enable row level security;
alter table public.audit_log enable row level security;
revoke all on public.app_settings, public.profiles, public.signup_claims, public.transfers, public.products, public.product_reviews, public.redemptions, public.audit_log from anon, authenticated;

insert into public.app_settings(key,value) values ('redeem','{"enabled":false,"monthlyBudget":0}') on conflict (key) do nothing;
-- FJ 보상 스위치 (2026-12-18): 보상 여부와 기준은 회원 전체 협의 후 결정. 그전까지 꺼 둠(가입·출석·상품평·이동 보상, 상품권 교환 모두 중지).
insert into public.app_settings(key,value) values ('rewards','{"enabled":false}') on conflict (key) do nothing;

-- ---------- 내부 함수 ----------
create or replace function public.fosej_rewards_on() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'enabled')::boolean from app_settings where key = 'rewards'), false) $$;
create or replace function public.fosej_fail(msg text, code text default 'P0001') returns void language plpgsql as $$ begin raise exception using message = msg, errcode = code; end $$;
create or replace function public.fosej_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Seoul')::date $$;
create or replace function public.fosej_mask(n text) returns text language sql immutable as $$ select left(coalesce(nullif(trim(n),''),'회원'),1) || repeat('*', least(2, greatest(1, char_length(coalesce(nullif(trim(n),''),'회원'))-1))) $$;

create or replace function public.fosej_transfer(p_user uuid, p_amount bigint, p_title text, p_kind text default null, p_related text default null, p_day date default null, p_target text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update profiles set balance = balance + p_amount where id = p_user;
  insert into transfers(user_id, amount, title, kind, related_id, day, target_key) values (p_user, p_amount, left(p_title,160), p_kind, p_related, p_day, p_target);
end $$;

-- 로그인한 활동 회원 (행 잠금으로 동시 요청을 한 줄로 세움)
create or replace function public.fosej_member() returns public.profiles language plpgsql security definer set search_path = public as $$
declare me profiles;
begin
  if auth.uid() is null then perform fosej_fail('로그인이 필요합니다.'); end if;
  select * into me from profiles where id = auth.uid() for update;
  if not found or me.status <> 'active' then perform fosej_fail('활동 중인 회원만 이용할 수 있습니다.'); end if;
  return me;
end $$;
create or replace function public.fosej_owner() returns public.profiles language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member();
begin if me.role <> 'owner' then perform fosej_fail('최종 관리자만 할 수 있습니다.'); end if; return me; end $$;

-- 가입 보너스: 회원 수 구간별 (정책 v1.0). 메일 인증을 마친 뒤 절반 지급, 나머지는 첫 상품평 때 지급.
create or replace function public.fosej_signup_amount() returns bigint language sql stable security definer set search_path = public as $$
  select case when n < 10000 then 20000 when n < 50000 then 10000 when n < 200000 then 5000 when n < 1000000 then 3000 when n < 5000000 then 2000 else 200 end
  from (select count(*) n from profiles) c $$;

create or replace function public.fosej_grant_signup(p_user uuid) returns void language plpgsql security definer set search_path = public as $$
declare me profiles; total bigint; first bigint; h text;
begin
  select * into me from profiles where id = p_user for update;
  if not found or me.bonus_granted or me.role = 'owner' then return; end if;
  if not fosej_rewards_on() then return; end if;
  h := encode(sha256(convert_to(lower(me.email), 'UTF8')), 'hex');  -- PostgreSQL 기본 함수(확장 불필요)
  update profiles set bonus_granted = true where id = p_user;
  if exists (select 1 from signup_claims where email_hash = h) then return; end if;
  insert into signup_claims(email_hash) values (h);
  total := fosej_signup_amount(); first := total / 2;
  perform fosej_transfer(p_user, first, '신규 가입 보너스');
  update profiles set pending_signup_bonus = total - first where id = p_user;
end $$;

-- auth.users 와 연결: 가입하면 프로필 생성(동의 필수), 메일 인증되면 보너스
create or replace function public.fosej_on_auth_user() returns trigger language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if tg_op = 'INSERT' then
    if coalesce(new.raw_user_meta_data->>'consent','') <> 'true' then
      raise exception '이메일 비공개 및 공개 회원 정보 안내에 동의해 주세요.';
    end if;
    nm := left(trim(coalesce(new.raw_user_meta_data->>'name','')), 40);
    if nm = '' then nm := '회원'; end if;
    insert into profiles(id, name, email) values (new.id, nm, lower(new.email)) on conflict (id) do nothing;
    insert into audit_log(actor, action, target) values (new.id, '회원가입', new.id::text);
  end if;
  if new.email_confirmed_at is not null and (tg_op = 'INSERT' or old.email_confirmed_at is null) then
    perform fosej_grant_signup(new.id);
  end if;
  if tg_op = 'UPDATE' and new.email is distinct from old.email then
    update profiles set email = lower(new.email) where id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists fosej_auth_user on auth.users;
create trigger fosej_auth_user after insert or update on auth.users for each row execute function public.fosej_on_auth_user();

-- ---------- 회원 기능 ----------
create or replace function public.fosej_attend() returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); d date := fosej_today(); s int := 0; x date; bonus int := 0;
begin
  if not fosej_rewards_on() then perform fosej_fail('FJ 보상은 회원 전체 협의 후 결정하며, 지금은 출석 보상을 시행하지 않습니다.'); end if;
  if me.role = 'owner' then perform fosej_fail('최종 관리자 계정은 출석 보상 대상이 아닙니다.'); end if;
  if exists (select 1 from transfers where user_id = me.id and kind = 'attendance' and day = d) then return jsonb_build_object('amount',0,'reason','already'); end if;
  perform fosej_transfer(me.id, 10, '출석 보상', 'attendance', d::text, d);
  x := d; while exists (select 1 from transfers where user_id = me.id and kind = 'attendance' and day = x) loop s := s + 1; x := x - 1; end loop;
  if s > 0 and s % 7 = 0 then perform fosej_transfer(me.id, 30, '연속 출석 '||s||'일 보너스', 'attendance-bonus', d::text, d); bonus := 30; end if;
  return jsonb_build_object('amount', 10 + bonus, 'streak', s);
end $$;

create or replace function public.fosej_add_review(p_product text, p_rating int, p_text text, p_request uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); p products; r product_reviews; paid bigint := 0; reason text := 'paid'; t text := trim(coalesce(p_text,''));
begin
  select * into p from products where id = p_product and active;
  if not found then perform fosej_fail('공개 상품을 찾을 수 없습니다.'); end if;
  if p_rating is null or p_rating not between 1 and 5 then perform fosej_fail('별점은 1~5점으로 선택해 주세요.'); end if;
  if t = '' or char_length(t) > 2000 then perform fosej_fail('상품평은 1~2,000자로 입력해 주세요.'); end if;
  if p_request is null then perform fosej_fail('등록 요청을 다시 확인해 주세요.'); end if;
  select * into r from product_reviews where user_id = me.id and request_id = p_request;
  if found then return jsonb_build_object('id', r.id, 'duplicate', true, 'reward', 0, 'rewardReason', 'duplicate'); end if;
  if exists (select 1 from product_reviews where user_id = me.id and product_id = p.id and removed_at is null) then
    perform fosej_fail('이 상품에 이미 상품평을 작성했습니다. 삭제 후 다시 작성할 수 있습니다.'); end if;
  insert into product_reviews(product_id, user_id, rating, body, request_id) values (p.id, me.id, p_rating, t, p_request) returning * into r;
  if not fosej_rewards_on() then
    insert into audit_log(actor, action, target) values (me.id, '상품평 등록', r.id::text);
    return jsonb_build_object('id', r.id, 'reward', 0, 'rewardReason', 'paused');
  end if;
  -- 남은 가입 보너스 2차 지급(첫 활동 확인)
  if me.pending_signup_bonus > 0 then
    perform fosej_transfer(me.id, me.pending_signup_bonus, '신규 가입 보너스 2차 · 첫 활동 확인');
    update profiles set pending_signup_bonus = 0 where id = me.id;
  end if;
  if exists (select 1 from transfers where user_id = me.id and kind = 'review' and target_key = p.url) then reason := 'already-paid';
  else perform fosej_transfer(me.id, 10, '상품평·의견 작성 보상 · '||p.name, 'review', p.id, null, p.url); paid := 10; end if;
  insert into audit_log(actor, action, target) values (me.id, '상품평 등록', r.id::text);
  return jsonb_build_object('id', r.id, 'reward', paid, 'rewardReason', reason);
end $$;

create or replace function public.fosej_remove_review(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); r product_reviews;
begin
  select * into r from product_reviews where id = p_id for update;
  if not found then perform fosej_fail('상품평을 찾을 수 없습니다.'); end if;
  if r.user_id <> me.id and me.role <> 'owner' then perform fosej_fail('작성자 또는 최종 관리자만 삭제할 수 있습니다.'); end if;
  if r.removed_at is null then update product_reviews set removed_at = now(), removed_by = me.id where id = p_id;
    insert into audit_log(actor, action, target) values (me.id, '상품평 삭제', p_id::text); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.fosej_reviews(p_product text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('count', count(*), 'average', coalesce(avg(r.rating),0),
    'items', coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'productId', r.product_id, 'userId', r.user_id, 'rating', r.rating, 'text', r.body, 'date', r.created_at, 'authorName', fosej_mask(p.name)) order by r.created_at desc) filter (where r.id is not null), '[]'))
  from product_reviews r join profiles p on p.id = r.user_id where r.product_id = p_product and r.removed_at is null $$;

create or replace function public.fosej_redeem_month_used(p_user uuid default null) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount),0) from redemptions where status in ('requested','fulfilled') and month = to_char(fosej_today(),'YYYY-MM') and (p_user is null or user_id = p_user) $$;

create or replace function public.fosej_request_redemption(p_amount bigint, p_item text default 'mobile-giftcard') returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); s jsonb; r redemptions;
begin
  if not fosej_rewards_on() then perform fosej_fail('상품권 교환은 시행하지 않습니다. FJ 보상 기준은 회원 전체 협의 후 결정합니다.'); end if;
  if me.role = 'owner' then perform fosej_fail('최종 관리자 계정은 상품권 교환을 신청할 수 없습니다.'); end if;
  perform 1 from app_settings where key = 'redeem' for update;
  select value into s from app_settings where key = 'redeem';
  if not coalesce((s->>'enabled')::boolean, false) then perform fosej_fail('이번 달 상품권 교환이 열려 있지 않습니다.'); end if;
  if coalesce(p_item,'') <> 'mobile-giftcard' then perform fosej_fail('교환 상품을 확인해 주세요.'); end if;
  if p_amount is null or p_amount < 5000 or p_amount % 1000 <> 0 then perform fosej_fail('5,000 FJ 이상, 1,000 FJ 단위로 신청해 주세요.'); end if;
  if me.balance < p_amount then perform fosej_fail('보유 FJ가 부족합니다.'); end if;
  if fosej_redeem_month_used(me.id) + p_amount > 10000 then perform fosej_fail('한 달 교환 한도는 1인 10,000 FJ입니다.'); end if;
  if fosej_redeem_month_used() + p_amount > coalesce((s->>'monthlyBudget')::bigint,0) then perform fosej_fail('이번 달 교환 예산이 모두 소진되었습니다. 다음 달에 다시 신청해 주세요.'); end if;
  if (select count(*) from redemptions where user_id = me.id and status = 'requested') >= 3 then perform fosej_fail('처리 대기 중인 신청이 많습니다. 처리 후 다시 신청해 주세요.'); end if;
  insert into redemptions(user_id, amount, item, month) values (me.id, p_amount, p_item, to_char(fosej_today(),'YYYY-MM')) returning * into r;
  perform fosej_transfer(me.id, -p_amount, '상품권 교환 신청 · 모바일 상품권(이메일 발송)', 'redeem', r.id::text);
  insert into audit_log(actor, action, target) values (me.id, '상품권 교환 신청 '||p_amount||' FJ', r.id::text);
  return jsonb_build_object('id', r.id, 'amount', p_amount);
end $$;


-- 외부 판매처 이동 리워드: 100 FJ, 같은 링크 하루 1회, 하루 최대 10회(한국시간). 최종 관리자는 제외.
create or replace function public.fosej_visit(p_product text) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); p products; d date := fosej_today(); n int;
begin
  select * into p from products where id = p_product and active;
  if not found then perform fosej_fail('공개된 판매처 링크가 없습니다.'); end if;
  if not fosej_rewards_on() then return jsonb_build_object('amount', 0, 'reason', 'paused'); end if;
  if me.role = 'owner' then return jsonb_build_object('amount', 0, 'reason', 'owner'); end if;
  if exists (select 1 from transfers where user_id = me.id and kind = 'visit' and day = d and target_key = p.url) then return jsonb_build_object('amount', 0, 'reason', 'duplicate'); end if;
  select count(*) into n from transfers where user_id = me.id and kind = 'visit' and day = d;
  if n >= 10 then return jsonb_build_object('amount', 0, 'reason', 'daily-limit'); end if;
  perform fosej_transfer(me.id, 100, '외부 사이트 이동 리워드 · '||p.name, 'visit', p.id, d, p.url);
  return jsonb_build_object('amount', 100, 'reason', 'paid', 'count', n + 1);
end $$;
create unique index if not exists transfers_visit_once on public.transfers(user_id, day, target_key) where kind = 'visit';

-- ---------- 최종 관리자 기능 ----------
create or replace function public.fosej_admin_review_redemption(p_id uuid, p_action text, p_note text) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_owner(); r redemptions; n text := trim(coalesce(p_note,''));
begin
  select * into r from redemptions where id = p_id for update;
  if not found then perform fosej_fail('신청을 찾을 수 없습니다.'); end if;
  if r.status <> 'requested' then perform fosej_fail('이미 처리된 신청입니다.'); end if;
  if n = '' or char_length(n) > 300 then perform fosej_fail('처리 메모(발송 내역 또는 반려 사유)를 300자 이내로 입력해 주세요.'); end if;
  if p_action = 'fulfill' then update redemptions set status = 'fulfilled', processed_at = now(), note = n where id = p_id;
  elsif p_action = 'reject' then update redemptions set status = 'rejected', processed_at = now(), note = n where id = p_id;
    perform fosej_transfer(r.user_id, r.amount, '상품권 교환 반려 · FJ 반환', 'redeem-refund', r.id::text);
  else perform fosej_fail('처리 방식을 선택해 주세요.'); end if;
  insert into audit_log(actor, action, target) values (me.id, '상품권 교환 '||case when p_action='fulfill' then '발송 완료' else '반려' end, p_id::text);
  return jsonb_build_object('id', p_id, 'status', case when p_action='fulfill' then 'fulfilled' else 'rejected' end);
end $$;

create or replace function public.fosej_admin_configure_redeem(p_enabled boolean, p_budget bigint, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_owner(); used bigint; v jsonb;
begin
  if p_budget is null or p_budget < 0 or p_budget > 100000000 then perform fosej_fail('월 교환 예산은 0원 이상 1억 원 이하의 정수로 입력해 주세요.'); end if;
  if p_enabled is null then perform fosej_fail('교환 열기 여부를 선택해 주세요.'); end if;
  if p_enabled and coalesce(p_confirm,false) is not true then perform fosej_fail('실제 광고·제휴 수입으로 예산을 확보했는지 확인해 주세요.'); end if;
  perform 1 from app_settings where key = 'redeem' for update;
  used := fosej_redeem_month_used();
  if p_budget < used then perform fosej_fail('이번 달 이미 접수·발송된 교환이 '||to_char(used,'FM999,999,999')||'원이라 그보다 낮게 설정할 수 없습니다.'); end if;
  v := jsonb_build_object('enabled', p_enabled, 'monthlyBudget', p_budget, 'updatedAt', now());
  update app_settings set value = v, updated_at = now() where key = 'redeem';
  insert into audit_log(actor, action, target) values (me.id, '상품권 교환 설정: '||case when p_enabled then '열기' else '닫기' end||' · 월 예산 '||p_budget||'원', 'redemption-settings');
  return v;
end $$;

create or replace function public.fosej_admin_member_status(p_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_owner();
begin
  if p_status not in ('active','suspended') then perform fosej_fail('회원 상태를 확인해 주세요.'); end if;
  if p_id = me.id then perform fosej_fail('최종 관리자 본인의 상태는 바꿀 수 없습니다.'); end if;
  update profiles set status = p_status where id = p_id and role <> 'owner';
  if not found then perform fosej_fail('회원을 찾을 수 없습니다.'); end if;
  insert into audit_log(actor, action, target) values (me.id, '회원 상태 변경: '||p_status, p_id::text);
  return jsonb_build_object('ok', true);
end $$;

-- ---------- 화면 상태 ----------
create or replace function public.fosej_state() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me profiles; is_owner boolean := false; s jsonb; d date := fosej_today(); st int := 0; x date; out jsonb;
begin
  if auth.uid() is not null then select * into me from profiles where id = auth.uid() and status = 'active'; end if;
  is_owner := me.id is not null and me.role = 'owner';
  select value into s from app_settings where key = 'redeem';
  if me.id is not null then
    x := d; if not exists (select 1 from transfers where user_id = me.id and kind='attendance' and day = x) then x := x - 1; end if;
    while exists (select 1 from transfers where user_id = me.id and kind='attendance' and day = x) loop st := st + 1; x := x - 1; end loop;
  end if;
  out := jsonb_build_object(
    'me', case when me.id is null then null else jsonb_build_object('id', me.id, 'name', me.name, 'email', me.email, 'role', me.role, 'status', me.status, 'balance', me.balance, 'created', me.created_at, 'referrerId', '', 'pendingSignupBonus', me.pending_signup_bonus, 'witnessOpt', me.witness_opt) end,
    'permissions', jsonb_build_object('canContribute', me.id is not null, 'canManage', is_owner),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', case when is_owner or p.id = me.id then p.name else fosej_mask(p.name) end, 'role', p.role, 'status', p.status, 'balance', p.balance,
        'created', case when is_owner or p.id = me.id then p.created_at::text else to_char(p.created_at at time zone 'Asia/Seoul','YYYY-MM-DD') end, 'referrerId', '') || case when is_owner then jsonb_build_object('email', p.email) else '{}' end order by p.created_at)
      from profiles p where is_owner or p.status = 'active'), '[]'),
    'transfers', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'userId', t.user_id, 'amount', t.amount, 'title', t.title, 'relatedId', coalesce(t.related_id,''), 'date', t.created_at, 'kind', t.kind, 'day', t.day) order by t.created_at)
      from (select * from transfers where is_owner or user_id = me.id order by created_at desc limit 500) t), '[]'),
    'visitRewards', case when me.id is null then null else (select jsonb_build_object('count', count(*), 'earned', coalesce(sum(amount),0), 'amount', 100, 'limit', 10) from transfers where user_id = me.id and kind = 'visit' and day = d) end,
    'signupTier', jsonb_build_object('signup', fosej_signup_amount(), 'referral', 0, 'stage', 1),
    'memberCount', (select count(*) from profiles where status = 'active'),
    'memberCoins', (select coalesce(sum(balance),0) from profiles),
    'rewardsPaused', not fosej_rewards_on(),
    'rewards', jsonb_build_object(
      'attendance', case when me.id is null then null else jsonb_build_object('checkedToday', exists (select 1 from transfers where user_id = me.id and kind='attendance' and day = d), 'streak', st, 'amount', 10, 'streakDays', 7, 'streakBonus', 30) end,
      'redeem', jsonb_build_object('enabled', coalesce((s->>'enabled')::boolean,false), 'min', 5000, 'unit', 1000, 'userMonthly', 10000,
          'budgetLeft', greatest(0, coalesce((s->>'monthlyBudget')::bigint,0) - fosej_redeem_month_used()), 'month', to_char(d,'YYYY-MM'),
          'items', jsonb_build_object('mobile-giftcard','모바일 상품권(이메일 발송)'), 'myMonth', case when me.id is null then 0 else fosej_redeem_month_used(me.id) end)
        || case when is_owner then jsonb_build_object('monthlyBudget', coalesce((s->>'monthlyBudget')::bigint,0), 'monthUsed', fosej_redeem_month_used()) else '{}' end,
      'redemptions', case when me.id is null then null else coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'userId', r.user_id, 'amount', r.amount, 'item', r.item, 'month', r.month, 'status', r.status, 'requestedAt', r.requested_at, 'processedAt', r.processed_at, 'note', r.note) order by r.requested_at desc) from redemptions r where r.user_id = me.id), '[]') end)
      || case when is_owner then jsonb_build_object('adminRedemptions', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'userId', r.user_id, 'userName', p.name, 'userEmail', p.email, 'amount', r.amount, 'item', r.item, 'month', r.month, 'status', r.status, 'requestedAt', r.requested_at, 'processedAt', r.processed_at, 'note', r.note) order by r.requested_at desc) from redemptions r join profiles p on p.id = r.user_id), '[]')) else '{}' end);
  if is_owner then out := out || jsonb_build_object('audit', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'target', a.target, 'actorId', a.actor, 'date', a.created_at) order by a.id desc) from (select * from audit_log order by id desc limit 200) a), '[]')); end if;
  return out;
end $$;



-- ---------- 정보공유 게시판 (2026-12-17) ----------
-- 글·첨부는 공개. 첨부는 최대 3개·합계 2MB, PDF·TXT·CSV·PNG·JPG·WEBP(파일 앞부분으로 형식 확인). 작성자·최종 관리자만 삭제(목록에서 숨김).
create table if not exists public.board_posts(
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null, title text not null, body text not null,
  views bigint not null default 0, created_at timestamptz not null default now(),
  removed_at timestamptz, removed_by uuid);
create unique index if not exists board_posts_request on public.board_posts(author_id, request_id);
create table if not exists public.board_files(
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.board_posts(id) on delete cascade,
  name text not null, size int not null, data bytea not null, created_at timestamptz not null default now());
alter table public.board_posts add column if not exists edited_at timestamptz;
alter table public.board_posts add column if not exists edited_by uuid;
-- 게시글 수정 이력(수정 전 내용을 보관 · 공개하지 않음, 2026-12-18)
create table if not exists public.board_post_revisions(
  id bigserial primary key, post_id uuid not null references public.board_posts(id) on delete cascade,
  title text not null, body text not null, edited_by uuid not null, edited_at timestamptz not null default now());
alter table public.board_post_revisions enable row level security;
revoke all on public.board_post_revisions from anon, authenticated;
create table if not exists public.board_view_marks(mark text primary key, seen_at timestamptz not null default now());
alter table public.board_posts enable row level security;
alter table public.board_files enable row level security;
alter table public.board_view_marks enable row level security;
revoke all on public.board_posts, public.board_files, public.board_view_marks from anon, authenticated;

create or replace function public.fosej_board_list() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'authorId', b.author_id, 'authorName', fosej_mask(p.name), 'title', b.title, 'body', b.body,
    'date', b.created_at, 'edited', b.edited_at, 'views', b.views,
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'size', f.size) order by f.created_at, f.name) from board_files f where f.post_id = b.id), '[]'))
    order by b.created_at desc), '[]')
  from board_posts b join profiles p on p.id = b.author_id where b.removed_at is null $$;

create or replace function public.fosej_board_add(p_title text, p_body text, p_files jsonb, p_request uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); t text := trim(coalesce(p_title,'')); b text := trim(coalesce(p_body,'')); old board_posts; post_id uuid;
  f jsonb; nm text; ext text; bytes bytea; total int := 0; n int;
begin
  if char_length(t) not between 1 and 160 or char_length(b) not between 1 and 30000 then perform fosej_fail('제목·본문·파일 이름의 길이를 확인해 주세요.'); end if;
  if p_request is null then perform fosej_fail('등록 요청을 다시 확인해 주세요.'); end if;
  select * into old from board_posts where author_id = me.id and request_id = p_request;
  if found then return jsonb_build_object('id', old.id, 'duplicate', true); end if;
  if p_files is null then p_files := '[]'; end if;
  if jsonb_typeof(p_files) <> 'array' then perform fosej_fail('첨부 자료 형식을 확인해 주세요.'); end if;
  n := jsonb_array_length(p_files);
  if n > 3 then perform fosej_fail('파일은 최대 3개까지 첨부할 수 있습니다.'); end if;
  insert into board_posts(author_id, request_id, title, body) values (me.id, p_request, t, b) returning id into post_id;
  for f in select * from jsonb_array_elements(p_files) loop
    nm := regexp_replace(trim(coalesce(f->>'name','')), '[\x00-\x1f\\/]', '_', 'g');
    if char_length(nm) not between 1 and 120 then perform fosej_fail('제목·본문·파일 이름의 길이를 확인해 주세요.'); end if;
    ext := lower(regexp_replace(nm, '^.*\.', ''));
    if ext not in ('pdf','txt','csv','png','jpg','jpeg','webp') or char_length(coalesce(f->>'base64','')) > 2800000 then perform fosej_fail('PDF·TXT·CSV·PNG·JPG·WEBP 파일만 첨부할 수 있습니다.'); end if;
    begin bytes := decode(f->>'base64', 'base64'); exception when others then perform fosej_fail('PDF·TXT·CSV·PNG·JPG·WEBP 파일만 첨부할 수 있습니다.'); end;
    total := total + octet_length(bytes);
    if octet_length(bytes) = 0 or total > 2000000 then perform fosej_fail('첨부파일 전체 용량은 2MB 이하로 선택해 주세요.'); end if;
    if (ext = 'pdf' and substring(bytes from 1 for 5) <> '\x255044462d'::bytea)
      or (ext = 'png' and substring(bytes from 1 for 8) <> '\x89504e470d0a1a0a'::bytea)
      or (ext in ('jpg','jpeg') and substring(bytes from 1 for 3) <> '\xffd8ff'::bytea)
      or (ext = 'webp' and (substring(bytes from 1 for 4) <> '\x52494646'::bytea or substring(bytes from 9 for 4) <> '\x57454250'::bytea)) then
      perform fosej_fail('파일 형식과 내용이 일치하지 않습니다.'); end if;
    insert into board_files(post_id, name, size, data) values (post_id, nm, octet_length(bytes), bytes);
  end loop;
  insert into audit_log(actor, action, target) values (me.id, '정보공유 게시글 등록', post_id::text);
  return jsonb_build_object('id', post_id);
end $$;

create or replace function public.fosej_board_remove(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); b board_posts;
begin
  select * into b from board_posts where id = p_id and removed_at is null for update;
  if not found then perform fosej_fail('게시글을 찾을 수 없습니다.'); end if;
  if b.author_id <> me.id and me.role <> 'owner' then perform fosej_fail('작성자 또는 최종 관리자만 삭제할 수 있습니다.'); end if;
  update board_posts set removed_at = now(), removed_by = me.id where id = p_id;
  insert into audit_log(actor, action, target) values (me.id, '정보공유 게시글 삭제', p_id::text);
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.fosej_board_edit(p_id uuid, p_title text, p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member(); b board_posts; t text := trim(coalesce(p_title,'')); bd text := trim(coalesce(p_body,''));
begin
  if char_length(t) not between 1 and 160 or char_length(bd) not between 1 and 30000 then perform fosej_fail('제목·본문의 길이를 확인해 주세요.'); end if;
  select * into b from board_posts where id = p_id and removed_at is null for update;
  if not found then perform fosej_fail('게시글을 찾을 수 없습니다.'); end if;
  if b.author_id <> me.id and me.role <> 'owner' then perform fosej_fail('작성자 또는 최종 관리자만 수정할 수 있습니다.'); end if;
  if b.title = t and b.body = bd then return jsonb_build_object('id', b.id, 'unchanged', true, 'edited', b.edited_at); end if;
  if (select count(*) from board_post_revisions where edited_by = me.id and edited_at > now() - interval '1 minute') >= 10 then
    perform fosej_fail('잠시 후 다시 수정해 주세요.'); end if;
  insert into board_post_revisions(post_id, title, body, edited_by) values (b.id, b.title, b.body, me.id);
  update board_posts set title = t, body = bd, edited_at = now(), edited_by = me.id where id = b.id;
  insert into audit_log(actor, action, target) values (me.id, '정보공유 게시글 수정', b.id::text);
  return jsonb_build_object('id', b.id, 'edited', now());
end $$;

-- 조회수: 같은 브라우저(또는 회원)가 30분 안에 다시 열면 세지 않음
create or replace function public.fosej_board_view(p_id uuid, p_viewer text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v text := coalesce(auth.uid()::text, left(coalesce(p_viewer,''), 80)); k text; cnt bigint;
begin
  if not exists (select 1 from board_posts where id = p_id and removed_at is null) then perform fosej_fail('게시글을 찾을 수 없습니다.'); end if;
  if char_length(v) < 16 then select views into cnt from board_posts where id = p_id; return jsonb_build_object('views', cnt, 'counted', false); end if;
  k := encode(sha256(convert_to(p_id::text || '|' || v, 'UTF8')), 'hex');
  delete from board_view_marks where seen_at < now() - interval '30 minutes';
  if exists (select 1 from board_view_marks where mark = k) then select views into cnt from board_posts where id = p_id; return jsonb_build_object('views', cnt, 'counted', false); end if;
  insert into board_view_marks(mark) values (k) on conflict do nothing;
  update board_posts set views = views + 1 where id = p_id returning views into cnt;
  return jsonb_build_object('views', cnt, 'counted', true);
end $$;

create or replace function public.fosej_board_file(p_post uuid, p_file uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f board_files;
begin
  select bf.* into f from board_files bf join board_posts b on b.id = bf.post_id where bf.id = p_file and bf.post_id = p_post and b.removed_at is null;
  if not found then perform fosej_fail('첨부자료를 찾을 수 없습니다.'); end if;
  return jsonb_build_object('name', f.name, 'size', f.size, 'base64', encode(f.data, 'base64'));
end $$;


-- ---------- 방문 통계 (2026-12-17) ----------
-- IP·쿠키·개인정보 없이, 브라우저가 만든 무작위 ID(해시로만 저장)와 화면 이름만 기록합니다. 180일이 지나면 지웁니다.
create table if not exists public.site_hits(
  id bigserial primary key, at timestamptz not null default now(), day date not null,
  visitor text not null, session text not null, route text not null, ref text, member boolean not null default false);
create index if not exists site_hits_day on public.site_hits(day);
create index if not exists site_hits_session on public.site_hits(session, at);
alter table public.site_hits enable row level security;
revoke all on public.site_hits from anon, authenticated;

create or replace function public.fosej_track(p_visitor text, p_session text, p_route text, p_ref text) returns void language plpgsql security definer set search_path = public as $$
declare r text := lower(coalesce(p_route,'')); s text; v text; ref text := lower(left(coalesce(p_ref,''),100));
begin
  if coalesce(p_visitor,'') !~ '^[a-f0-9]{32}$' or coalesce(p_session,'') !~ '^[a-f0-9]{32}$' then return; end if;
  r := split_part(split_part(r, '?', 1), '/', 1); if r = '' then r := 'home'; end if;
  if r !~ '^[a-z0-9_-]{1,30}$' then return; end if;
  if ref !~ '^[a-z0-9.-]{0,100}$' or ref in ('suriking.kr','www.suriking.kr') then ref := null; end if;
  v := encode(sha256(convert_to('v|' || p_visitor, 'UTF8')), 'hex'); s := encode(sha256(convert_to('s|' || p_session, 'UTF8')), 'hex');
  if (select count(*) from site_hits where session = s and at > now() - interval '10 seconds') >= 5 then return; end if;
  insert into site_hits(day, visitor, session, route, ref, member) values (fosej_today(), v, s, r, nullif(ref,''), auth.uid() is not null);
  if random() < 0.01 then delete from site_hits where at < now() - interval '180 days'; end if;
end $$;

create or replace function public.fosej_visit_stats(p_days int) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me profiles; n int := least(greatest(coalesce(p_days,7),1),180); d0 date := fosej_today() - (least(greatest(coalesce(p_days,7),1),180) - 1);
begin
  select * into me from profiles where id = auth.uid() and status = 'active' and role = 'owner';
  if not found then perform fosej_fail('최종 관리자만 볼 수 있습니다.'); end if;
  return jsonb_build_object('days', n, 'from', d0, 'to', fosej_today(), 'since', (select min(at) from site_hits),
    'totals', (select jsonb_build_object('visitors', count(distinct visitor), 'sessions', count(distinct session), 'views', count(*), 'memberViews', count(*) filter (where member)) from site_hits where day >= d0),
    'today', (select jsonb_build_object('visitors', count(distinct visitor), 'sessions', count(distinct session), 'views', count(*)) from site_hits where day = fosej_today()),
    'live', (select count(distinct session) from site_hits where at > now() - interval '5 minutes'),
    'members', (select jsonb_build_object('total', count(*) filter (where status = 'active'), 'new', count(*) filter (where (created_at at time zone 'Asia/Seoul')::date >= d0)) from profiles),
    'daily', (select coalesce(jsonb_agg(x order by x->>'day' desc), '[]') from (
        select jsonb_build_object('day', g::date,
          'visitors', (select count(distinct visitor) from site_hits h where h.day = g::date),
          'sessions', (select count(distinct session) from site_hits h where h.day = g::date),
          'views', (select count(*) from site_hits h where h.day = g::date),
          'signups', (select count(*) from profiles p where (p.created_at at time zone 'Asia/Seoul')::date = g::date),
          'attendance', (select count(*) from transfers t where t.kind = 'attendance' and t.day = g::date),
          'reviews', (select count(*) from product_reviews r where (r.created_at at time zone 'Asia/Seoul')::date = g::date),
          'outbound', (select count(*) from transfers t where t.kind = 'visit' and t.day = g::date),
          'posts', (select count(*) from board_posts b where (b.created_at at time zone 'Asia/Seoul')::date = g::date),
          'fj', (select coalesce(sum(amount) filter (where amount > 0), 0) from transfers t where (t.created_at at time zone 'Asia/Seoul')::date = g::date)) x
        from generate_series(d0, fosej_today(), interval '1 day') g) q),
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('route', route, 'views', v, 'visitors', u) order by v desc), '[]') from (select route, count(*) v, count(distinct visitor) u from site_hits where day >= d0 group by route order by count(*) desc limit 15) a),
    'refs', (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'sessions', c) order by c desc), '[]') from (select coalesce(ref,'(직접 방문·북마크)') ref, count(distinct session) c from site_hits where day >= d0 group by 1 order by 2 desc limit 10) b));
end $$;

-- ---------- 장부 해시 연결 (2026-12-17) ----------
-- 모든 FJ 거래를 별도 표(ledger_chain)에 SHA-256으로 이어 붙입니다. 이 표는 고치거나 지울 수 없고,
-- 회원이 내려받은 검증 자료(마지막 번호·해시)와 비교하면 과거 기록의 변경·삭제·후퇴를 확인할 수 있습니다.
-- 개인정보는 넣지 않습니다(회원 ID도 해시값만, 거래 내용은 요약 해시만).
create table if not exists public.ledger_chain(seq bigint primary key, transfer_id uuid not null unique, entry text not null, prev text not null, hash text not null, created_at timestamptz not null default now());
alter table public.ledger_chain enable row level security;
revoke all on public.ledger_chain from anon, authenticated;

create or replace function public.fosej_entry_digest(t public.transfers) returns text language sql immutable as $$
  select encode(sha256(convert_to(concat_ws('|', t.id::text, encode(sha256(convert_to(t.user_id::text,'UTF8')),'hex'), t.amount::text, t.title, coalesce(t.kind,''), coalesce(t.related_id,''), coalesce(t.day::text,''),
    to_char(t.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')), 'UTF8')), 'hex') $$;

create or replace function public.fosej_chain_add(t public.transfers) returns void language plpgsql security definer set search_path = public as $$
declare last ledger_chain; s bigint; p text; e text := fosej_entry_digest(t);
begin
  perform pg_advisory_xact_lock(46150017);
  if exists (select 1 from ledger_chain where transfer_id = t.id) then return; end if;
  select * into last from ledger_chain order by seq desc limit 1;
  s := coalesce(last.seq, 0) + 1; p := coalesce(last.hash, repeat('0', 64));
  insert into ledger_chain(seq, transfer_id, entry, prev, hash) values (s, t.id, e, p, encode(sha256(convert_to(p || '|' || s || '|' || e, 'UTF8')), 'hex'));
end $$;

create or replace function public.fosej_on_transfer() returns trigger language plpgsql security definer set search_path = public as $$
begin perform fosej_chain_add(new); return new; end $$;
drop trigger if exists fosej_transfer_chain on public.transfers;
create trigger fosej_transfer_chain after insert on public.transfers for each row execute function public.fosej_on_transfer();

create or replace function public.fosej_ledger_guard() returns trigger language plpgsql as $$
begin raise exception '장부 기록은 고칠 수 없습니다. 바로잡을 때는 반대 거래를 새로 기록해 주세요.'; end $$;
drop trigger if exists fosej_transfer_no_update on public.transfers;
create trigger fosej_transfer_no_update before update on public.transfers for each row execute function public.fosej_ledger_guard();
drop trigger if exists fosej_chain_append_only on public.ledger_chain;
create trigger fosej_chain_append_only before update or delete on public.ledger_chain for each row execute function public.fosej_ledger_guard();

-- 처음 적용할 때 이미 있는 거래를 순서대로 연결
do $$ declare t public.transfers; begin
  for t in select * from public.transfers x where not exists (select 1 from public.ledger_chain c where c.transfer_id = x.id) order by created_at, id loop
    perform public.fosej_chain_add(t); end loop; end $$;

-- 검증 자료: 누구나(비로그인 포함) 받을 수 있음. p_full이면 연결 전체(번호·요약해시·이전해시·해시)를 함께 줌.
create or replace function public.fosej_ledger_proof(p_full boolean default false) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare rec record; last text := repeat('0', 64); n bigint := 0; ok boolean := true; why text := ''; head ledger_chain; missing bigint; changed bigint; removed bigint;
begin
  for rec in select * from ledger_chain order by seq loop
    n := n + 1;
    if rec.seq <> n or rec.prev <> last or rec.hash <> encode(sha256(convert_to(rec.prev || '|' || rec.seq || '|' || rec.entry, 'UTF8')), 'hex') then ok := false; why := '연결 번호 ' || rec.seq || '에서 해시 연결이 맞지 않습니다.'; exit; end if;
    last := rec.hash;
  end loop;
  select count(*) into missing from transfers t where not exists (select 1 from ledger_chain c where c.transfer_id = t.id);
  select count(*) into changed from transfers t join ledger_chain c on c.transfer_id = t.id where c.entry <> fosej_entry_digest(t);
  if ok and missing > 0 then ok := false; why := '연결되지 않은 거래가 ' || missing || '건 있습니다.'; end if;
  if ok and changed > 0 then ok := false; why := '연결 이후 내용이 바뀐 거래가 ' || changed || '건 있습니다.'; end if;
  select count(*) into removed from ledger_chain c where not exists (select 1 from transfers t where t.id = c.transfer_id);
  if ok and removed > 0 then ok := false; why := '연결에는 있지만 거래 원장에서 지워진 기록이 ' || removed || '건 있습니다(회원 계정 삭제 포함). 관리자에게 사유를 확인하세요.'; end if;
  select * into head from ledger_chain order by seq desc limit 1;
  return jsonb_build_object('format', 'FOSEJ-SUPABASE-CHAIN-1', 'algorithm', 'SHA-256', 'records', coalesce(head.seq, 0),
    'head', jsonb_build_object('seq', coalesce(head.seq, 0), 'hash', coalesce(head.hash, repeat('0', 64))),
    'verified', ok, 'problem', nullif(why, ''), 'removed', removed, 'generatedAt', now(),
    'chain', case when p_full then coalesce((select jsonb_agg(jsonb_build_object('seq', seq, 'entry', entry, 'prev', prev, 'hash', hash) order by seq) from ledger_chain), '[]') else null end);
end $$;

-- ---------- 실행 권한 ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.fosej_state(), public.fosej_reviews(text), public.fosej_ledger_proof(boolean), public.fosej_board_list(), public.fosej_board_view(uuid,text), public.fosej_board_file(uuid,uuid) to anon, authenticated;
grant execute on function public.fosej_board_add(text,text,jsonb,uuid), public.fosej_board_remove(uuid) to authenticated;
grant execute on function public.fosej_board_edit(uuid,text,text) to authenticated;
grant execute on function public.fosej_track(text,text,text,text) to anon, authenticated;
grant execute on function public.fosej_visit_stats(int) to authenticated;
grant execute on function public.fosej_visit(text), public.fosej_attend(), public.fosej_add_review(text,int,text,uuid), public.fosej_remove_review(uuid), public.fosej_request_redemption(bigint,text),
  public.fosej_admin_review_redemption(uuid,text,text), public.fosej_admin_configure_redeem(boolean,bigint,boolean), public.fosej_admin_member_status(uuid,text) to authenticated;

-- ---------- 최종 관리자 지정 (SQL Editor에서만 실행, 회원에게는 권한 없음) ----------
-- 사용: select public.fosej_make_owner('관리자 이메일');  (그 이메일로 suriking.kr에서 먼저 가입·메일 인증)
create or replace function public.fosej_make_owner(p_email text) returns text language plpgsql security definer set search_path = public as $$
declare u profiles; got bigint;
begin
  if exists (select 1 from profiles where role = 'owner' and email <> lower(p_email)) then raise exception '이미 다른 최종 관리자가 있습니다.'; end if;
  select * into u from profiles where email = lower(p_email) for update;
  if not found then raise exception '그 이메일로 가입한 회원이 없습니다. suriking.kr에서 먼저 가입해 주세요.'; end if;
  update profiles set role = 'owner', status = 'active', pending_signup_bonus = 0, bonus_granted = true where id = u.id;
  select coalesce(sum(amount),0) into got from transfers where user_id = u.id and title like '신규 가입 보너스%';
  if got > 0 then perform fosej_transfer(u.id, -got, '최종 관리자 지정 · 가입 보너스 회수', 'admin-adjust'); end if;
  insert into audit_log(actor, action, target) values (u.id, '최종 관리자 지정', u.id::text);
  return '최종 관리자로 지정했습니다: ' || u.name;
end $$;
revoke execute on function public.fosej_make_owner(text) from public, anon, authenticated;

-- ---------- 매일 백업 (2026-12-18) ----------
-- 관리자 노트북의 백업 프로그램만 호출. 백업 키 원문은 노트북에만 있고, DB에는 sha256 해시만 저장(app_settings 'backup').
-- 상품 목록(products)은 언제든 다시 만들 수 있어 백업하지 않음(2026-12-18).
-- p_cursor: {"chain":마지막 장부 번호, "audit":마지막 감사기록 번호, "hits":마지막 방문기록 번호, "filesSince":"첨부파일 기준 시각"}
create or replace function public.fosej_backup_export(p_token text, p_cursor jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  want text := (select value->>'tokenHash' from app_settings where key = 'backup');
  c_chain bigint := coalesce((p_cursor->>'chain')::bigint, 0);
  c_audit bigint := coalesce((p_cursor->>'audit')::bigint, 0);
  c_hits bigint := coalesce((p_cursor->>'hits')::bigint, 0);
  c_files timestamptz := coalesce((p_cursor->>'filesSince')::timestamptz, 'epoch');
begin
  if want is null or p_token is null or length(p_token) < 32
     or encode(sha256(convert_to(p_token, 'UTF8')), 'hex') <> want then
    perform fosej_fail('백업 키가 올바르지 않습니다.');
  end if;
  return jsonb_build_object(
    'generatedAt', now(),
    'cursorIn', p_cursor,
    -- 계속 쌓이기만 하는 기록: 지난번 이후 새로 생긴 것만
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('seq', c.seq, 'entry', c.entry, 'prev', c.prev, 'hash', c.hash,
        'transfer', to_jsonb(t)) order by c.seq)
      from ledger_chain c left join transfers t on t.id = c.transfer_id where c.seq > c_chain), '[]'),
    'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from audit_log a where a.id > c_audit), '[]'),
    'hits', coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from site_hits h where h.id > c_hits), '[]'),
    'boardFiles', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'postId', f.post_id, 'name', f.name, 'size', f.size,
        'createdAt', f.created_at, 'base64', encode(f.data, 'base64')) order by f.created_at)
      from board_files f where f.created_at > c_files - interval '10 minutes'), '[]'),
    -- 바뀔 수 있는 표: 현재 상태 전체(노트북에서 지난번과 비교해 바뀐 줄만 저장)
    'tables', jsonb_build_object(
      'profiles', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at) from profiles p), '[]'),
      'product_reviews', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from product_reviews r), '[]'),
      'board_posts', coalesce((select jsonb_agg(to_jsonb(b) order by b.created_at) from board_posts b), '[]'),
      'board_post_revisions', coalesce((select jsonb_agg(to_jsonb(v) order by v.id) from board_post_revisions v), '[]'),
      'redemptions', coalesce((select jsonb_agg(to_jsonb(d) order by d.requested_at) from redemptions d), '[]'),
      'app_settings', coalesce((select jsonb_agg(to_jsonb(s) order by s.key) from app_settings s where s.key <> 'backup'), '[]'),
      'signup_claims', coalesce((select jsonb_agg(to_jsonb(g) order by g.email_hash) from signup_claims g), '[]')),
    'counts', jsonb_build_object('transfers', (select count(*) from transfers), 'chain', (select coalesce(max(seq),0) from ledger_chain),
      'profiles', (select count(*) from profiles), 'hits', (select coalesce(max(id),0) from site_hits)));
end $$;
revoke execute on function public.fosej_backup_export(text, jsonb) from public, anon, authenticated;
grant execute on function public.fosej_backup_export(text, jsonb) to anon;

-- ---------- 거래 증명 메일 (2026-12-18) ----------
-- 매일 한국시간 24시(하루 마감) 직후, 관리자 노트북이 '참여에 동의한 회원' 중 무작위 5명에게 전날 하루치 장부(기록 목록·마감 해시)를 메일로 보냅니다.
-- 메일에는 다른 회원의 이름·이메일·금액이 들어가지 않습니다. 발송 기록은 받는 사람 이메일의 해시만 남깁니다.
create table if not exists public.witness_sends(
  id bigserial primary key, day date not null unique, sent_at timestamptz not null default now(),
  recipients int not null, recipient_hashes text[] not null default '{}', head_seq bigint not null, head_hash text not null, note text);
alter table public.witness_sends enable row level security;
revoke all on public.witness_sends from anon, authenticated;

create or replace function public.fosej_backup_ok(p_token text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_token is not null and length(p_token) >= 32 and
    encode(sha256(convert_to(p_token, 'UTF8')), 'hex') = (select value->>'tokenHash' from app_settings where key = 'backup'), false) $$;

create or replace function public.fosej_witness_set(p_on boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare me profiles := fosej_member();
begin
  update profiles set witness_opt = coalesce(p_on, false), witness_opt_at = now() where id = me.id;
  insert into audit_log(actor, action, target) values (me.id, case when p_on then '거래 증명 메일 참여' else '거래 증명 메일 참여 해제' end, me.id::text);
  return jsonb_build_object('witnessOpt', coalesce(p_on, false));
end $$;

create or replace function public.fosej_witness_log() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'participants', (select count(*) from profiles where witness_opt and status = 'active'),
    'sends', coalesce((select jsonb_agg(jsonb_build_object('day', w.day, 'sentAt', w.sent_at, 'recipients', w.recipients, 'seq', w.head_seq, 'hash', w.head_hash, 'note', w.note) order by w.day desc)
      from (select * from witness_sends order by day desc limit 60) w), '[]')) $$;

create or replace function public.fosej_witness_pick(p_token text, p_day date) returns jsonb language plpgsql security definer set search_path = public as $$
-- 하루 마감(한국시간 24시) 뒤에 그날 하루치 장부를 정리해 돌려줍니다. 아직 끝나지 않은 날은 보내지 않습니다.
declare proof jsonb; day_end timestamptz := ((p_day + 1)::timestamp at time zone 'Asia/Seoul'); head ledger_chain;
begin
  if not fosej_backup_ok(p_token) then perform fosej_fail('백업 키가 올바르지 않습니다.'); end if;
  if p_day >= fosej_today() then perform fosej_fail('아직 마감되지 않은 날입니다. 한국시간 24시 이후에 보냅니다.'); end if;
  if exists (select 1 from witness_sends where day = p_day) then return jsonb_build_object('alreadySent', true, 'day', p_day); end if;
  proof := fosej_ledger_proof(false);
  select * into head from ledger_chain where created_at < day_end order by seq desc limit 1;
  return jsonb_build_object('day', p_day, 'verified', proof->'verified', 'problem', proof->'problem', 'generatedAt', now(),
    'dayEnd', jsonb_build_object('seq', coalesce(head.seq, 0), 'hash', coalesce(head.hash, repeat('0', 64))),
    -- 그날 기록: 번호·시각·종류·수량·해시만 (회원 이름·이메일·메모 없음)
    'dayRecords', coalesce((select jsonb_agg(jsonb_build_object('seq', c.seq, 'time', to_char(c.created_at at time zone 'Asia/Seoul', 'HH24:MI:SS'),
        'kind', coalesce(t.kind, ''), 'amount', t.amount, 'hash', c.hash) order by c.seq)
      from ledger_chain c left join transfers t on t.id = c.transfer_id
      where c.created_at >= (p_day::timestamp at time zone 'Asia/Seoul') and c.created_at < day_end), '[]'),
    'participants', (select count(*) from profiles where witness_opt and status = 'active'),
    'recipients', coalesce((select jsonb_agg(jsonb_build_object('email', x.email, 'name', x.name)) from
      (select email, name from profiles where witness_opt and status = 'active' order by random() limit 5) x), '[]'));
end $$;

create or replace function public.fosej_witness_record(p_token text, p_day date, p_hashes text[], p_seq bigint, p_hash text, p_note text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not fosej_backup_ok(p_token) then perform fosej_fail('백업 키가 올바르지 않습니다.'); end if;
  if p_hash !~ '^[0-9a-f]{64}$' then perform fosej_fail('해시 형식이 올바르지 않습니다.'); end if;
  insert into witness_sends(day, recipients, recipient_hashes, head_seq, head_hash, note)
    values (p_day, coalesce(array_length(p_hashes, 1), 0), coalesce(p_hashes, '{}'), p_seq, p_hash, left(p_note, 200))
    on conflict (day) do nothing;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.fosej_backup_ok(text), public.fosej_witness_pick(text,date), public.fosej_witness_record(text,date,text[],bigint,text,text), public.fosej_witness_set(boolean), public.fosej_witness_log() from public, anon, authenticated;
grant execute on function public.fosej_witness_pick(text,date), public.fosej_witness_record(text,date,text[],bigint,text,text), public.fosej_witness_log() to anon;
grant execute on function public.fosej_witness_log() to authenticated;
grant execute on function public.fosej_witness_set(boolean) to authenticated;
