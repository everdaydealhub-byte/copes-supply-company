grant update (stock_quantity) on public.products to service_role;
grant select (sku,stock_quantity), update (stock_quantity,updated_at) on public.shared_inventory to service_role;
