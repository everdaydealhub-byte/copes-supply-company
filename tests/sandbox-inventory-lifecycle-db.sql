\set ON_ERROR_STOP on

do $$
begin
  if current_database() <> 'sandbox_inventory_test'
    or (inet_server_addr() is not null
      and not (inet_server_addr() <<= inet '127.0.0.0/8')
      and not (inet_server_addr() <<= inet '::1/128')) then
    raise exception 'This fixture only runs on loopback database sandbox_inventory_test';
  end if;
end
$$;

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then
    execute 'create role anon nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then
    execute 'create role authenticated nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then
    execute 'create role service_role nologin';
  end if;
end
$$;

create table public.sandbox_orders (
  id uuid primary key,
  status text not null default 'pending',
  items jsonb not null,
  inventory_state text not null default 'unreserved',
  protector_count integer not null default 0,
  stripe_session_id text,
  subtotal_cents integer not null default 100,
  shipping_cents integer not null default 0,
  shipping_quote jsonb,
  automatic_tax_enabled boolean not null default false,
  paid_at timestamptz,
  tax_cents integer,
  customer_email text,
  shipping_details jsonb,
  fulfillment_state text
);

create table public.sandbox_inventory (
  sku text primary key,
  stock_quantity integer not null
);

\ir ../supabase/migrations/20261223050100_sandbox_inventory_lifecycle.sql

insert into public.sandbox_inventory(sku,stock_quantity) values
  ('joint-protectors',150),
  ('sealant',5),
  ('a-stock',5),
  ('z-stock',0);

insert into public.sandbox_orders(id,items,protector_count,stripe_session_id) values
  ('10000000-0000-4000-8000-000000000001',
   '[{"sku":"joint-product","quantity":2,"pieces_per_pack":50},{"sku":"sealant","quantity":2,"pieces_per_pack":0}]',
   100,'cs_test_paid_1'),
  ('10000000-0000-4000-8000-000000000002',
   '[{"sku":"joint-product","quantity":1,"pieces_per_pack":50}]',
   50,'cs_test_expired_1'),
  ('10000000-0000-4000-8000-000000000003',
   '[{"sku":"a-stock","quantity":1,"pieces_per_pack":0},{"sku":"z-stock","quantity":1,"pieces_per_pack":0}]',
   0,'cs_test_insufficient_1');

do $$
declare
  id uuid;
  raised boolean;
begin
  if has_function_privilege('anon','public.reserve_sandbox_inventory(uuid)','execute')
    or has_function_privilege('authenticated','public.reserve_sandbox_inventory(uuid)','execute')
    or not has_function_privilege('service_role','public.reserve_sandbox_inventory(uuid)','execute') then
    raise exception 'Reservation RPC execution grants are incorrect';
  end if;
  if has_function_privilege('anon','public.finish_sandbox_order(uuid,text,timestamp with time zone,integer,text,jsonb)','execute')
    or has_function_privilege('authenticated','public.finish_sandbox_order(uuid,text,timestamp with time zone,integer,text,jsonb)','execute')
    or not has_function_privilege('service_role','public.finish_sandbox_order(uuid,text,timestamp with time zone,integer,text,jsonb)','execute')
    or has_function_privilege('anon','public.release_sandbox_inventory(uuid,text,text)','execute')
    or has_function_privilege('authenticated','public.release_sandbox_inventory(uuid,text,text)','execute')
    or not has_function_privilege('service_role','public.release_sandbox_inventory(uuid,text,text)','execute') then
    raise exception 'Finalization or release RPC execution grants are incorrect';
  end if;

  if public.reserve_sandbox_inventory('10000000-0000-4000-8000-000000000001') is not true then
    raise exception 'First reservation did not succeed';
  end if;
  if public.reserve_sandbox_inventory('10000000-0000-4000-8000-000000000001') is not false then
    raise exception 'Duplicate reservation was not idempotent';
  end if;
  if (select stock_quantity from public.sandbox_inventory where sku='joint-protectors')<>50
    or (select stock_quantity from public.sandbox_inventory where sku='sealant')<>3 then
    raise exception 'Reservation deducted an incorrect quantity';
  end if;

  if public.finish_sandbox_order(
    '10000000-0000-4000-8000-000000000001',
    'cs_test_paid_1',now(),12,null,null
  ) is not true then
    raise exception 'Payment finalization did not succeed';
  end if;
  if public.finish_sandbox_order(
    '10000000-0000-4000-8000-000000000001',
    'cs_test_paid_1',now(),12,null,null
  ) is not false then
    raise exception 'Duplicate payment finalization was not idempotent';
  end if;
  if (select status from public.sandbox_orders where id='10000000-0000-4000-8000-000000000001')<>'paid'
    or (select inventory_state from public.sandbox_orders where id='10000000-0000-4000-8000-000000000001')<>'deducted'
    or exists (select 1 from public.sandbox_inventory_reservations where order_id='10000000-0000-4000-8000-000000000001')
    or (select stock_quantity from public.sandbox_inventory where sku='joint-protectors')<>50 then
    raise exception 'Finalization state or inventory is inconsistent';
  end if;

  raised:=false;
  begin
    perform public.reserve_sandbox_inventory('10000000-0000-4000-8000-000000000003');
  exception when raise_exception then
    raised:=true;
  end;
  if not raised
    or (select stock_quantity from public.sandbox_inventory where sku='a-stock')<>5
    or (select inventory_state from public.sandbox_orders where id='10000000-0000-4000-8000-000000000003')<>'unreserved'
    or exists (select 1 from public.sandbox_inventory_reservations where order_id='10000000-0000-4000-8000-000000000003') then
    raise exception 'Insufficient stock was not rejected atomically';
  end if;

  if public.reserve_sandbox_inventory('10000000-0000-4000-8000-000000000002') is not true then
    raise exception 'Expiration test reservation did not succeed';
  end if;
  if public.release_sandbox_inventory(
    '10000000-0000-4000-8000-000000000002','cs_test_expired_1','session_expired'
  ) is not true then
    raise exception 'Expiration did not release inventory';
  end if;
  if public.release_sandbox_inventory(
    '10000000-0000-4000-8000-000000000002','cs_test_expired_1','session_expired'
  ) is not false then
    raise exception 'Duplicate expiration release was not idempotent';
  end if;
  if (select stock_quantity from public.sandbox_inventory where sku='joint-protectors')<>100
    or (select status from public.sandbox_orders where id='10000000-0000-4000-8000-000000000002')<>'expired'
    or (select inventory_state from public.sandbox_orders where id='10000000-0000-4000-8000-000000000002')<>'released' then
    raise exception 'Expiration release did not restore synthetic stock exactly once';
  end if;

  raised:=false;
  begin
    perform public.finish_sandbox_order(
      '10000000-0000-4000-8000-000000000002',
      'cs_test_expired_1',now(),0,null,null
    );
  exception when raise_exception then
    raised:=true;
  end;
  if not raised then
    raise exception 'Late payment after release was not rejected for review';
  end if;

  raised:=false;
  begin
    perform public.release_sandbox_inventory(
      '10000000-0000-4000-8000-000000000002','cs_test_expired_1',null
    );
  exception when raise_exception then
    raised:=true;
  end;
  if not raised then
    raise exception 'Null release reason was accepted';
  end if;
end
$$;

select 'PASS: synthetic reservation, insufficient stock rollback, payment idempotency, expiration release, and late-payment rejection' as result;
rollback;
