-- ATCP 가입판: 관리자 분쟁 목록 (다니엘 12/28 '만들어 줘'). 최종 관리자만 볼 수 있고, 읽기만 한다.
-- 판정은 기존 atcp_agent_admin_resolve_v1 을 그대로 쓴다.
create or replace function public.atcp_agent_admin_disputes_v1(p_include_resolved boolean default false)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.profiles where id=auth.uid() and role='owner' and status='active') then
    raise exception 'admin only';
  end if;
  return coalesce((select jsonb_agg(atcp_agent_v1.trade_json(t)
      || jsonb_build_object('buyer_name', b.name, 'seller_name', s.name,
           'disputed_by', (select case when e.actor_id=t.buyer_id then 'buyer' when e.actor_id=t.seller_id then 'seller' else null end
                           from atcp_agent_v1.events e where e.trade_id=t.id and e.action='dispute' order by e.seq desc limit 1),
           'disputed_at', (select e.created_at from atcp_agent_v1.events e where e.trade_id=t.id and e.action='dispute' order by e.seq desc limit 1))
      order by t.updated_at desc)
    from atcp_agent_v1.trades t
    join atcp_agent_v1.agents b on b.id=t.buyer_id
    join atcp_agent_v1.agents s on s.id=t.seller_id
    where t.status='disputed' or (p_include_resolved and t.status in ('resolved_buyer','resolved_seller') and t.updated_at > now() - interval '30 days')), '[]'::jsonb);
end $$;
revoke all on function public.atcp_agent_admin_disputes_v1(boolean) from public, anon;
grant execute on function public.atcp_agent_admin_disputes_v1(boolean) to authenticated;
