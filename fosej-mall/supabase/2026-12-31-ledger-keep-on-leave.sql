-- 탈퇴해도 FJ 거래 기록은 가명으로 남기기 (2026-12-31, 다니엘 "가명으로 남겨 줘")
-- 전: 회원이 지워지면 거래 기록도 함께 지워짐(cascade) → 장부 검증에 '지워진 기록'으로 표시.
-- 후: 회원 정보(이름·이메일·비밀번호, 상품평·게시글)는 그대로 지워지고, 거래 기록만 회원 ID 값과 함께 남음.
--     거래 기록에는 이름·이메일이 없고, 공개 화면에는 M- 가명 뒤에 '탈퇴'만 붙여 보여 줌. 탈퇴는 막지 않음.
-- 해시 사슬·기존 기록·잔액·FJ 보상/교환 설정은 바꾸지 않습니다.
begin;
alter table public.transfers drop constraint if exists transfers_user_id_fkey;

create or replace function public.fosej_member_label(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select fosej_member_alias(p_user) || case when exists (select 1 from profiles where id = p_user) then '' else ' · 탈퇴' end $$;
revoke all on function public.fosej_member_label(uuid) from public, anon, authenticated;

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
    'amount', t.amount, 'member', case when t.id is null then null else fosej_member_label(t.user_id) end,
    'entry', c.entry, 'prev', c.prev, 'hash', c.hash, 'linkOk', link_ok, 'entryOk', entry_ok,
    'head', jsonb_build_object('seq', head.seq, 'hash', head.hash));
end $$;

create or replace function public.fosej_ledger_recent(p_limit int default 20) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x->>'seq')::bigint desc), '[]') from (
    select jsonb_build_object('seq', c.seq, 'at', c.created_at, 'kind', fosej_kind_label(t.kind, t.amount, t.title), 'amount', t.amount,
      'member', fosej_member_label(t.user_id), 'hash', left(c.hash, 12)) x
    from ledger_chain c join transfers t on t.id = c.transfer_id order by c.seq desc limit least(greatest(p_limit, 1), 100)) s $$;

grant execute on function public.fosej_ledger_tx(bigint), public.fosej_ledger_recent(int) to anon, authenticated;
commit;
