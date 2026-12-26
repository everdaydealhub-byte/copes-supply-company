-- REVIEW ONLY: staging project bclnypsfhfmsgyoapjxt; never apply to production.
-- Existing stage shipping_boxes and category pictures, as inspected 2026-12-26.
-- Requires staging-owner-products.REVIEW.sql. Does not enable the dashboard.
begin;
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
commit;
