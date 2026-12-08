alter table public.products
  add column draft boolean not null default false,
  add column out_of_stock boolean not null default false,
  add column on_homepage boolean not null default false,
  add constraint product_draft_private check (not draft or not active),
  add constraint product_out_of_stock_public check (not out_of_stock or active);

create table public.product_costs (
  product_id uuid primary key references public.products(id) on delete cascade,
  unit_cost_cents integer check (unit_cost_cents >= 0)
);
create table public.inventory_cost_settings (
  sku text primary key references public.shared_inventory(sku),
  unit_cost_cents numeric(12,4) check (unit_cost_cents >= 0)
);
alter table public.product_costs enable row level security;
alter table public.inventory_cost_settings enable row level security;
revoke all on public.product_costs, public.inventory_cost_settings from public, anon, authenticated;
grant select, insert, update on public.product_costs, public.inventory_cost_settings to authenticated;
grant select on public.product_costs, public.inventory_cost_settings to service_role;

create policy "Owner manages product costs" on public.product_costs to authenticated
  using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
  with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner manages shared inventory cost" on public.inventory_cost_settings to authenticated
  using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
  with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);

create function public.save_catalog_product(p_id uuid, p_expected_stock integer, p_product jsonb, p_cost_cents integer)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare p public.products;
declare saved_id uuid;
begin
  if auth.uid() is distinct from 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid then
    raise exception 'Owner access required';
  end if;
  p := jsonb_populate_record(null::public.products, p_product);
  if p_id is null then
    insert into public.products (sku,name,category,description,price,stock_quantity,image_url,active,draft,out_of_stock,on_homepage,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz)
    values (p.sku,p.name,p.category,p.description,p.price,p.stock_quantity,p.image_url,p.active,p.draft,p.out_of_stock,p.on_homepage,p.packed_weight_oz,p.box_length_in,p.box_width_in,p.box_height_in,p.bagged_weight_oz)
    returning id into saved_id;
  else
    update public.products x set
      sku=p.sku,name=p.name,category=p.category,description=p.description,
      price=p.price,stock_quantity=p.stock_quantity,image_url=p.image_url,active=p.active,draft=p.draft,
      out_of_stock=p.out_of_stock,on_homepage=p.on_homepage,packed_weight_oz=p.packed_weight_oz,
      box_length_in=p.box_length_in,box_width_in=p.box_width_in,box_height_in=p.box_height_in,bagged_weight_oz=p.bagged_weight_oz
    where x.id=p_id and x.stock_quantity=p_expected_stock returning x.id into saved_id;
    if not found then raise exception 'Stock changed while editing. Reopen the product and try again.'; end if;
  end if;
  insert into public.product_costs (product_id,unit_cost_cents) values (saved_id,p_cost_cents)
  on conflict (product_id) do update set unit_cost_cents=excluded.unit_cost_cents;
  return saved_id;
end;
$$;
revoke all on function public.save_catalog_product(uuid,integer,jsonb,integer) from public, anon, authenticated;
grant execute on function public.save_catalog_product(uuid,integer,jsonb,integer) to authenticated;

alter table public.shipping_boxes add column package_type text not null default 'box'
  check (package_type in ('box','envelope'));

alter table public.live_orders
  add column packing_stage text check (packing_stage in ('packaging','ready')),
  add column delivered_at timestamptz,
  add column processing_fee_cents integer check (processing_fee_cents >= 0),
  add column refunded_cents integer not null default 0 check (refunded_cents >= 0),
  add column product_cost_cents integer check (product_cost_cents >= 0),
  add column purchased_product_ids uuid[],
  add column review_token uuid unique,
  add column confirmed_package jsonb,
  add column shipment_tracking_status text,
  add column label_refund_id text,
  add column label_refund_status text;

