-- STAGING ONLY: bclnypsfhfmsgyoapjxt. Never apply to production.
begin;
alter table public.products
 add column if not exists stock_quantity integer not null default 0 check(stock_quantity>=0),
 add column if not exists draft boolean not null default false,
 add column if not exists on_homepage boolean not null default false,
 add column if not exists packed_weight_oz numeric(10,2) check(packed_weight_oz>0),
 add column if not exists box_length_in numeric(10,2) check(box_length_in>0),
 add column if not exists box_width_in numeric(10,2) check(box_width_in>0),
 add column if not exists box_height_in numeric(10,2) check(box_height_in>0),
 add column if not exists bagged_weight_oz numeric(10,2) check(bagged_weight_oz>0);
create table if not exists public.shared_inventory(sku text primary key,stock_quantity integer not null check(stock_quantity>=0),updated_at timestamptz not null default now());
insert into public.shared_inventory(sku,stock_quantity) values('joint-protectors',10000) on conflict(sku) do nothing;
create table if not exists public.product_costs(product_id uuid primary key references public.products(id) on delete cascade,unit_cost_cents integer check(unit_cost_cents>=0));
create table if not exists public.shipping_boxes(
 id uuid primary key default gen_random_uuid(),name text not null,length_in numeric(8,2) not null check(length_in>0),width_in numeric(8,2) not null check(width_in>0),
 height_in numeric(8,2) not null check(height_in>0),inner_length_in numeric(8,2),inner_width_in numeric(8,2),inner_height_in numeric(8,2),
 empty_oz numeric(10,2) not null default 0 check(empty_oz>=0),protector_capacity integer, max_packed_oz numeric(10,2) not null check(max_packed_oz>0),
 package_type text not null default 'box' check(package_type in ('box','envelope'))
);
alter table public.shared_inventory enable row level security;
alter table public.product_costs enable row level security;
alter table public.shipping_boxes enable row level security;
revoke all on public.shared_inventory,public.product_costs,public.shipping_boxes from public,anon,authenticated;
grant select,insert,update,delete on public.shared_inventory,public.product_costs,public.shipping_boxes to authenticated;
create policy "Staging tester manages shared inventory" on public.shared_inventory to authenticated using(exists(select 1 from public.staging_customer_access a where a.user_id=(select auth.uid()))) with check(exists(select 1 from public.staging_customer_access a where a.user_id=(select auth.uid())));
create policy "Staging tester manages costs" on public.product_costs to authenticated using(exists(select 1 from public.staging_customer_access a where a.user_id=(select auth.uid()))) with check(exists(select 1 from public.staging_customer_access a where a.user_id=(select auth.uid())));
create policy "Staging tester manages boxes" on public.shipping_boxes to authenticated using(exists(select 1 from public.staging_customer_access a where a.user_id=(select auth.uid()))) with check(exists(select 1 from public.staging_customer_access a where a.user_id=(select auth.uid())));
grant select on public.products,public.shared_inventory,public.shipping_boxes,public.product_costs to service_role;
grant select,insert,update,delete on public.products,public.shared_inventory,public.shipping_boxes,public.product_costs to service_role;

