create table public.shared_inventory (sku text primary key check(sku='joint-protectors'), stock_quantity integer not null check(stock_quantity>=0), updated_at timestamptz not null default now());
alter table public.shared_inventory enable row level security;
revoke all on public.shared_inventory from public,anon,authenticated;
grant select on public.shared_inventory to anon,authenticated;
grant update(stock_quantity,updated_at) on public.shared_inventory to authenticated;
create policy "Public reads shared availability" on public.shared_inventory for select to anon,authenticated using(true);
create policy "Owner manages shared availability" on public.shared_inventory for update to authenticated using((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid) with check((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
insert into public.shared_inventory(sku,stock_quantity) values('joint-protectors',27275);
