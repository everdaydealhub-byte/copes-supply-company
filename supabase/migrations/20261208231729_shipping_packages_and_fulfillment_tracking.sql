alter table public.shipping_boxes
  drop constraint shipping_boxes_protector_capacity_check,
  add constraint shipping_boxes_protector_capacity_check check (protector_capacity between 0 and 100000);

alter table public.live_orders
  add column label_carrier text check (label_carrier in ('UPS','USPS')),
  add column label_service text,
  add column payment_checked_at timestamptz,
  add column tracking_checked_at timestamptz,
  add column label_refund_checked_at timestamptz;

create function store_internal.validate_order_listings() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.status='pending' and exists (
    select 1 from jsonb_array_elements(new.items) item
    left join public.products p on p.sku=item->>'sku'
    where p.id is null or not p.active or p.out_of_stock
  ) then
    raise exception 'A product is unavailable';
  end if;
  return new;
end;
$$;
create trigger validate_order_listings before insert on public.live_orders
  for each row execute function store_internal.validate_order_listings();
