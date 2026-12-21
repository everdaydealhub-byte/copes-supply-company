-- STAGING ONLY: bclnypsfhfmsgyoapjxt. Do not put this in production migration paths.
-- Fresh encrypted staging backup and restore verification required.
begin;
do $$ begin
 if to_regclass('public.staging_customer_access') is null or to_regclass('store_internal.staging_test_holds') is null
 or to_regclass('store_internal.staging_test_events') is null or to_regclass('public.live_orders') is not null then
  raise exception 'Expected isolated staging schema, refusing migration';
 end if;
end $$;
alter table public.products add column packed_weight_oz numeric,
 add column box_length_in numeric, add column box_width_in numeric,
 add column box_height_in numeric, add column bagged_weight_oz numeric;
alter table public.products add constraint products_bagged_weight_oz_check check (bagged_weight_oz>0 and bagged_weight_oz<=2400),
 add constraint valid_package_dimensions check (
 (packed_weight_oz is null and box_length_in is null and box_width_in is null and box_height_in is null)
 or (packed_weight_oz is not null and box_length_in is not null and box_width_in is not null and box_height_in is not null
 and packed_weight_oz between 0.16 and 2400 and box_length_in between 0.1 and 108 and box_width_in between 0.1 and 108 and box_height_in between 0.1 and 108));
-- Recorded production parcel measurements, copied read-only by exact SKU. No inventory or price changes.
-- 100-pack bagged weight needs remeasurement; no combined packing until real box profiles are saved.
do $$ declare n integer; begin
 update public.products p set packed_weight_oz=v.w,box_length_in=v.l,box_width_in=v.b,box_height_in=v.h,bagged_weight_oz=v.bag
 from (values
    ('jp- 50',2,12,3,2,0.95),
    ('jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99',18,13,9,5,16.65),
    ('jp-100',3,12,4,2.5,0.7),
    ('jp-150',4,12,5,3,2.54),
    ('jp-200',4,12,5,3.8,3.32),
    ('jp-300',6,12,6,3,5.09),
    ('jp-500',9.01,10,9,4,8.39),
    ('sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting',10.34,10,10,3,null)
 ) as v(sku,w,l,b,h,bag) where p.sku=v.sku;
 get diagnostics n=row_count;
 if n<>8 then raise exception 'Expected 8 measured staging SKUs (got %)',n; end if;
end $$;
create table public.shipping_boxes (
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(name) between 1 and 100),
 length_in numeric not null check(length_in between 0.1 and 108),
 width_in numeric not null check(width_in between 0.1 and 108),
 height_in numeric not null check(height_in between 0.1 and 108),
 empty_oz numeric not null check(empty_oz between 0 and 2400),
 protector_capacity integer not null check(protector_capacity between 0 and 100000),
 max_packed_oz numeric not null check(max_packed_oz between 0.16 and 2400),
 package_type text not null default 'box' check(package_type in ('box','envelope')),
 inner_length_in numeric,inner_width_in numeric,inner_height_in numeric,
 check(max_packed_oz>empty_oz),
 constraint shipping_boxes_inner_dimensions check (
 (inner_length_in is null and inner_width_in is null and inner_height_in is null) or
 (inner_length_in is not null and inner_width_in is not null and inner_height_in is not null
 and inner_length_in between 0.1 and length_in and inner_width_in between 0.1 and width_in and inner_height_in between 0.1 and height_in)));
