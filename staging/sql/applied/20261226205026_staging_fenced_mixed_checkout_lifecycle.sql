BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';
LOCK TABLE store_internal.staging_orders, store_internal.staging_test_holds IN SHARE ROW EXCLUSIVE MODE;
DO $gate$ BEGIN
 IF EXISTS (SELECT 1 FROM store_internal.staging_orders WHERE status='pending') OR EXISTS (SELECT 1 FROM store_internal.staging_test_holds WHERE state='reserved') THEN RAISE EXCEPTION 'Staging checkout is not drained'; END IF;
END $gate$;
-- REVIEW ONLY: staging checkout attempts. Do not apply to production.
-- Recovery requires every worker for these attempt IDs to reserve through the
-- fenced RPC, and staging_test_reserve to atomically create the order and hold.
-- Drain older workers before enabling recovery; snapshots precede Stripe calls.

do $$ begin
 if to_regclass('store_internal.staging_orders') is null
    or to_regclass('store_internal.staging_test_holds') is null
    or to_regclass('public.staging_customer_access') is null then
  raise exception 'Staging checkout schema required';
 end if;
end $$;

create table store_internal.staging_checkout_attempts (
 id uuid primary key,
 actor_id uuid not null references auth.users(id),
 mode text not null check (mode in ('guest','account')),
 policy_version text not null,
 policy_language text not null check (policy_language in ('en','es-MX')),
 state text not null default 'creating' check (state in ('creating','retryable','ready','terminal')),
 preflight_token uuid not null default gen_random_uuid(),
 claim_started_at timestamptz not null default clock_timestamp(),
 shipping_rate_id text,
 shipping_cents integer,
 checkout_params text,
 stripe_session_id text unique,
 created_at timestamptz not null default now(),
 check (shipping_rate_id is null or shipping_rate_id ~ '^[a-f0-9]{32}$'),
 check (shipping_cents is null or shipping_cents between 1 and 50000),
 check (checkout_params is null or length(checkout_params) between 1 and 16000),
 check (stripe_session_id is null or stripe_session_id ~ '^cs_test_[A-Za-z0-9_]+$')
);
create unique index staging_checkout_one_active_per_tester
 on store_internal.staging_checkout_attempts(actor_id) where state <> 'terminal';
alter table store_internal.staging_checkout_attempts enable row level security;
revoke all on store_internal.staging_checkout_attempts from public,anon,authenticated;

