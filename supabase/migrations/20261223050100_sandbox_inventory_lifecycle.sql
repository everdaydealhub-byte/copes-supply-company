do $$
begin
  if to_regclass('public.sandbox_orders') is null or to_regclass('public.sandbox_inventory') is null then
    raise exception 'Sandbox order and inventory tables must exist before installing sandbox inventory lifecycle';
  end if;
  if not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='items' and atttypid='jsonb'::regtype and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='inventory_state' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='protector_count' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='stripe_session_id' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='paid_at' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='tax_cents' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='customer_email' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='shipping_details' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_orders'::regclass and attname='fulfillment_state' and not attisdropped
  ) then
    raise exception 'Sandbox order table does not match the reviewed inventory lifecycle contract';
  end if;
  if not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_inventory'::regclass and attname='sku' and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid='public.sandbox_inventory'::regclass and attname='stock_quantity'
      and atttypid='integer'::regtype and not attisdropped
  ) then
    raise exception 'Sandbox inventory table does not match the reviewed inventory lifecycle contract';
  end if;
end
$$;

create table public.sandbox_inventory_reservations (
  order_id uuid not null references public.sandbox_orders(id) on delete cascade,
  sku text not null,
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  primary key (order_id, sku)
);

alter table public.sandbox_inventory_reservations enable row level security;
revoke all on public.sandbox_inventory_reservations from public, anon, authenticated;
grant select, insert, update, delete on public.sandbox_inventory_reservations to service_role;
create policy "Service role manages sandbox inventory reservations"
  on public.sandbox_inventory_reservations for all to service_role
  using (true) with check (true);