create function public.save_catalog_product(p_id uuid,p_expected_stock integer,p_product jsonb,p_cost_cents integer)
returns uuid language plpgsql security invoker set search_path='' as $$
declare p public.products; saved_id uuid;
begin
 if not exists(select 1 from public.staging_customer_access where user_id=(select auth.uid())) then raise exception 'Staging tester access required'; end if;
 p:=jsonb_populate_record(null::public.products,p_product);
 if p_id is null then
  insert into public.products(sku,name,category,description,price,stock_quantity,image_url,active,draft,out_of_stock,on_homepage,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz)
  values(p.sku,p.name,p.category,p.description,p.price,p.stock_quantity,p.image_url,p.active,p.draft,p.out_of_stock,p.on_homepage,p.packed_weight_oz,p.box_length_in,p.box_width_in,p.box_height_in,p.bagged_weight_oz)
  returning id into saved_id;
 else
  update public.products x set sku=p.sku,name=p.name,category=p.category,description=p.description,price=p.price,stock_quantity=p.stock_quantity,image_url=p.image_url,active=p.active,draft=p.draft,out_of_stock=p.out_of_stock,on_homepage=p.on_homepage,packed_weight_oz=p.packed_weight_oz,box_length_in=p.box_length_in,box_width_in=p.box_width_in,box_height_in=p.box_height_in,bagged_weight_oz=p.bagged_weight_oz
  where x.id=p_id and x.stock_quantity=p_expected_stock returning x.id into saved_id;
  if not found then raise exception 'Stock changed while editing. Reopen the product.'; end if;
 end if;
 insert into public.product_costs(product_id,unit_cost_cents) values(saved_id,p_cost_cents) on conflict(product_id) do update set unit_cost_cents=excluded.unit_cost_cents;
 return saved_id;
end $$;
revoke all on function public.save_catalog_product(uuid,integer,jsonb,integer) from public,anon,authenticated;
grant execute on function public.save_catalog_product(uuid,integer,jsonb,integer) to authenticated;

alter table store_internal.staging_orders
 add column if not exists protector_count integer not null default 0 check(protector_count>=0),
 add column if not exists reservation_expires_at timestamptz,
 add column if not exists shipping_service text,
 add column if not exists shipping_quote jsonb,
 add column if not exists label_state text not null default 'not_created',
 add column if not exists label_transaction_id text,
 add column if not exists label_url text,
 add column if not exists label_carrier text,
 add column if not exists confirmation_status text not null default 'not_sent',
 add column if not exists shipment_email_status text not null default 'not_sent';
