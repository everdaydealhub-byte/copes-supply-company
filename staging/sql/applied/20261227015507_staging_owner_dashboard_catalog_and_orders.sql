begin;
set local lock_timeout='3s';
do $$ begin
 if not exists(select 1 from store_internal.staging_owner_access) or exists(select 1 from store_internal.staging_orders where status='pending') or exists(select 1 from store_internal.staging_test_holds where state='reserved') then raise exception 'Staging owner mapping and no pending holds required'; end if;
end $$;
-- Staging only; requires existing deployed staging_owner_authorized with session validation.
alter table public.products enable row level security;
grant insert on public.products to authenticated;
grant update(name,category,description,price,image_url,out_of_stock,active,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz,stock_quantity) on public.products to authenticated;
create policy "Staging owner reads products" on public.products
 for select to authenticated using ((select public.staging_owner_authorized()));
create policy "Staging owner inserts products" on public.products
 for insert to authenticated with check ((select public.staging_owner_authorized()));
create policy "Staging owner updates products" on public.products
 for update to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));

-- Restrictive policies keep an unrelated permissive policy from granting writes.
create policy "Staging product inserts require owner" on public.products as restrictive
 for insert to authenticated with check ((select public.staging_owner_authorized()));
create policy "Staging product updates require owner" on public.products as restrictive
 for update to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));

-- REVIEW ONLY: staging project bclnypsfhfmsgyoapjxt; never apply to production.
-- Existing stage shipping_boxes and category pictures, as inspected 2026-12-26.
-- Requires staging-owner-products.REVIEW.sql. Does not enable the dashboard.

do $$
begin
 if to_regprocedure('public.staging_owner_authorized()') is null
    or to_regclass('public.shipping_boxes') is null
    or to_regclass('public.storefront_category_pictures') is null then
  raise exception 'Verified staging owner and existing table contracts required';
 end if;
end $$;

-- Shipping quote workers keep their existing service_role grants.
alter table public.shipping_boxes enable row level security;
revoke all on public.shipping_boxes from public, anon, authenticated;
grant select,insert,update,delete on public.shipping_boxes to authenticated;
create policy "Stage owner manages shipping boxes" on public.shipping_boxes
 for all to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));
create policy "Stage shipping boxes require owner" on public.shipping_boxes as restrictive
 for all to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));

-- The old staging picture write policies reference the production owner UUID,
-- which does not exist in staging. Keep public published read policy intact.
alter table public.storefront_category_pictures enable row level security;
drop policy "Owner MFA inserts category pictures" on public.storefront_category_pictures;
drop policy "Owner MFA replaces category pictures" on public.storefront_category_pictures;
drop policy "Owner MFA removes category pictures" on public.storefront_category_pictures;
create policy "Stage owner inserts category pictures" on public.storefront_category_pictures
 for insert to authenticated with check ((select public.staging_owner_authorized()));
create policy "Stage owner replaces category pictures" on public.storefront_category_pictures
 for update to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));
create policy "Stage owner removes category pictures" on public.storefront_category_pictures
 for delete to authenticated using ((select public.staging_owner_authorized()));
create policy "Stage category insert requires owner" on public.storefront_category_pictures as restrictive
 for insert to authenticated with check ((select public.staging_owner_authorized()));
create policy "Stage category update requires owner" on public.storefront_category_pictures as restrictive
 for update to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));
create policy "Stage category delete requires owner" on public.storefront_category_pictures as restrictive
 for delete to authenticated using ((select public.staging_owner_authorized()));

-- REVIEW ONLY: staging project bclnypsfhfmsgyoapjxt; never apply to production.
-- Requires the staging owner and order schemas. Does not authorize order writes.

create function public.staging_owner_orders()
returns table (
 id uuid, user_id uuid, customer_email text, created_at timestamptz, paid_at timestamptz,
 status text, items jsonb, subtotal_cents integer, shipping_cents integer, tax_cents integer,
 refunded_cents integer, tracking_number text, tracking_carrier text, fulfillment_status text,
 tracking_status text, stripe_test_session_id text
)
language plpgsql stable security definer set search_path='' as $$
begin
 if public.staging_owner_authorized() is distinct from true then
  raise exception 'Authorized staging owner with MFA required' using errcode='42501';
 end if;
 return query
 select o.id,o.user_id,o.customer_email,o.created_at,o.paid_at,o.status,o.items,
        o.subtotal_cents,o.shipping_cents,o.tax_cents,o.refunded_cents,o.tracking_number,
        o.tracking_carrier,o.fulfillment_status,o.tracking_status,o.stripe_test_session_id
 from store_internal.staging_orders o order by o.created_at desc;
end $$;
revoke all on function public.staging_owner_orders() from public, anon, authenticated;
grant execute on function public.staging_owner_orders() to authenticated;

-- Owner stock adjustments use the same locked row as reservation and settlement.
create function public.staging_owner_shared_stock()
returns table(on_hand integer,reserved bigint) language plpgsql stable security definer set search_path='' as $$
begin
 if public.staging_owner_authorized() is distinct from true then raise exception 'Owner MFA required' using errcode='42501'; end if;
 return query select s.on_hand_pieces,(select coalesce(sum(h.pieces),0) from store_internal.staging_test_holds h where h.state='reserved') from store_internal.staging_test_stock s where s.sku='jp-100';
end $$;
create function public.staging_owner_set_shared_stock(p_expected integer,p_new integer)
returns integer language plpgsql security definer set search_path='' as $$
declare current_stock integer; held bigint;
begin
 if public.staging_owner_authorized() is distinct from true then raise exception 'Owner MFA required' using errcode='42501'; end if;
 if p_new is null or p_new not between 0 and 1000000 then raise exception 'Invalid stock';end if;
 select on_hand_pieces into strict current_stock from store_internal.staging_test_stock where sku='jp-100' for update;
 if p_expected is distinct from current_stock then raise exception 'Inventory changed; refresh before saving';end if;
 select coalesce(sum(pieces),0) into held from store_internal.staging_test_holds where state='reserved';
 if p_new<held then raise exception 'Stock cannot be reduced below pending reservations';end if;
 update store_internal.staging_test_stock set on_hand_pieces=p_new where sku='jp-100';
 return p_new;
end $$;
revoke all on function public.staging_owner_shared_stock(),public.staging_owner_set_shared_stock(integer,integer) from public,anon,authenticated;
grant execute on function public.staging_owner_shared_stock(),public.staging_owner_set_shared_stock(integer,integer) to authenticated;

commit;