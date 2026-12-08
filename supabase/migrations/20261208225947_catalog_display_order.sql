create table public.catalog_display_order (
    kind text primary key check (kind in ('products', 'categories')),
    items text[] not null default '{}',
    revision integer not null default 0 check (revision >= 0)
);

alter table public.catalog_display_order enable row level security;
revoke all on public.catalog_display_order from public, anon, authenticated;
grant select on public.catalog_display_order to anon, authenticated;
grant update (items, revision) on public.catalog_display_order to authenticated;

create policy "Public reads catalog display order"
on public.catalog_display_order for select to anon, authenticated using (true);

create policy "Owner saves catalog display order"
on public.catalog_display_order for update to authenticated
using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);

insert into public.catalog_display_order (kind, items) values
('categories', array[
    'power trowel blades', 'concrete finishing tools', 'diamond blades & skid plates',
    'joint protectors', 'equipment replacement parts', 'jobsite tools & accessories',
    'chop saw blades'
]),
('products', array[
    'afc01d40-ffb6-4b97-b61a-d3e46a13c869',
    '784d34ad-f747-4e8c-8b36-3ccd4553bd88',
    '2d6cf27c-e68d-4130-bc7e-179a85d29489',
    'bb2fac30-6ce7-4714-a016-4af44f6508cf',
    'd553c1c7-bbfa-4625-9f91-a3728a57815e',
    '68207e2b-c334-4c5e-8505-de6c8829c75f',
    'de3ab093-4e5a-4e2b-bde3-fa1e63e68b82'
]);
