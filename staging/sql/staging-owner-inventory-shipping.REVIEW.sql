-- REVIEW ONLY: staging project bclnypsfhfmsgyoapjxt; never apply to production.
-- Apply only after the owner-products candidate and reviewed staging inventory,
-- product-cost schemas exist; existing shipping boxes are secured separately. This does not authorize orders,
-- storage, RPCs or Edge Functions and does not make the dashboard available.
begin;

do $$
declare t text;
begin
 if to_regprocedure('public.staging_owner_authorized()') is null then
  raise exception 'Staging owner authorization required';
 end if;
 foreach t in array array['shared_inventory','product_costs'] loop
  if to_regclass(format('public.%I',t)) is null then
   raise exception 'Required staging table missing: %',t;
  end if;
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public, anon, authenticated',t);
  execute format('grant select, insert, update, delete on public.%I to authenticated',t);
  execute format('create policy "Staging owner manages data" on public.%I for all to authenticated using ((select public.staging_owner_authorized())) with check ((select public.staging_owner_authorized()))',t);
  execute format('create policy "Staging owner required" on public.%I as restrictive for all to authenticated using ((select public.staging_owner_authorized())) with check ((select public.staging_owner_authorized()))',t);
 end loop;
end $$;
commit;
