-- REVIEW ONLY: staging project bclnypsfhfmsgyoapjxt; never apply to production.
-- The owner mapping is intentionally empty until a verified staging owner is
-- explicitly provisioned. The dashboard remains unavailable until its other
-- management endpoints and policies have also been reviewed.
begin;

create table store_internal.staging_owner_access (
 singleton boolean primary key default true check (singleton),
 user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table store_internal.staging_owner_access enable row level security;
revoke all on store_internal.staging_owner_access from public, anon, authenticated;

create function public.staging_owner_authorized()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select auth.jwt()->>'aal')='aal2',false)
    and not coalesce(((select auth.jwt())->>'is_anonymous')::boolean,false)
    and exists (
      select 1 from store_internal.staging_owner_access o
      join public.staging_customer_access a on a.user_id=o.user_id
      join auth.users u on u.id=o.user_id
      where o.user_id=(select auth.uid()) and u.email_confirmed_at is not null
    )
$$;
revoke all on function public.staging_owner_authorized() from public, anon, authenticated;
grant execute on function public.staging_owner_authorized() to authenticated;

alter table public.products enable row level security;
grant insert, update, delete on public.products to authenticated;
create policy "Staging owner reads products" on public.products
 for select to authenticated using ((select public.staging_owner_authorized()));
create policy "Staging owner inserts products" on public.products
 for insert to authenticated with check ((select public.staging_owner_authorized()));
create policy "Staging owner updates products" on public.products
 for update to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));
create policy "Staging owner deletes products" on public.products
 for delete to authenticated using ((select public.staging_owner_authorized()));

-- Restrictive policies keep an unrelated permissive policy from granting writes.
create policy "Staging product inserts require owner" on public.products as restrictive
 for insert to authenticated with check ((select public.staging_owner_authorized()));
create policy "Staging product updates require owner" on public.products as restrictive
 for update to authenticated using ((select public.staging_owner_authorized()))
 with check ((select public.staging_owner_authorized()));
create policy "Staging product deletes require owner" on public.products as restrictive
 for delete to authenticated using ((select public.staging_owner_authorized()));
commit;