create table store_internal.staging_mixed_quotes(
 id uuid primary key,cart_fingerprint text not null,address jsonb not null,items jsonb not null,parcel jsonb not null,rates jsonb not null,
 created_at timestamptz not null default now(),used_order_id uuid references store_internal.staging_orders(id),expires_at timestamptz not null
);
create table store_internal.staging_mixed_holds(
 order_id uuid primary key references store_internal.staging_orders(id),session_id text unique,items jsonb not null,state text not null default 'reserved' check(state in ('reserved','deducted','released'))
);
create table if not exists store_internal.staging_mixed_events(
 event_id text primary key,order_id uuid not null references store_internal.staging_orders(id),session_id text not null,outcome text not null check(outcome in ('paid','expired')),total_cents integer not null,received_at timestamptz not null default now()
);
alter table store_internal.staging_mixed_quotes enable row level security;
alter table store_internal.staging_mixed_holds enable row level security;
alter table store_internal.staging_mixed_events enable row level security;
revoke all on store_internal.staging_mixed_quotes,store_internal.staging_mixed_holds,store_internal.staging_mixed_events from public,anon,authenticated;
grant select,insert,update on store_internal.staging_mixed_quotes,store_internal.staging_mixed_holds,store_internal.staging_mixed_events to service_role;
create function public.staging_mixed_save_quote(p_id uuid,p_fingerprint text,p_address jsonb,p_items jsonb,p_parcels jsonb,p_rates jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 insert into store_internal.staging_mixed_quotes(id,cart_fingerprint,address,items,parcel,rates,expires_at)
 values(p_id,p_fingerprint,p_address,p_items,p_parcels,p_rates,now()+interval '15 minutes');
end $$;
create function public.staging_mixed_orders()
returns table(id uuid,created_at timestamptz,paid_at timestamptz,status text,items jsonb,subtotal_cents integer,shipping_cents integer,tax_cents integer,fulfillment_status text,tracking_number text,tracking_carrier text,stripe_test_session_id text,label_state text,label_transaction_id text)
language sql security definer set search_path='' as $$
 select id,created_at,paid_at,status,items,subtotal_cents,shipping_cents,tax_cents,fulfillment_status,tracking_number,tracking_carrier,stripe_test_session_id,label_state,label_transaction_id
 from store_internal.staging_orders
 order by created_at desc limit 50;
$$;
revoke all on function public.staging_mixed_save_quote(uuid,text,jsonb,jsonb,jsonb,jsonb),public.staging_mixed_orders() from public,anon,authenticated;
grant execute on function public.staging_mixed_save_quote(uuid,text,jsonb,jsonb,jsonb,jsonb),public.staging_mixed_orders() to service_role;

create function public.staging_mixed_reserve(p_id uuid,p_user uuid,p_quote uuid,p_fingerprint text,p_rate text,p_items jsonb,p_subtotal integer,p_pieces integer,p_expiry timestamptz,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q store_internal.staging_mixed_quotes%rowtype; rate jsonb; available integer; reserved_pieces integer; item jsonb; stock integer; email text;
begin
 select * into strict q from store_internal.staging_mixed_quotes where id=p_quote for update;
 if q.used_order_id is not null or q.expires_at<now() or q.cart_fingerprint<>p_fingerprint then raise exception 'Quote unavailable'; end if;
 select x into strict rate from jsonb_array_elements(q.rates) x where x->>'rate_id'=p_rate;
 if (rate->>'cents')::integer<=0 then raise exception 'Invalid shipping rate'; end if;
 if p_user is null then email:='cope-test-guest@example.com'; else
  select u.email into email from auth.users u join public.staging_customer_access a on a.user_id=u.id where u.id=p_user and u.email_confirmed_at is not null;
  if email is null then raise exception 'Authorized staging account required'; end if;
 end if;
 select stock_quantity into strict available from public.shared_inventory where sku='joint-protectors' for update;
 select coalesce(sum(coalesce((h.items->>'pieces')::integer,0)),0)::integer into reserved_pieces
 from store_internal.staging_mixed_holds h where h.state='reserved';
 if p_pieces>available-reserved_pieces then raise exception 'Insufficient staging protectors'; end if;
 for item in select * from jsonb_array_elements(p_items) loop
  if coalesce((item->>'pieces_per_pack')::integer,0)=0 then
   select stock_quantity into strict stock from public.products where sku=item->>'sku' for update;
   if (item->>'quantity')::integer>stock then raise exception 'Insufficient staging product stock'; end if;
  end if;
 end loop;
 perform store_internal.stage_create_order(p_id,p_user,email,p_items,p_subtotal,(rate->>'cents')::integer,p_policy,p_ack,p_language);
 update store_internal.staging_orders set protector_count=p_pieces,reservation_expires_at=p_expiry,shipping_service=(rate->>'carrier')||' '||(rate->>'service'),shipping_quote=jsonb_build_object('address',q.address,'rate_id',p_rate,'quote_id',p_quote,'parcel_rates',rate->'parcel_rates') where id=p_id;
 insert into store_internal.staging_mixed_holds(order_id,items) values(p_id,jsonb_build_object('pieces',p_pieces,'items',p_items));
 update store_internal.staging_mixed_quotes set used_order_id=p_id where id=p_quote;
 return jsonb_build_object('order_id',p_id,'shipping_cents',(rate->>'cents')::integer,'shipping_service',(rate->>'carrier')||' '||(rate->>'service'),'address',q.address);
end $$;
create function public.staging_mixed_bind(p_order uuid,p_session text) returns void language plpgsql security definer set search_path='' as $$
begin
 update store_internal.staging_mixed_holds set session_id=p_session where order_id=p_order and state='reserved' and session_id is null;
 if not found then raise exception 'Hold cannot be bound'; end if;
 update store_internal.staging_orders set stripe_test_session_id=p_session where id=p_order and status='pending';
 if not found then raise exception 'Pending order required'; end if;
end $$;
create function public.staging_mixed_apply_event(p_event text,p_order uuid,p_session text,p_outcome text,p_subtotal integer,p_shipping integer,p_tax integer)
returns text language plpgsql security definer set search_path='' as $$
declare h store_internal.staging_mixed_holds%rowtype; o store_internal.staging_orders%rowtype; prior store_internal.staging_mixed_events%rowtype; item jsonb; stock integer;
begin
 select * into prior from store_internal.staging_mixed_events where event_id=p_event;
 if found then
  if prior.order_id<>p_order or prior.session_id<>p_session or prior.outcome<>p_outcome or prior.total_cents<>p_subtotal+p_shipping+p_tax then raise exception 'Conflicting event'; end if;
  return 'duplicate';
 end if;
 select * into strict h from store_internal.staging_mixed_holds where order_id=p_order for update;
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 if h.session_id is distinct from p_session or o.stripe_test_session_id is distinct from p_session or o.subtotal_cents<>p_subtotal or o.shipping_cents<>p_shipping then raise exception 'Session or amount mismatch'; end if;
 if h.state<>'reserved' or o.status<>'pending' then raise exception 'Conflicting terminal state'; end if;
 if p_outcome='paid' then
  select stock_quantity into strict stock from public.shared_inventory where sku='joint-protectors' for update;
  if o.protector_count>stock then raise exception 'Staging stock underflow'; end if;
  update public.shared_inventory set stock_quantity=stock_quantity-o.protector_count,updated_at=now() where sku='joint-protectors';
  for item in select * from jsonb_array_elements(h.items->'items') loop
   if coalesce((item->>'pieces_per_pack')::integer,0)=0 then
    update public.products set stock_quantity=stock_quantity-(item->>'quantity')::integer where sku=item->>'sku' and stock_quantity>=(item->>'quantity')::integer;
    if not found then raise exception 'Staging product stock underflow'; end if;
   end if;
  end loop;
  update store_internal.staging_mixed_holds set state='deducted' where order_id=p_order;
  update store_internal.staging_orders set status='paid',paid_at=now(),tax_cents=p_tax,confirmation_status='queued' where id=p_order;
 else
  update store_internal.staging_mixed_holds set state='released' where order_id=p_order;
  update store_internal.staging_orders set status='expired' where id=p_order;
 end if;
 insert into store_internal.staging_mixed_events(event_id,order_id,session_id,outcome,total_cents) values(p_event,p_order,p_session,p_outcome,p_subtotal+p_shipping+p_tax);
 return p_outcome;
end $$;
revoke all on function public.staging_mixed_reserve(uuid,uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text),public.staging_mixed_bind(uuid,text),public.staging_mixed_apply_event(text,uuid,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.staging_mixed_reserve(uuid,uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text),public.staging_mixed_bind(uuid,text),public.staging_mixed_apply_event(text,uuid,text,text,integer,integer,integer) to service_role;
create function public.staging_mixed_label_plan(p_order uuid,p_session text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o store_internal.staging_orders%rowtype;
begin
 select * into strict o from store_internal.staging_orders where id=p_order and stripe_test_session_id=p_session and status='paid';
 return jsonb_build_object('shipping_service',o.shipping_service,'shipping_cents',o.shipping_cents,'parcel_rates',o.shipping_quote->'parcel_rates');
end $$;
create function public.staging_mixed_record_labels(p_order uuid,p_session text,p_labels jsonb,p_carrier text)
returns boolean language plpgsql security definer set search_path='' as $$
declare first jsonb;
begin
 first:=p_labels->0;
 update store_internal.staging_orders set label_state='created',label_transaction_id=first->>'transaction_id',label_url=first->>'label_url',label_carrier=p_carrier,tracking_number=first->>'tracking_number',fulfillment_status='awaiting_shipment' where id=p_order and status='paid' and stripe_test_session_id=p_session;
 if not found then raise exception 'Paid staging order required'; end if;
 return true;
end $$;
revoke all on function public.staging_mixed_label_plan(uuid,text),public.staging_mixed_record_labels(uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.staging_mixed_label_plan(uuid,text),public.staging_mixed_record_labels(uuid,text,jsonb,text) to service_role;
commit;