alter table public.shipping_boxes enable row level security;
revoke all on public.shipping_boxes from public,anon,authenticated;
grant select on public.shipping_boxes to service_role;
-- Production's shipping_boxes table is empty. Do not invent measured pack profiles.
-- Separate opt-in outbox leaves all historic fixtures and already-sent manual mail untouched.
create table store_internal.staging_auto_mail_orders (
 order_id uuid primary key references store_internal.staging_orders(id) on delete restrict,
 enabled_at timestamptz not null default now(),
 shippo_transaction_id text unique check(shippo_transaction_id ~ '^[a-f0-9]{32}$')
);
create table store_internal.staging_auto_mail_outbox (
 order_id uuid not null references store_internal.staging_auto_mail_orders(order_id) on delete restrict,
 kind text not null check(kind in ('confirmation','receipt','label_created','in_transit','delivered')),
 snapshot jsonb not null check(jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=48000),
 state text not null default 'pending' check(state in ('pending','sending','sent','review')),
 created_at timestamptz not null default now(),
 claim_token uuid,
 attempted_at timestamptz,
 sent_at timestamptz,
 provider_id text unique check(provider_id ~ '^[a-f0-9-]{36}$'),
 error_code text check(error_code in ('configuration','provider_rejected','uncertain','invalid_snapshot')),
 primary key(order_id,kind),
 check((state='pending' and claim_token is null and attempted_at is null)
 or (state in ('sending','sent','review') and claim_token is not null and attempted_at is not null)),
 check((state='sent' and sent_at is not null and provider_id is not null) or (state<>'sent' and sent_at is null and provider_id is null))
);
alter table store_internal.staging_auto_mail_orders enable row level security;
alter table store_internal.staging_auto_mail_outbox enable row level security;
revoke all on store_internal.staging_auto_mail_orders,store_internal.staging_auto_mail_outbox from public,anon,authenticated;
-- Opt-in is only available to the private staging harness before a sandbox session is bound.
create function public.staging_auto_mail_enable(p_order uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare o store_internal.staging_orders%rowtype;
begin
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 if o.status<>'pending' or o.stripe_test_session_id is not null or not exists(
 select 1 from store_internal.staging_test_holds where order_id=p_order and state='reserved' and session_id is null)
 then raise exception 'Unbound reserved staging order required'; end if;
 insert into store_internal.staging_auto_mail_orders(order_id) values(p_order) on conflict do nothing;
 return true;
end $$;
create function store_internal.staging_auto_mail_enqueue() returns trigger
language plpgsql set search_path='' as $$
declare tx text; payload jsonb; k text; kinds text[]:=array['confirmation','receipt'];
begin
 if new.status<>'paid' or new.paid_at is null or new.stripe_test_session_id is null or not exists(
 select 1 from store_internal.staging_auto_mail_orders where order_id=new.id)
 then return new; end if;
 if not exists(select 1 from store_internal.staging_test_holds where order_id=new.id and session_id=new.stripe_test_session_id and state='deducted')
 then return new;end if;
 select shippo_transaction_id into tx from store_internal.staging_auto_mail_orders where order_id=new.id;
 if tx is not null and new.tracking_number is not null and new.tracking_carrier is not null then
  kinds:=kinds||array['label_created'];
  if new.tracking_status='TRANSIT' then kinds:=kinds||array['in_transit'];
  elsif new.tracking_status='DELIVERED' then kinds:=kinds||array['delivered'];end if;
 end if;
 payload:=jsonb_build_object('order_id',new.id,'mode',case when new.user_id is null then 'guest' else 'account' end,
 'items',new.items,'subtotal_cents',new.subtotal_cents,'shipping_cents',new.shipping_cents,'tax_cents',new.tax_cents,
 'carrier',new.tracking_carrier,'tracking_number',new.tracking_number,'tracking_status',new.tracking_status);
 foreach k in array kinds loop
  insert into store_internal.staging_auto_mail_outbox(order_id,kind,snapshot) values(new.id,k,payload) on conflict(order_id,kind) do nothing;
 end loop;
 return new;
end $$;
create trigger staging_auto_mail_order_changed after insert or update on store_internal.staging_orders
 for each row execute function store_internal.staging_auto_mail_enqueue();
-- Service-only atomic durable claim. Sending/review are deliberately NOT reclaimed automatically;
-- a crash or ambiguous provider response must be reconciled, never blindly resent.
create function public.staging_auto_mail_claim(p_order uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r store_internal.staging_auto_mail_outbox%rowtype;
begin
 with candidate as (
 select q.order_id,q.kind from store_internal.staging_auto_mail_outbox q
 join store_internal.staging_orders o on o.id=q.order_id
 where q.order_id=p_order and q.state='pending' and o.status='paid' and exists(
   select 1 from store_internal.staging_test_events e where e.order_id=o.id and e.session_id=o.stripe_test_session_id and e.outcome='paid')
 order by case q.kind when 'confirmation' then 1 when 'receipt' then 2 when 'label_created' then 3 when 'in_transit' then 4 else 5 end
 limit 1 for update of q skip locked
 ) update store_internal.staging_auto_mail_outbox q set state='sending',claim_token=gen_random_uuid(),attempted_at=now()
 from candidate c where q.order_id=c.order_id and q.kind=c.kind returning q.* into r;
 if not found then return null;end if;
 return jsonb_build_object('kind',r.kind,'claim_token',r.claim_token,'snapshot',r.snapshot);
end $$;
create function public.staging_auto_mail_finish(p_order uuid,p_kind text,p_claim uuid,p_provider_id text,p_error text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if (p_provider_id is null)=(p_error is null) then raise exception 'Exactly one result required';end if;
 update store_internal.staging_auto_mail_outbox set state=case when p_provider_id is not null then 'sent' else 'review' end,
 provider_id=p_provider_id,sent_at=case when p_provider_id is not null then now() else null end,error_code=p_error
 where order_id=p_order and kind=p_kind and state='sending' and claim_token=p_claim;
 return found;
end $$;
-- Exact provider test label verified by server before calling, and bound paid event verified here.
create function public.staging_auto_mail_record_label(p_order uuid,p_session text,p_transaction text,p_carrier text,p_tracking text) returns boolean
language plpgsql security definer set search_path='' as $$
declare o store_internal.staging_orders%rowtype; a store_internal.staging_auto_mail_orders%rowtype;
begin
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 select * into a from store_internal.staging_auto_mail_orders where order_id=p_order for update;
 if not found then return false;end if;
 if o.status<>'paid' or o.stripe_test_session_id is distinct from p_session or p_session not like 'cs_test_%'
 or not exists(select 1 from store_internal.staging_test_events where order_id=p_order and session_id=p_session and outcome='paid')
 or p_transaction is null or p_transaction !~ '^[a-f0-9]{32}$' or p_carrier is null or p_carrier not in ('UPS','USPS')
 or p_tracking is null or length(p_tracking) not between 1 and 120 then raise exception 'Verified test shipment required';end if;
 if a.shippo_transaction_id is not null then
  if a.shippo_transaction_id<>p_transaction or o.tracking_carrier is distinct from p_carrier or o.tracking_number is distinct from p_tracking then
   raise exception 'Conflicting test label';end if;
  return true;
 end if;
 update store_internal.staging_auto_mail_orders set shippo_transaction_id=p_transaction where order_id=p_order;
 update store_internal.staging_orders set tracking_number=p_tracking,tracking_carrier=p_carrier,fulfillment_status='label_created',tracking_status='UNKNOWN' where id=p_order;
 return true;
end $$;
-- Only an operator-verified documented Shippo TEST status can advance this isolated record.
create function public.staging_auto_mail_tracking(p_order uuid,p_session text,p_status text) returns boolean
language plpgsql security definer set search_path='' as $$
declare o store_internal.staging_orders%rowtype;
begin
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 if o.status<>'paid' or o.stripe_test_session_id is distinct from p_session or not exists(
 select 1 from store_internal.staging_auto_mail_orders where order_id=p_order and shippo_transaction_id is not null)
 or not exists(select 1 from store_internal.staging_test_events where order_id=p_order and session_id=p_session and outcome='paid')
 or p_status is null or p_status not in ('TRANSIT','DELIVERED') then raise exception 'Verified test tracking required';end if;
 if o.tracking_status='DELIVERED' or o.tracking_status=p_status then return true;end if;
 update store_internal.staging_orders set tracking_status=p_status,
 fulfillment_status=case when p_status='DELIVERED' then 'delivered' else 'shipped' end where id=p_order;
 return true;
end $$;
revoke all on function public.staging_auto_mail_enable(uuid),public.staging_auto_mail_claim(uuid),
 public.staging_auto_mail_finish(uuid,text,uuid,text,text),public.staging_auto_mail_record_label(uuid,text,text,text,text),
 public.staging_auto_mail_tracking(uuid,text,text) from public,anon,authenticated;
grant execute on function public.staging_auto_mail_enable(uuid),public.staging_auto_mail_claim(uuid),
 public.staging_auto_mail_finish(uuid,text,uuid,text,text),public.staging_auto_mail_record_label(uuid,text,text,text,text),
 public.staging_auto_mail_tracking(uuid,text,text) to service_role;
commit;
