-- Apply separately after the storefront uses the new availability RPCs.
begin;
-- Preserve service and owner reads. Authenticated inventory values are further protected by RLS below.
revoke select on public.products,public.shared_inventory from public,anon,authenticated;
revoke select(stock_quantity) on public.products,public.shared_inventory from public,anon,authenticated;
grant select(id,sku,name,category,description,price,image_url,active,out_of_stock,created_at) on public.products to anon,authenticated;
grant select on public.products,public.shared_inventory to authenticated;
-- Cell access for authenticated callers is controlled by RLS; only owners see the exact-stock base tables.
create policy "Exact product reads require owner" on public.products as restrictive for select to authenticated
using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Exact shared storage reads require owner" on public.shared_inventory as restrictive for select to authenticated
using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);

commit;