create function public.reserve_sandbox_inventory(p_order uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  o public.sandbox_orders%rowtype;
  allocation record;
  available integer;
  changed integer;
  protector_total bigint;
begin
  select * into o from public.sandbox_orders where id=p_order for update;
  if not found then raise exception 'Sandbox order not found'; end if;
  if o.status <> 'pending' then raise exception 'Sandbox order is not pending'; end if;

  if o.inventory_state='reserved' then
    if exists (select 1 from public.sandbox_inventory_reservations where order_id=p_order) then
      return false;
    end if;
    raise exception 'Sandbox reservation state is inconsistent';
  end if;
  if o.inventory_state in ('deducted','released') then
    raise exception 'Sandbox inventory is already terminal';
  end if;
  if jsonb_typeof(o.items) <> 'array' or jsonb_array_length(o.items)=0 then
    raise exception 'Sandbox order items are invalid';
  end if;

  select coalesce(sum((item->>'quantity')::bigint * coalesce(nullif(item->>'pieces_per_pack','')::bigint,0)),0)
    into protector_total
    from jsonb_array_elements(o.items) item;
  if protector_total <> coalesce(o.protector_count,0) then
    raise exception 'Sandbox protector count does not match order items';
  end if;

  for allocation in
    select stock_sku, sum(units)::bigint as quantity
    from (
      select
        case when coalesce(nullif(item->>'pieces_per_pack','')::bigint,0)>0
          then 'joint-protectors' else item->>'sku' end as stock_sku,
        case when coalesce(nullif(item->>'pieces_per_pack','')::bigint,0)>0
          then (item->>'quantity')::bigint * (item->>'pieces_per_pack')::bigint
          else (item->>'quantity')::bigint end as units
      from jsonb_array_elements(o.items) item
    ) requested
    group by stock_sku
    order by stock_sku
  loop
    if allocation.stock_sku is null or allocation.stock_sku='' or allocation.quantity<=0 or allocation.quantity>2147483647 then
      raise exception 'Sandbox inventory request is invalid';
    end if;
    select stock_quantity into available
      from public.sandbox_inventory
      where sku=allocation.stock_sku
      for update;
    if not found or available<allocation.quantity then
      raise exception 'Insufficient sandbox inventory for %', allocation.stock_sku;
    end if;
    update public.sandbox_inventory
      set stock_quantity=stock_quantity-allocation.quantity
      where sku=allocation.stock_sku and stock_quantity>=allocation.quantity;
    get diagnostics changed = row_count;
    if changed<>1 then raise exception 'Sandbox inventory changed during reservation'; end if;
    insert into public.sandbox_inventory_reservations(order_id,sku,quantity)
      values(p_order,allocation.stock_sku,allocation.quantity);
  end loop;

  if not exists (select 1 from public.sandbox_inventory_reservations where order_id=p_order) then
    raise exception 'Sandbox order has no reservable inventory';
  end if;
  update public.sandbox_orders set inventory_state='reserved' where id=p_order;
  return true;
end
$$;
revoke all on function public.reserve_sandbox_inventory(uuid) from public, anon, authenticated;
grant execute on function public.reserve_sandbox_inventory(uuid) to service_role;

create function public.finish_sandbox_order(
  p_order uuid,
  p_session text,
  p_paid_at timestamptz,
  p_tax integer,
  p_email text,
  p_shipping jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  o public.sandbox_orders%rowtype;
begin
  select * into o from public.sandbox_orders where id=p_order for update;
  if not found then raise exception 'Sandbox order not found'; end if;
  if p_session is null or p_session !~ '^cs_test_' or o.stripe_session_id is distinct from p_session then
    raise exception 'Sandbox Stripe session mismatch';
  end if;
  if o.status='paid' and o.inventory_state='deducted' then return false; end if;
  if o.status='expired' and o.inventory_state='released' then raise exception 'Sandbox reservation was already released'; end if;
  if o.status<>'pending' or o.inventory_state<>'reserved' then raise exception 'Sandbox order is not awaiting payment with a reservation'; end if;
  if not exists (select 1 from public.sandbox_inventory_reservations where order_id=p_order) then
    raise exception 'Missing sandbox inventory reservation';
  end if;
  if p_paid_at is null or p_tax is null or p_tax<0 then raise exception 'Sandbox payment details are invalid'; end if;

  update public.sandbox_orders
    set status='paid',inventory_state='deducted',fulfillment_state='awaiting_shipment',
        paid_at=p_paid_at,tax_cents=p_tax,customer_email=p_email,shipping_details=p_shipping
    where id=p_order;
  delete from public.sandbox_inventory_reservations where order_id=p_order;
  return true;
end
$$;
revoke all on function public.finish_sandbox_order(uuid,text,timestamptz,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.finish_sandbox_order(uuid,text,timestamptz,integer,text,jsonb) to service_role;

create function public.release_sandbox_inventory(p_order uuid, p_session text, p_reason text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  o public.sandbox_orders%rowtype;
  reservation record;
  changed integer;
begin
  if p_reason is null or p_reason not in ('session_expired','payment_failed','session_create_failed') then
    raise exception 'Invalid sandbox release reason';
  end if;
  select * into o from public.sandbox_orders where id=p_order for update;
  if not found then raise exception 'Sandbox order not found'; end if;

  if p_reason='session_create_failed' then
    if p_session is not null or o.stripe_session_id is not null then
      raise exception 'Session-created failure must not have a Stripe session';
    end if;
  elsif p_session is null or p_session !~ '^cs_test_' or o.stripe_session_id is distinct from p_session then
    raise exception 'Sandbox Stripe session mismatch';
  end if;

  if o.status='expired' and o.inventory_state='released' then return false; end if;
  if o.status='paid' and o.inventory_state='deducted' then return false; end if;
  if o.status<>'pending' or o.inventory_state<>'reserved' then return false; end if;
  if not exists (select 1 from public.sandbox_inventory_reservations where order_id=p_order) then
    raise exception 'Missing sandbox inventory reservation';
  end if;

  for reservation in
    select sku,quantity from public.sandbox_inventory_reservations
    where order_id=p_order order by sku
  loop
    update public.sandbox_inventory
      set stock_quantity=stock_quantity+reservation.quantity
      where sku=reservation.sku and stock_quantity<=2147483647-reservation.quantity;
    get diagnostics changed = row_count;
    if changed<>1 then raise exception 'Could not restore sandbox inventory for %', reservation.sku; end if;
  end loop;
  delete from public.sandbox_inventory_reservations where order_id=p_order;
  update public.sandbox_orders
    set status='expired',inventory_state='released',fulfillment_state='cancelled'
    where id=p_order;
  return true;
end
$$;
revoke all on function public.release_sandbox_inventory(uuid,text,text) from public, anon, authenticated;
grant execute on function public.release_sandbox_inventory(uuid,text,text) to service_role;
