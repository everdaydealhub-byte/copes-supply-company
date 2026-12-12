begin;
create table public.storefront_category_appearance (
    id boolean primary key default true check (id),
    mobile_trowel boolean not null default true
);
alter table public.storefront_category_appearance enable row level security;
revoke all on public.storefront_category_appearance from public, anon, authenticated;
grant select on public.storefront_category_appearance to anon, authenticated;
grant update (mobile_trowel) on public.storefront_category_appearance to authenticated;
create policy "Public reads category appearance" on public.storefront_category_appearance
    for select to anon, authenticated using (true);
create policy "Owner changes category appearance" on public.storefront_category_appearance
    for update to authenticated
    using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
    with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
insert into public.storefront_category_appearance default values;
commit;
