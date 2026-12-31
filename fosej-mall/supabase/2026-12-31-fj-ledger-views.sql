-- FJ 장부 조회 기능 4가지 (2026-12-31, 다니엘 요청 "사용가능하도록 작업 해죠")
-- ① 거래 번호 조회 ② 내 거래 영수증 ③ 잔액 대조 ④ 회원 가명 표시. 조회 함수만 더하며 기존 장부·해시 사슬·잔액은 바꾸지 않습니다.
-- 이번에 넣지 않은 것: 기존 잔액 개시 기록, 탈퇴 시 기록 유지(회원 탈퇴를 막을 수 있어 따로 여쭤봄).
-- FJ 보상·교환 설정은 그대로(멈춤)입니다.
begin;
-- 회원 가명: 공개 화면에는 이름·ID 대신 회원마다 고정된 12자리 가명만 보입니다.
-- 비밀 값(salt)을 섞어서, 공개 회원 목록의 ID로 가명을 거꾸로 맞춰 볼 수 없게 합니다.
insert into public.app_settings(key, value)
  values ('ledger_alias_salt', to_jsonb(encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex')))
  on conflict (key) do nothing;
create or replace function public.fosej_member_alias(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select 'M-' || left(encode(sha256(convert_to((select value #>> '{}' from app_settings where key = 'ledger_alias_salt') || '|' || p_user::text, 'UTF8')), 'hex'), 10) $$;
revoke all on function public.fosej_member_alias(uuid) from public, anon, authenticated;

-- 공개용 종류 이름 (거래 제목 원문은 상품명 등이 들어갈 수 있어 공개 조회에는 종류만 보여 줌)
create or replace function public.fosej_kind_label(k text, amt bigint, ttl text default '') returns text language sql immutable as $$
  select case k when 'attendance' then '출석 보상' when 'attendance-bonus' then '연속 출석 보너스' when 'review' then '상품평 보상'
    when 'visit' then '판매처 이동 보상' when 'redeem' then '교환 신청' when 'redeem-refund' then '교환 반려 환원' when 'admin-adjust' then '관리자 조정'
    else case when coalesce(ttl,'') like '신규 가입 보너스%' then '가입 보너스' when amt > 0 then '지급' else '차감' end end $$;

-- ① 거래 번호로 조회: 누구나(비로그인 포함). 이 번호의 해시 연결과 내용 요약이 맞는지 서버가 다시 계산해 알려 줍니다.
create or replace function public.fosej_ledger_tx(p_seq bigint) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c ledger_chain; t transfers; head ledger_chain; link_ok boolean; entry_ok boolean;
begin
  select * into c from ledger_chain where seq = p_seq;
  if not found then return jsonb_build_object('found', false); end if;
  select * into t from transfers where id = c.transfer_id;
  link_ok := c.hash = encode(sha256(convert_to(c.prev || '|' || c.seq || '|' || c.entry, 'UTF8')), 'hex')
         and c.prev = coalesce((select hash from ledger_chain where seq = c.seq - 1), repeat('0', 64));
  entry_ok := t.id is not null and c.entry = fosej_entry_digest(t);
  select * into head from ledger_chain order by seq desc limit 1;
  return jsonb_build_object('found', true, 'seq', c.seq, 'at', c.created_at,
    'kind', case when t.id is null then '기록 원본 없음' else fosej_kind_label(t.kind, t.amount, t.title) end,
    'amount', t.amount, 'member', case when t.id is null then null else fosej_member_alias(t.user_id) end,
    'entry', c.entry, 'prev', c.prev, 'hash', c.hash, 'linkOk', link_ok, 'entryOk', entry_ok,
    'head', jsonb_build_object('seq', head.seq, 'hash', head.hash));
end $$;

-- 최근 거래 공개 목록 (번호·시각·종류·금액·가명)
create or replace function public.fosej_ledger_recent(p_limit int default 20) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x->>'seq')::bigint desc), '[]') from (
    select jsonb_build_object('seq', c.seq, 'at', c.created_at, 'kind', fosej_kind_label(t.kind, t.amount, t.title), 'amount', t.amount,
      'member', fosej_member_alias(t.user_id), 'hash', left(c.hash, 12)) x
    from ledger_chain c join transfers t on t.id = c.transfer_id order by c.seq desc limit least(greatest(p_limit, 1), 100)) s $$;

-- ② 내 거래 영수증: 로그인한 회원 본인 것만. 요약 해시를 회원이 직접 다시 계산할 수 있도록 원재료를 그대로 줍니다.
create or replace function public.fosej_my_ledger() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then perform fosej_fail('로그인이 필요합니다.'); end if;
  return jsonb_build_object('member', fosej_member_alias(me),
    'balance', (select balance from profiles where id = me),
    'ledgerSum', (select coalesce(sum(amount), 0) from transfers where user_id = me),
    'items', coalesce((select jsonb_agg(jsonb_build_object('seq', c.seq, 'id', t.id, 'userHash', encode(sha256(convert_to(t.user_id::text,'UTF8')),'hex'),
      'amount', t.amount, 'title', t.title, 'kind', coalesce(t.kind,''), 'related', coalesce(t.related_id,''), 'day', coalesce(t.day::text,''),
      'createdAt', to_char(t.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'entry', c.entry, 'prev', c.prev, 'hash', c.hash) order by c.seq)
      from transfers t join ledger_chain c on c.transfer_id = t.id where t.user_id = me), '[]'));
end $$;

-- ③ 잔액과 장부 합계 대조: 누구나. 회원별 숫자는 내보내지 않고, 전체 합계와 어긋난 회원 수만 보여 줍니다.
create or replace function public.fosej_ledger_reconcile() returns jsonb language sql stable security definer set search_path = public as $$
  with per as (select p.id, p.balance, coalesce(sum(t.amount), 0) as led from profiles p left join transfers t on t.user_id = p.id group by p.id, p.balance)
  select jsonb_build_object('members', count(*), 'balanceTotal', coalesce(sum(balance), 0), 'ledgerTotal', coalesce(sum(led), 0),
    'mismatchedMembers', count(*) filter (where balance <> led), 'ok', count(*) filter (where balance <> led) = 0, 'checkedAt', now()) from per $$;

revoke execute on function public.fosej_ledger_tx(bigint), public.fosej_ledger_recent(int), public.fosej_my_ledger(), public.fosej_ledger_reconcile() from public;
grant execute on function public.fosej_ledger_tx(bigint), public.fosej_ledger_recent(int), public.fosej_ledger_reconcile() to anon, authenticated;
grant execute on function public.fosej_my_ledger() to authenticated;
commit;
