begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';
create table store_internal.checkout_call_budget (
 lane text not null check (lane in ('shipping','checkout')),
 window_start timestamptz not null,
 units integer not null check (units > 0),
 primary key (lane,window_start)
);
revoke all on store_internal.checkout_call_budget from public,anon,authenticated;

create function public.claim_checkout_budget(p_lane text,p_units integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare
 clock timestamptz;
 minute_start timestamptz;
 minute_limit integer;
 hour_limit integer;
 minute_used bigint;
 hour_used bigint;
begin
 if p_lane='shipping' and p_units between 1 and 8 then
   minute_limit:=24; hour_limit:=240;
 elsif p_lane='checkout' and p_units=1 then
   minute_limit:=10; hour_limit:=100;
 else return false;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(524353215,case when p_lane='shipping' then 1 else 2 end);
 clock:=pg_catalog.clock_timestamp();
 minute_start:=pg_catalog.date_trunc('minute',clock);
 delete from store_internal.checkout_call_budget
 where lane=p_lane and window_start<minute_start-interval '1 hour';
 select coalesce(sum(units) filter(where window_start=minute_start),0),coalesce(sum(units),0)
 into minute_used,hour_used from store_internal.checkout_call_budget where lane=p_lane;
 if minute_used+p_units>minute_limit or hour_used+p_units>hour_limit then return false; end if;
 insert into store_internal.checkout_call_budget(lane,window_start,units) values(p_lane,minute_start,p_units)
 on conflict(lane,window_start) do update set units=store_internal.checkout_call_budget.units+excluded.units;
 return true;
end $$;
revoke all on function public.claim_checkout_budget(text,integer) from public,anon,authenticated;
grant execute on function public.claim_checkout_budget(text,integer) to service_role;
commit;
