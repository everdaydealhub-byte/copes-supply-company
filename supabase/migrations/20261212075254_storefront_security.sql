-- Apply together with the updated storefront after staging verification.
begin;

-- Trigger-only helper. Existing event trigger keeps its function owner privileges.
do $$
begin
 if to_regprocedure('public.rls_auto_enable()') is not null then
   revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
 end if;
end $$;

create table store_internal.review_submission_events (
  submitted_at timestamptz not null default clock_timestamp()
);
create index on store_internal.review_submission_events(submitted_at);
revoke all on store_internal.review_submission_events from public, anon, authenticated;
create function store_internal.limit_public_reviews() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Verified reviews already have a unique order/product redemption.
  if new.verified_purchase then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(524353214);
  delete from store_internal.review_submission_events
    where submitted_at < pg_catalog.clock_timestamp() - interval '1 hour';
  if (select count(*) from store_internal.review_submission_events) >= 30
     or (select count(*) from store_internal.review_submission_events
         where submitted_at >= pg_catalog.clock_timestamp() - interval '1 minute') >= 5 then
    raise sqlstate 'PT429' using message = 'Too many review submissions. Please try again later.';
  end if;
  insert into store_internal.review_submission_events default values;
  return new;
end $$;
revoke all on function store_internal.limit_public_reviews() from public, anon, authenticated;
create trigger limit_public_reviews before insert on public.product_reviews
for each row execute function store_internal.limit_public_reviews();

create or replace function public.record_shopping_referral(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_id is null or p_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
   return false;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(524353213);
 if exists(select 1 from public.shopping_referral_visits where id=p_id) then return true; end if;
 if exists(select 1 from public.shopping_referral_visits
    where visited_at > pg_catalog.now()-interval '24 hours' offset 1999 limit 1) then return false; end if;
 insert into public.shopping_referral_visits(id) values(p_id) on conflict (id) do nothing;
 return true;
end $$;
revoke execute on function public.record_shopping_referral(uuid) from public, authenticated;
grant execute on function public.record_shopping_referral(uuid) to anon;

create function store_internal.catalog_pack_size(sku text, name text, category text, description text)
returns integer language sql immutable set search_path='' as $$
 select case
  when not (concat_ws(' ', sku, name, category, description) ~* 'joint.?protect' or sku ~* '^jp[-_ ]') then 0
  when sku ~* '^jp-500$' then 500
  when name ~* 'minimum purchase of 1000' then 1000
  else coalesce((regexp_match(name || ' ' || sku, '\m(50|100|150|200|300)[ -]*pack\M','i'))[1],
                (regexp_match(sku,'^jp[-_ ]?(50|100|150|200|300)$','i'))[1],'-1')::integer
 end
$$;
revoke all on function store_internal.catalog_pack_size(text,text,text,text) from public, anon, authenticated;

create function public.storefront_inventory_status()
returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(p.id,coalesce(not p.out_of_stock and (case
  when b.size > 0 then i.stock_quantity >= b.size
  when b.size = 0 then p.stock_quantity > 0
  else false
 end),false)), '{}'::jsonb)
 from public.products p
 cross join lateral (select store_internal.catalog_pack_size(p.sku,p.name,p.category,p.description) size) b
 left join public.shared_inventory i on i.sku='joint-protectors'
 where p.active
$$;

create function public.storefront_cart_available(p_items jsonb)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare
 item jsonb;
 product record;
 qty integer;
 pieces bigint := 0;
 seen text[] := '{}';
begin
 if p_items is null or jsonb_typeof(p_items) <> 'array' then return false; end if;
 if jsonb_array_length(p_items) > 40 then return false; end if;
 for item in select value from jsonb_array_elements(p_items) loop
   if jsonb_typeof(item) <> 'object' or coalesce(jsonb_typeof(item->'sku'),'') <> 'string'
      or length(item->>'sku') not between 1 and 300
      or coalesce(jsonb_typeof(item->'quantity'),'') <> 'number'
      or item->>'quantity' !~ '^[1-9][0-9]{0,5}$'
      or (item->>'sku') = any(seen) then return false; end if;
   qty := (item->>'quantity')::integer;
   if qty > 100000 then return false; end if;
   seen := array_append(seen,item->>'sku');
   select p.stock_quantity, store_internal.catalog_pack_size(p.sku,p.name,p.category,p.description) as size
   into product from public.products p
   where p.sku=item->>'sku' and p.active and not p.out_of_stock and p.price>0;
   if not found or product.size < 0 then return false; end if;
   if product.size=0 and (product.stock_quantity is null or qty>product.stock_quantity) then return false; end if;
   pieces := pieces + qty::bigint * product.size;
 end loop;
 return pieces=0 or pieces <= coalesce((select stock_quantity from public.shared_inventory where sku='joint-protectors'),0);
end $$;
revoke all on function public.storefront_inventory_status(),public.storefront_cart_available(jsonb) from public;
grant execute on function public.storefront_inventory_status(),public.storefront_cart_available(jsonb) to anon;

create function store_internal.review_product_is_active(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.products where id=p_id and active)
$$;
revoke all on function store_internal.review_product_is_active(uuid) from public;
grant execute on function store_internal.review_product_is_active(uuid) to anon, authenticated;
drop policy if exists "Submit pending review for active product" on public.product_reviews;
create policy "Submit pending review for active product" on public.product_reviews for insert to anon, authenticated
 with check (status='pending' and not verified_purchase and store_internal.review_product_is_active(product_id));

commit;
