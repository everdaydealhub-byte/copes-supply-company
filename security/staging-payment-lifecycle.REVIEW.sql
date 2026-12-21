-- REVIEW ONLY: isolated payment lifecycle. Apply only to bclnypsfhfmsgyoapjxt after a verified staging backup.
-- Never merge to production migrations; this is not the live inventory system.
begin;
do $$ begin
 if to_regclass('store_internal.staging_orders') is null or to_regclass('public.staging_customer_access') is null
 or to_regclass('store_internal.staging_policy_acceptances') is null then
 raise exception 'Staging integration schema required';
 end if;
end $$;
create table store_internal.staging_test_stock (
 sku text primary key check(sku='jp-100'),
 on_hand_pieces integer not null check(on_hand_pieces>=0)
);
insert into store_internal.staging_test_stock values ('jp-100',1000);
create table store_internal.staging_test_holds (
 order_id uuid primary key references store_internal.staging_orders(id),
 sku text not null references store_internal.staging_test_stock(sku),
 pieces integer not null check(pieces=100),
 state text not null default 'reserved' check(state in ('reserved','deducted','released')),
 session_id text unique check(session_id ~ '^cs_test_[A-Za-z0-9_]+$'),
 reserved_at timestamptz not null default now()
);
create table store_internal.staging_test_events (
 event_id text primary key check(event_id ~ '^evt_[A-Za-z0-9_]+$'),
 order_id uuid not null references store_internal.staging_test_holds(order_id),
 session_id text not null check(session_id ~ '^cs_test_[A-Za-z0-9_]+$'),
 outcome text not null check(outcome in ('paid','expired')),
 total_cents integer not null check(total_cents>0),
 received_at timestamptz not null default now()
);
alter table store_internal.staging_test_stock enable row level security;
alter table store_internal.staging_test_holds enable row level security;
alter table store_internal.staging_test_events enable row level security;
revoke all on store_internal.staging_test_stock,store_internal.staging_test_holds,store_internal.staging_test_events from public,anon,authenticated;
-- Owner-authenticated service-only RPC; no guest/normal account may create holds.
create function public.staging_test_reserve(p_order uuid,p_user uuid,p_shipping integer,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stock integer; reserved integer; unit_price integer; label text; email text;
begin
 if p_order is null or p_shipping is null or p_shipping<=0 or p_shipping>50000 then raise exception 'Invalid test checkout'; end if;
 if p_user is null then email:='cope-test-guest@example.com';
 else select u.email into email from auth.users u join public.staging_customer_access a on a.user_id=u.id
 where u.id=p_user and u.email_confirmed_at is not null;
 if email is null then raise exception 'Verified staging account required'; end if; end if;
 select round(price*100)::int,name into strict unit_price,label from public.products
 where sku='jp-100' and active and not out_of_stock;
 if unit_price<50 or unit_price>10000 then raise exception 'Invalid test catalog price'; end if;
 select on_hand_pieces into strict stock from store_internal.staging_test_stock where sku='jp-100' for update;
 select coalesce(sum(pieces),0)::int into reserved from store_internal.staging_test_holds where sku='jp-100' and state='reserved';
 if stock-reserved<100 then raise exception 'Insufficient isolated staging stock'; end if;
 perform store_internal.stage_create_order(p_order,p_user,email,
 jsonb_build_array(jsonb_build_object('sku','jp-100','name',label,'quantity',1,'unit_price_cents',unit_price,'pieces_per_pack',100)),
 unit_price,p_shipping,p_policy,p_ack,p_language);
 insert into store_internal.staging_test_holds(order_id,sku,pieces) values(p_order,'jp-100',100);
 return jsonb_build_object('order_id',p_order,'subtotal_cents',unit_price,'shipping_cents',p_shipping,'total_cents',unit_price+p_shipping,'available_pieces',stock-reserved-100);
end $$;
create function public.staging_test_bind(p_order uuid,p_session text)
returns void language plpgsql security definer set search_path='' as $$
declare h store_internal.staging_test_holds%rowtype;
begin
 if p_session is null or p_session !~ '^cs_test_[A-Za-z0-9_]+$' then raise exception 'Test session required'; end if;
 select * into strict h from store_internal.staging_test_holds where order_id=p_order for update;
 if h.state<>'reserved' or (h.session_id is not null and h.session_id<>p_session) then raise exception 'Hold cannot be bound'; end if;
 update store_internal.staging_test_holds set session_id=p_session where order_id=p_order;
 update store_internal.staging_orders set stripe_test_session_id=p_session where id=p_order and status='pending';
 if not found then raise exception 'Pending order required'; end if;
end $$;
-- Only signed webhook plus provider retrieval may call this RPC; no public client writes.
create function public.staging_test_apply_event(p_event text,p_order uuid,p_session text,p_outcome text,p_total integer)
returns text language plpgsql security definer set search_path='' as $$
declare h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype; prior store_internal.staging_test_events%rowtype;
begin
 if p_event is null or p_event !~ '^evt_[A-Za-z0-9_]+$' or p_session is null or p_session !~ '^cs_test_[A-Za-z0-9_]+$'
 or p_outcome is null or p_outcome not in ('paid','expired') or p_total is null then raise exception 'Invalid test event'; end if;
 -- Consistent lock ordering: stock, hold, order.
 perform 1 from store_internal.staging_test_stock where sku='jp-100' for update;
 select * into strict h from store_internal.staging_test_holds where order_id=p_order for update;
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 if h.session_id is distinct from p_session or o.stripe_test_session_id is distinct from p_session
 or p_total<>o.subtotal_cents+o.shipping_cents+o.tax_cents then raise exception 'Session or amount mismatch'; end if;
 select * into prior from store_internal.staging_test_events where event_id=p_event;
 if found then
  if prior.order_id<>p_order or prior.session_id<>p_session or prior.outcome<>p_outcome or prior.total_cents<>p_total then raise exception 'Conflicting event'; end if;
  return 'duplicate';
 end if;
 if (h.state='deducted' and o.status='paid' and p_outcome='paid') or (h.state='released' and o.status='expired' and p_outcome='expired') then
  insert into store_internal.staging_test_events(event_id,order_id,session_id,outcome,total_cents) values(p_event,p_order,p_session,p_outcome,p_total);
  return 'already settled';
 end if;
 if h.state<>'reserved' or o.status<>'pending' then raise exception 'Conflicting terminal state'; end if;
 if p_outcome='paid' then
  update store_internal.staging_test_stock set on_hand_pieces=on_hand_pieces-h.pieces where sku=h.sku and on_hand_pieces>=h.pieces;
  if not found then raise exception 'Isolated stock underflow'; end if;
  update store_internal.staging_test_holds set state='deducted' where order_id=p_order;
  update store_internal.staging_orders set status='paid',paid_at=now() where id=p_order;
 else
  -- Only provider-confirmed expiry, not a local clock, may release a bound reservation.
  update store_internal.staging_test_holds set state='released' where order_id=p_order;
  update store_internal.staging_orders set status='expired' where id=p_order;
 end if;
 insert into store_internal.staging_test_events(event_id,order_id,session_id,outcome,total_cents) values(p_event,p_order,p_session,p_outcome,p_total);
 return p_outcome;
end $$;
revoke all on function public.staging_test_reserve(uuid,uuid,integer,text,boolean,text),public.staging_test_bind(uuid,text),public.staging_test_apply_event(text,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.staging_test_reserve(uuid,uuid,integer,text,boolean,text),public.staging_test_bind(uuid,text),public.staging_test_apply_event(text,uuid,text,text,integer) to service_role;
commit;
