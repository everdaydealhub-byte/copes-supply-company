-- REVIEW ONLY: apply to synthetic staging after backup verification; do not run against production yet.
-- Category photos are a separate public presentation table, not inventory or support media.
begin;
create table public.storefront_category_pictures (
  category_key text primary key check (
    length(category_key) between 1 and 160
    and category_key = lower(btrim(regexp_replace(category_key, '[[:space:]]+', ' ', 'g')))
    and category_key !~ '[[:cntrl:]]'
  ),
  image_data text not null check (
    octet_length(image_data) between 30 and 175000
    and image_data ~ '^data:image/(jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$'
  )
);
alter table public.storefront_category_pictures enable row level security;
revoke all on table public.storefront_category_pictures from public, anon, authenticated;
grant select on table public.storefront_category_pictures to anon, authenticated;
grant insert, update, delete on table public.storefront_category_pictures to authenticated;
create policy "Published category pictures are public"
on public.storefront_category_pictures for select to anon, authenticated using (true);
create policy "Owner MFA inserts category pictures"
on public.storefront_category_pictures for insert to authenticated
with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and (select auth.jwt()->>'aal') = 'aal2');
create policy "Owner MFA replaces category pictures"
on public.storefront_category_pictures for update to authenticated
using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and (select auth.jwt()->>'aal') = 'aal2')
with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and (select auth.jwt()->>'aal') = 'aal2');
create policy "Owner MFA removes category pictures"
on public.storefront_category_pictures for delete to authenticated
using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and (select auth.jwt()->>'aal') = 'aal2');
commit;
