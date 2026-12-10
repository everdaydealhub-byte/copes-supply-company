create table public.shopping_feed_settings (
 id boolean primary key default true check(id),
 enabled boolean not null default false,
 validated_at timestamptz,
 valid_products integer not null default 0,
 rejected_products integer not null default 0
);
insert into public.shopping_feed_settings default values;
create table public.shopping_feed_products (
 product_id uuid primary key references public.products(id) on delete cascade,
 listed boolean not null default false
);
create table public.shopping_referral_visits (
 id uuid primary key,
 visited_at timestamptz not null default now()
);
create index shopping_referral_visits_at on public.shopping_referral_visits(visited_at);
create table public.shopping_referral_orders (
 order_id uuid primary key references public.live_orders(id) on delete cascade,
 visit_id uuid not null references public.shopping_referral_visits(id)
);
alter table public.shopping_feed_settings enable row level security;
alter table public.shopping_feed_products enable row level security;
alter table public.shopping_referral_visits enable row level security;
alter table public.shopping_referral_orders enable row level security;
revoke all on public.shopping_feed_settings,public.shopping_feed_products,public.shopping_referral_visits,public.shopping_referral_orders from public,anon,authenticated;
grant select,update(enabled,validated_at,valid_products,rejected_products) on public.shopping_feed_settings to authenticated;
grant select,insert,update(listed) on public.shopping_feed_products to authenticated;
grant select on public.shopping_referral_visits,public.shopping_referral_orders to authenticated;
grant select,insert on public.shopping_referral_orders to service_role;
create policy "Owner manages feed settings" on public.shopping_feed_settings for all to authenticated
 using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
 with check ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner manages product listings" on public.shopping_feed_products for all to authenticated
 using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
 with check ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner reads referral visits" on public.shopping_referral_visits for select to authenticated
 using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner reads referred orders" on public.shopping_referral_orders for select to authenticated
 using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create function public.record_shopping_referral(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_id is null then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(524353213);
 if exists(select 1 from public.shopping_referral_visits where id=p_id) then return true; end if;
 if exists(select 1 from public.shopping_referral_visits where visited_at>pg_catalog.now()-interval '24 hours' offset 1999 limit 1) then return false; end if;
 insert into public.shopping_referral_visits(id) values(p_id);
 return true;
end;
$$;
revoke all on function public.record_shopping_referral(uuid) from public;
grant execute on function public.record_shopping_referral(uuid) to anon;