grant update (packing_stage) on public.live_orders to authenticated;
create policy "Owner manages packing stage" on public.live_orders for update to authenticated
  using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and status='paid'
    and inventory_state='deducted' and delivered_at is null and fulfillment_state='awaiting_shipment')
  with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and status='paid'
    and inventory_state='deducted' and delivered_at is null and fulfillment_state='awaiting_shipment');

alter table public.live_notification_queue
  add column available_at timestamptz not null default now(),
  drop constraint live_notification_queue_kind_check;
alter table public.live_notification_queue add constraint live_notification_queue_kind_check check (
  kind in ('customer_confirmation','owner_push','customer_delivery','customer_review','customer_cancel','customer_refund')
);
create index live_customer_notification_due on public.live_notification_queue (available_at)
  where state='pending';

create schema if not exists store_internal;
revoke all on schema store_internal from public, anon, authenticated;

create function store_internal.snapshot_order_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='paid' and old.status is distinct from 'paid' then
    select coalesce(array_agg(distinct p.id) filter (where p.id is not null),'{}'::uuid[]),
           case when count(*)>0 and count(c.unit_cost_cents)=count(*)
                then sum(c.unit_cost_cents::bigint*(i->>'quantity')::integer)::integer end
      into new.purchased_product_ids,new.product_cost_cents
    from jsonb_array_elements(new.items) i
    left join public.products p on p.sku=i->>'sku'
    left join public.product_costs c on c.product_id=p.id;
  end if;
  if new.delivered_at is not null and old.delivered_at is null and new.status='paid' then
    new.review_token := gen_random_uuid();
  end if;
  return new;
end;
$$;
create trigger snapshot_order_cost before update of status,delivered_at on public.live_orders
  for each row execute function store_internal.snapshot_order_cost();

create function store_internal.queue_store_lifecycle_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='paid' and new.delivered_at is not null and old.delivered_at is null then
    insert into public.live_notification_queue (order_id,kind,available_at) values
      (new.id,'customer_delivery',now()),(new.id,'customer_review',new.delivered_at+interval '7 days')
    on conflict do nothing;
  end if;
  if new.status='cancelled' and old.status is distinct from 'cancelled' then
    insert into public.live_notification_queue (order_id,kind) values (new.id,'customer_cancel') on conflict do nothing;
  end if;
  if new.status='refunded' and old.status is distinct from 'refunded' then
    insert into public.live_notification_queue (order_id,kind) values (new.id,'customer_refund') on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger queue_store_lifecycle_email after update of status,delivered_at on public.live_orders
  for each row execute function store_internal.queue_store_lifecycle_email();

alter table public.product_reviews add column verified_purchase boolean not null default false;
create table store_internal.review_redemptions (
  order_id uuid references public.live_orders(id),
  product_id uuid references public.products(id),
  primary key (order_id,product_id)
);
drop policy "Submit pending review for active product" on public.product_reviews;
create policy "Submit pending review for active product" on public.product_reviews for insert to anon, authenticated
  with check (status='pending' and not verified_purchase and exists
    (select 1 from public.products p where p.id=product_id and p.active));

create function public.submit_verified_review(p_token uuid,p_product uuid,p_name text,p_rating smallint,p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare order_id uuid;
begin
  select o.id into order_id from public.live_orders o
  where o.review_token=p_token and p_product=any(o.purchased_product_ids)
    and o.status='paid' and o.delivered_at is not null
    and o.delivered_at > now()-interval '365 days'
  for share;
  if order_id is null then raise exception 'Review link unavailable for this product'; end if;
  insert into store_internal.review_redemptions values (order_id,p_product);
  insert into public.product_reviews (product_id,display_name,rating,body,status,verified_purchase)
    values (p_product,btrim(p_name),p_rating,btrim(p_body),'pending',true);
end;
$$;
revoke all on function public.submit_verified_review(uuid,uuid,text,smallint,text) from public, anon, authenticated;
grant execute on function public.submit_verified_review(uuid,uuid,text,smallint,text) to anon, authenticated;