create function public.staging_checkout_attempt_begin(p_id uuid,p_actor uuid,p_mode text,p_policy text,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a store_internal.staging_checkout_attempts%rowtype; fresh boolean:=false;
        order_status text; hold_state text; bound_session text; hold_session text;
begin
 if p_id is null or p_actor is null or p_mode is null or p_mode not in ('guest','account') or p_policy is null
    or p_language is null or p_language not in ('en','es-MX')
    or not exists(select 1 from public.staging_customer_access c join auth.users u on u.id=c.user_id
                  where c.user_id=p_actor and u.email_confirmed_at is not null) then
  raise exception 'Invalid staging attempt';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 select * into a from store_internal.staging_checkout_attempts
  where actor_id=p_actor and state<>'terminal' for update;
 if found and a.mode<>p_mode then raise exception 'Another mode requires reconciliation'; end if;
 if not found then
  select * into a from store_internal.staging_checkout_attempts where id=p_id for update;
  if found then
   if a.actor_id<>p_actor or a.mode<>p_mode then raise exception 'Attempt mismatch'; end if;
  else
   if not exists(select 1 from store_internal.staging_policy_versions where version=p_policy and active) then
    raise exception 'Current policy required';
   end if;
   insert into store_internal.staging_checkout_attempts(id,actor_id,mode,policy_version,policy_language)
    values(p_id,p_actor,p_mode,p_policy,p_language) returning * into a;
   fresh:=true;
  end if;
 end if;
 if a.state<>'terminal' and (a.policy_language<>p_language or a.policy_version<>p_policy
    or not exists(select 1 from store_internal.staging_policy_versions where version=p_policy and active)) then
  raise exception 'Attempt policy mismatch';
 end if;
 -- Reservation takes the same row lock and requires this token before any Stripe call.
 if (a.state='retryable' or (not fresh and a.state='creating'
    and a.claim_started_at < clock_timestamp()-interval '2 minutes'))
    and a.checkout_params is null and a.stripe_session_id is null
    and not exists(select 1 from store_internal.staging_orders o where o.id=a.id)
    and not exists(select 1 from store_internal.staging_test_holds h where h.order_id=a.id) then
  update store_internal.staging_checkout_attempts
   set state='creating',preflight_token=gen_random_uuid(),claim_started_at=clock_timestamp()
   where id=a.id returning * into a;
  fresh:=true;
 end if;
 select o.status,h.state,o.stripe_test_session_id,h.session_id into order_status,hold_state,bound_session,hold_session
  from store_internal.staging_orders o
  left join store_internal.staging_test_holds h on h.order_id=o.id where o.id=a.id;
 return jsonb_build_object('id',a.id,'created',fresh,'state',a.state,
  'preflight_token',case when fresh then a.preflight_token else null end,
  'session_id',a.stripe_session_id,'checkout_params',a.checkout_params,
  'order_status',order_status,'hold_state',hold_state,'bound_session',bound_session,'hold_session',hold_session);
end $$;

create function public.staging_checkout_attempt_reserve(
 p_order uuid,p_token uuid,p_user uuid,p_shipping integer,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a store_internal.staging_checkout_attempts%rowtype;
begin
 select * into a from store_internal.staging_checkout_attempts where id=p_order for update;
 if not found or a.state<>'creating' or a.preflight_token is distinct from p_token
    or a.checkout_params is not null or a.stripe_session_id is not null
    or a.policy_version is distinct from p_policy or a.policy_language is distinct from p_language
    or (a.mode='guest' and p_user is not null) or (a.mode='account' and p_user is distinct from a.actor_id)
    or exists(select 1 from store_internal.staging_orders o where o.id=p_order)
    or exists(select 1 from store_internal.staging_test_holds h where h.order_id=p_order) then
  raise exception 'Checkout claim requires reconciliation';
 end if;
 return public.staging_test_reserve(p_order,p_user,p_shipping,p_policy,p_ack,p_language);
end $$;

create function public.staging_checkout_attempt_preflight_retry(p_id uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform 1 from store_internal.staging_checkout_attempts where id=p_id for update;
 if not found then return false; end if;
 update store_internal.staging_checkout_attempts a set state='retryable'
  where a.id=p_id and a.state='creating' and a.preflight_token=p_token
    and a.checkout_params is null and a.stripe_session_id is null
    and not exists(select 1 from store_internal.staging_orders o where o.id=a.id)
    and not exists(select 1 from store_internal.staging_test_holds h where h.order_id=a.id);
 return found;
end $$;

create function public.staging_checkout_attempt_snapshot(p_id uuid,p_token uuid,p_rate text,p_cents integer,p_params text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update store_internal.staging_checkout_attempts set shipping_rate_id=p_rate,shipping_cents=p_cents,checkout_params=p_params
  where id=p_id and state='creating' and preflight_token=p_token and checkout_params is null;
 return found;
end $$;

create function public.staging_checkout_attempt_bind(p_id uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
declare h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype;
begin
 perform 1 from store_internal.staging_checkout_attempts
  where id=p_id and state='creating' and checkout_params is not null for update;
 if not found then raise exception 'Attempt cannot be bound'; end if;
 select * into strict h from store_internal.staging_test_holds where order_id=p_id for update;
 select * into strict o from store_internal.staging_orders where id=p_id for update;
 if h.state<>'reserved' or o.status<>'pending'
    or (h.session_id is not null and h.session_id<>p_session)
    or (o.stripe_test_session_id is not null and o.stripe_test_session_id<>p_session) then
  raise exception 'Existing checkout requires reconciliation';
 end if;
 perform public.staging_test_bind(p_id,p_session);
 update store_internal.staging_checkout_attempts set state='ready',stripe_session_id=p_session where id=p_id;
 return true;
end $$;

create function public.staging_checkout_attempt_lookup(p_id uuid)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('id',a.id,'state',a.state,'checkout_params',a.checkout_params,
  'order_status',o.status,'hold_state',h.state,'bound_session',o.stripe_test_session_id,
  'hold_session',h.session_id)
 from store_internal.staging_checkout_attempts a
 left join store_internal.staging_orders o on o.id=a.id
 left join store_internal.staging_test_holds h on h.order_id=a.id
 where a.id=p_id
$$;

create function public.staging_checkout_attempt_terminal(p_id uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update store_internal.staging_checkout_attempts a set state='terminal'
  where a.id=p_id and a.state='ready' and a.stripe_session_id=p_session
    and exists(select 1 from store_internal.staging_orders o
      join store_internal.staging_test_holds h on h.order_id=o.id
      where o.id=a.id and o.stripe_test_session_id=p_session and h.session_id=p_session
        and ((o.status in ('paid','refunded') and h.state='deducted')
          or (o.status='expired' and h.state='released')));
 return found;
end $$;

revoke all on function public.staging_checkout_attempt_begin(uuid,uuid,text,text,text),
 public.staging_checkout_attempt_reserve(uuid,uuid,uuid,integer,text,boolean,text),
 public.staging_checkout_attempt_preflight_retry(uuid,uuid),
 public.staging_checkout_attempt_snapshot(uuid,uuid,text,integer,text),
 public.staging_checkout_attempt_bind(uuid,text),
 public.staging_checkout_attempt_lookup(uuid),
 public.staging_checkout_attempt_terminal(uuid,text) from public,anon,authenticated;
grant execute on function public.staging_checkout_attempt_begin(uuid,uuid,text,text,text),
 public.staging_checkout_attempt_reserve(uuid,uuid,uuid,integer,text,boolean,text),
 public.staging_checkout_attempt_preflight_retry(uuid,uuid),
 public.staging_checkout_attempt_snapshot(uuid,uuid,text,integer,text),
 public.staging_checkout_attempt_bind(uuid,text),
 public.staging_checkout_attempt_lookup(uuid),
 public.staging_checkout_attempt_terminal(uuid,text) to service_role;

-- REVIEW ONLY: bclnypsfhfmsgyoapjxt staging; never apply to production.
-- Integrates mixed carts with the existing staging hold/order/event/outbox contract.
-- Requires staging-checkout-attempts.REVIEW.sql, a drained checkout and reviewed backup.
-- Keep the legacy fixed-cart path until all previous test sessions are reconciled.

alter table public.products add column stock_quantity integer not null default 0 check(stock_quantity>=0);
alter table store_internal.staging_test_holds drop constraint staging_test_holds_pieces_check;
alter table store_internal.staging_test_holds add constraint staging_test_holds_pieces_check check(pieces between 0 and 1000000);
alter table store_internal.staging_test_holds add column checkout_kind text not null default 'fixed' check(checkout_kind in ('fixed','mixed'));
alter table store_internal.staging_test_holds add constraint staging_fixed_hold_is_100 check(checkout_kind<>'fixed' or pieces=100);
create table store_internal.staging_mixed_quotes(
 id uuid primary key,
 actor_id uuid not null references auth.users(id),
 cart_fingerprint text not null check(length(cart_fingerprint) between 1 and 16000),
 address jsonb not null, items jsonb not null, parcel jsonb not null, rates jsonb not null,
 expires_at timestamptz not null, used_order_id uuid unique references store_internal.staging_orders(id)
);
create table store_internal.staging_individual_holds(
 order_id uuid not null references store_internal.staging_test_holds(order_id),
 sku text not null, quantity integer not null check(quantity>0), primary key(order_id,sku)
);
alter table store_internal.staging_mixed_quotes enable row level security;
alter table store_internal.staging_individual_holds enable row level security;
revoke all on store_internal.staging_mixed_quotes,store_internal.staging_individual_holds from public,anon,authenticated;
-- The shared pieces remain in the existing staging_test_stock row, not a parallel counter.
-- Individual holds count as reserved only while their parent hold is reserved.

create function store_internal.staging_pack_size(sku text,name text,category text,description text)
returns integer language sql immutable set search_path='' as $$
 select case
  when not (concat_ws(' ',sku,name,category,description) ~* 'joint.?protect' or sku ~* '^jp[-_ ]') then 0
  when sku ~* '^jp-500$' then 500
  when sku ~* '^jp[-_ ]*1000$' or name ~* 'minimum purchase of 1000' then 1000
  else coalesce((regexp_match(name || ' ' || sku,'\m(50|100|150|200|300)[ -]*pack\M','i'))[1],
     (regexp_match(sku,'^jp[-_ ]?(50|100|150|200|300)$','i'))[1],'-1')::integer
 end
$$;
revoke all on function store_internal.staging_pack_size(text,text,text,text) from public,anon,authenticated;

create function public.staging_mixed_save_quote(p_id uuid,p_actor uuid,p_fingerprint text,p_address jsonb,p_items jsonb,p_parcels jsonb,p_rates jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_id is null or not exists(select 1 from auth.users u join public.staging_customer_access c on c.user_id=u.id where u.id=p_actor and u.email_confirmed_at is not null) or jsonb_typeof(p_address) is distinct from 'object'
 or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50
 or jsonb_typeof(p_rates) is distinct from 'array' or jsonb_array_length(p_rates) not between 1 and 50
 or jsonb_typeof(p_parcels) is distinct from 'array' or jsonb_array_length(p_parcels) not between 1 and 8
 then raise exception 'Invalid mixed staging quote'; end if;
 insert into store_internal.staging_mixed_quotes(id,actor_id,cart_fingerprint,address,items,parcel,rates,expires_at)
 values(p_id,p_actor,p_fingerprint,p_address,p_items,p_parcels,p_rates,now()+interval '15 minutes');
end $$;

create function public.staging_mixed_reserve(p_id uuid,p_token uuid,p_user uuid,p_quote uuid,p_fingerprint text,p_rate text,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a store_internal.staging_checkout_attempts%rowtype; q store_internal.staging_mixed_quotes%rowtype;
 rate jsonb; item jsonb; p public.products%rowtype; email text; pack integer; cents integer; qty integer;
 pieces bigint:=0; subtotal bigint:=0; stock integer; reserved bigint; individual_reserved bigint;
 snapshot jsonb:='[]'::jsonb; seen text[]:='{}';
begin
 -- Same attempt token row lock as the fixed reservation path.
 select * into a from store_internal.staging_checkout_attempts where id=p_id for update;
 if not found or a.state<>'creating' or a.preflight_token is distinct from p_token
 or a.checkout_params is not null or a.stripe_session_id is not null
 or a.policy_version is distinct from p_policy or a.policy_language is distinct from p_language
 or (a.mode='guest' and p_user is not null) or (a.mode='account' and p_user is distinct from a.actor_id)
 or exists(select 1 from store_internal.staging_orders where id=p_id)
 or exists(select 1 from store_internal.staging_test_holds where order_id=p_id)
 then raise exception 'Checkout claim requires reconciliation'; end if;
 select * into strict q from store_internal.staging_mixed_quotes where id=p_quote for update;
 if q.actor_id is distinct from a.actor_id or q.used_order_id is not null or q.expires_at<=now() or q.cart_fingerprint is distinct from p_fingerprint then raise exception 'Quote unavailable'; end if;
 select x into strict rate from jsonb_array_elements(q.rates) x where x->>'rate_id'=p_rate;
 if coalesce((rate->>'cents')::integer,0) not between 1 and 50000
 or coalesce(rate->>'carrier','') not in ('UPS','USPS') then raise exception 'Invalid shipping rate'; end if;
 if p_user is null then email:='cope-test-guest@example.com';
 else select u.email into email from auth.users u join public.staging_customer_access c on c.user_id=u.id
 where u.id=p_user and u.email_confirmed_at is not null;
 if email is null then raise exception 'Verified staging account required'; end if; end if;
 -- Reservation and settlement both serialize through the existing shared stock row.
 select on_hand_pieces into strict stock from store_internal.staging_test_stock where sku='jp-100' for update;
 select coalesce(sum(h.pieces),0) into reserved from store_internal.staging_test_holds h where h.state='reserved';
 for item in select x from jsonb_array_elements(q.items) x order by x->>'sku' loop
   if item->>'sku' is null or item->>'sku'=any(seen) then raise exception 'Invalid or duplicate SKU'; end if;
   seen:=array_append(seen,item->>'sku');
   if jsonb_typeof(item->'quantity') is distinct from 'number' or (item->>'quantity') !~ '^[1-9][0-9]{0,5}$' then raise exception 'Invalid quantity'; end if;
   qty:=(item->>'quantity')::integer;
   if qty>100000 then raise exception 'Invalid quantity'; end if;
   select * into strict p from public.products where sku=item->>'sku' and active and not out_of_stock for update;
   pack:=store_internal.staging_pack_size(p.sku,p.name,p.category,p.description);
   cents:=round(p.price*100)::integer;
   if pack<0 or cents<1 or (item->>'pieces_per_pack')::integer is distinct from pack
   or (item->>'unit_cents')::integer is distinct from cents then raise exception 'Catalog changed; request a fresh quote'; end if;
   if pack=0 then
    select coalesce(sum(i.quantity),0) into individual_reserved from store_internal.staging_individual_holds i
    join store_internal.staging_test_holds h on h.order_id=i.order_id where i.sku=p.sku and h.state='reserved';
    if qty>p.stock_quantity-individual_reserved then raise exception 'Insufficient individual stock'; end if;
   end if;
   pieces:=pieces+pack::bigint*qty; subtotal:=subtotal+cents::bigint*qty;
   snapshot:=snapshot||jsonb_build_array(jsonb_build_object('sku',p.sku,'name',p.name,'quantity',qty,'pieces_per_pack',pack,'unit_cents',cents,'unit_price_cents',cents));
 end loop;
 if pieces>1000000 or pieces>stock-reserved or subtotal not between 50 and 99999999 then raise exception 'Invalid total or insufficient shared stock'; end if;
 perform store_internal.stage_create_order(p_id,p_user,email,snapshot,subtotal::integer,(rate->>'cents')::integer,p_policy,p_ack,p_language);
 insert into store_internal.staging_test_holds(order_id,sku,pieces,checkout_kind) values(p_id,'jp-100',pieces::integer,'mixed');
 insert into store_internal.staging_individual_holds(order_id,sku,quantity)
 select p_id,x->>'sku',(x->>'quantity')::integer from jsonb_array_elements(snapshot) x where (x->>'pieces_per_pack')::integer=0;
 update store_internal.staging_mixed_quotes set used_order_id=p_id where id=p_quote;
 return jsonb_build_object('order_id',p_id,'items',snapshot,'subtotal_cents',subtotal,'shipping_cents',(rate->>'cents')::integer,
  'shipping_service',(rate->>'carrier')||' '||(rate->>'service'),'address',q.address,'cart_fingerprint',q.cart_fingerprint);
end $$;

-- Preserve concurrent owner edits: an outstanding individual reservation prevents
-- deletion/renaming or reducing a product's stock below outstanding holds.
create function store_internal.staging_guard_reserved_stock()
returns trigger language plpgsql security definer set search_path='' as $$
declare held bigint;
begin
 select coalesce(sum(i.quantity),0) into held from store_internal.staging_individual_holds i
 join store_internal.staging_test_holds h on h.order_id=i.order_id where i.sku=old.sku and h.state='reserved';
 if tg_op='DELETE' then
  if held>0 then raise exception 'Reserved product cannot be removed'; end if;
  return old;
 end if;
 if held>0 and (new.sku is distinct from old.sku or new.stock_quantity<held) then raise exception 'Reserved product stock cannot be changed below holds'; end if;
 return new;
end $$;
revoke all on function store_internal.staging_guard_reserved_stock() from public,anon,authenticated;
create trigger staging_guard_reserved_stock before update or delete on public.products
 for each row execute function store_internal.staging_guard_reserved_stock();

create function public.staging_mixed_apply_event(p_event text,p_order uuid,p_session text,p_outcome text,p_subtotal integer,p_shipping integer,p_tax integer)
returns text language plpgsql security definer set search_path='' as $$
declare h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype; prior store_internal.staging_test_events%rowtype;
 individual record; total bigint;
begin
 if p_event is null or p_event !~ '^evt_[A-Za-z0-9_]+$' or p_session is null or p_session !~ '^cs_test_[A-Za-z0-9_]+$'
 or p_outcome is null or p_outcome not in ('paid','expired') or p_subtotal is null or p_shipping is null or p_tax is null or p_tax<0 then raise exception 'Invalid mixed event'; end if;
 total:=p_subtotal::bigint+p_shipping+p_tax; if total not between 1 and 2147483647 then raise exception 'Invalid total'; end if;
 perform 1 from store_internal.staging_test_stock where sku='jp-100' for update;
 select * into strict h from store_internal.staging_test_holds where order_id=p_order for update;
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 if h.checkout_kind<>'mixed' or h.session_id is distinct from p_session or o.stripe_test_session_id is distinct from p_session
 or o.subtotal_cents<>p_subtotal or o.shipping_cents<>p_shipping then raise exception 'Session or amount mismatch'; end if;
 select * into prior from store_internal.staging_test_events where event_id=p_event;
 if found then
  if prior.order_id<>p_order or prior.session_id<>p_session or prior.outcome<>p_outcome or prior.total_cents<>total or o.tax_cents<>p_tax
  then raise exception 'Conflicting event'; end if;
  return 'duplicate';
 end if;
 if ((h.state='deducted' and o.status='paid' and p_outcome='paid') or (h.state='released' and o.status='expired' and p_outcome='expired')) and o.tax_cents=p_tax then
  insert into store_internal.staging_test_events(event_id,order_id,session_id,outcome,total_cents) values(p_event,p_order,p_session,p_outcome,total);
  return 'already settled';
 end if;
 if h.state<>'reserved' or o.status<>'pending' then raise exception 'Conflicting terminal state'; end if;
 if p_outcome='paid' then
  update store_internal.staging_test_stock set on_hand_pieces=on_hand_pieces-h.pieces where sku=h.sku and on_hand_pieces>=h.pieces;
  if not found then raise exception 'Shared stock underflow'; end if;
  -- Mark parent hold before decrement; reserved-stock trigger counts other holds.
  update store_internal.staging_test_holds set state='deducted' where order_id=p_order;
  for individual in select sku,quantity from store_internal.staging_individual_holds where order_id=p_order order by sku loop
   update public.products set stock_quantity=stock_quantity-individual.quantity where sku=individual.sku and stock_quantity>=individual.quantity;
   if not found then raise exception 'Individual stock underflow'; end if;
  end loop;
  update store_internal.staging_orders set status='paid',paid_at=now(),tax_cents=p_tax where id=p_order;
 else
  update store_internal.staging_test_holds set state='released' where order_id=p_order;
  update store_internal.staging_orders set status='expired',tax_cents=p_tax where id=p_order;
 end if;
 insert into store_internal.staging_test_events(event_id,order_id,session_id,outcome,total_cents) values(p_event,p_order,p_session,p_outcome,total);
 return p_outcome;
end $$;
revoke all on function public.staging_mixed_save_quote(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb),public.staging_mixed_reserve(uuid,uuid,uuid,uuid,text,text,text,boolean,text),public.staging_mixed_apply_event(text,uuid,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.staging_mixed_save_quote(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb),public.staging_mixed_reserve(uuid,uuid,uuid,uuid,text,text,text,boolean,text),public.staging_mixed_apply_event(text,uuid,text,text,integer,integer,integer) to service_role;
-- The existing fixed-cart workers must never settle or reuse a mixed order.
CREATE OR REPLACE FUNCTION public.staging_test_reserve(p_order uuid, p_user uuid, p_shipping integer, p_policy text, p_ack boolean, p_language text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare stock integer; reserved integer; unit_price integer; label text; email text; h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype;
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
 -- Idempotent retry only for the exact still-pending unbound reservation.
 select * into h from store_internal.staging_test_holds where order_id=p_order for update;
 if found then
  select * into strict o from store_internal.staging_orders where id=p_order for update;
  if h.checkout_kind<>'fixed' or h.state<>'reserved' or h.session_id is not null or o.stripe_test_session_id is not null or o.status<>'pending'
     or o.user_id is distinct from p_user or o.customer_email is distinct from email
     or o.subtotal_cents<>unit_price or o.shipping_cents<>p_shipping or o.tax_cents<>0
     or p_ack is distinct from true or not exists(select 1 from store_internal.staging_policy_acceptances a
       join store_internal.staging_policy_versions v on v.version=a.policy_version
       where a.order_id=p_order and a.policy_version=p_policy and a.policy_language=p_language and v.active)
  then raise exception 'Existing reservation requires manual reconciliation'; end if;
  return jsonb_build_object('order_id',p_order,'subtotal_cents',unit_price,'shipping_cents',p_shipping,'total_cents',unit_price+p_shipping,'available_pieces',stock-reserved);
 end if;
 if stock-reserved<100 then raise exception 'Insufficient isolated staging stock'; end if;
 perform store_internal.stage_create_order(p_order,p_user,email,
 jsonb_build_array(jsonb_build_object('sku','jp-100','name',label,'quantity',1,'unit_price_cents',unit_price,'pieces_per_pack',100)),
 unit_price,p_shipping,p_policy,p_ack,p_language);
 insert into store_internal.staging_test_holds(order_id,sku,pieces) values(p_order,'jp-100',100);
 return jsonb_build_object('order_id',p_order,'subtotal_cents',unit_price,'shipping_cents',p_shipping,'total_cents',unit_price+p_shipping,'available_pieces',stock-reserved-100);
end $function$
;
CREATE OR REPLACE FUNCTION public.staging_test_apply_event(p_event text, p_order uuid, p_session text, p_outcome text, p_total integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype; prior store_internal.staging_test_events%rowtype;
begin
 if p_event is null or p_event !~ '^evt_[A-Za-z0-9_]+$' or p_session is null or p_session !~ '^cs_test_[A-Za-z0-9_]+$'
 or p_outcome is null or p_outcome not in ('paid','expired') or p_total is null then raise exception 'Invalid test event'; end if;
 -- Consistent lock ordering: stock, hold, order.
 perform 1 from store_internal.staging_test_stock where sku='jp-100' for update;
 select * into strict h from store_internal.staging_test_holds where order_id=p_order for update;
 select * into strict o from store_internal.staging_orders where id=p_order for update;
 if h.checkout_kind<>'fixed' or h.session_id is distinct from p_session or o.stripe_test_session_id is distinct from p_session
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
end $function$
;
-- Existing fixed snapshot takes the 32-character Shippo ID. Mixed quotes use
-- a server-generated UUID; preserve the fixed path and validate the mixed bind.
alter table store_internal.staging_checkout_attempts drop constraint staging_checkout_attempts_shipping_rate_id_check;
alter table store_internal.staging_checkout_attempts add constraint staging_checkout_attempts_shipping_rate_id_check
check(shipping_rate_id is null or shipping_rate_id ~ '^[a-f0-9]{32}$' or shipping_rate_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$');
create function public.staging_mixed_snapshot(p_id uuid,p_token uuid,p_rate text,p_cents integer,p_params text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform 1 from store_internal.staging_checkout_attempts where id=p_id and state='creating' and preflight_token=p_token for update;
 if not found then return false; end if;
 if not exists(select 1 from store_internal.staging_test_holds h join store_internal.staging_orders o on o.id=h.order_id
 join store_internal.staging_mixed_quotes q on q.used_order_id=o.id
 cross join lateral jsonb_array_elements(q.rates) r
 where h.order_id=p_id and h.checkout_kind='mixed' and h.state='reserved' and h.session_id is null
 and o.status='pending' and o.stripe_test_session_id is null and o.shipping_cents=p_cents and r->>'rate_id'=p_rate and (r->>'cents')::integer=p_cents)
 then return false; end if;
 return public.staging_checkout_attempt_snapshot(p_id,p_token,p_rate,p_cents,p_params);
end $$;
revoke all on function public.staging_mixed_snapshot(uuid,uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.staging_mixed_snapshot(uuid,uuid,text,integer,text) to service_role;
-- Service-only context joins the exact bound quote, immutable order and
-- session form for provider reconciliation. Never expose it to a client.
create function public.staging_mixed_payment_context(p_id uuid)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('order_id',o.id,'quote_id',q.id,'cart_fingerprint',q.cart_fingerprint,
 'address',q.address,'items',o.items,'subtotal_cents',o.subtotal_cents,'shipping_cents',o.shipping_cents,
 'checkout_params',a.checkout_params,'state',a.state,'order_status',o.status,'hold_state',h.state,
 'bound_session',o.stripe_test_session_id,'hold_session',h.session_id,'session_id',a.stripe_session_id,
 'rate',r)
 from store_internal.staging_orders o join store_internal.staging_test_holds h on h.order_id=o.id
 join store_internal.staging_mixed_quotes q on q.used_order_id=o.id
 join store_internal.staging_checkout_attempts a on a.id=o.id
 cross join lateral jsonb_array_elements(q.rates) r
 where o.id=p_id and h.checkout_kind='mixed' and r->>'rate_id'=a.shipping_rate_id
 and (r->>'cents')::integer=o.shipping_cents and a.shipping_cents=o.shipping_cents
$$;
revoke all on function public.staging_mixed_payment_context(uuid) from public,anon,authenticated;
grant execute on function public.staging_mixed_payment_context(uuid) to service_role;
-- Keep legacy subroutines callable by their postgres-owned fenced wrappers only.
-- Old service workers cannot make an unfenced reservation or bind after cutover.
revoke execute on function public.staging_test_reserve(uuid,uuid,integer,text,boolean,text),public.staging_test_bind(uuid,text) from service_role;

COMMIT;