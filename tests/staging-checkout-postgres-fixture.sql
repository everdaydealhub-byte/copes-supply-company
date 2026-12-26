-- Synthetic schema for an isolated, disposable PostgreSQL instance only.
do $$
begin
 if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create schema store_internal;
create table auth.users (id uuid primary key, email_confirmed_at timestamptz);
create table public.staging_customer_access (user_id uuid primary key references auth.users(id));
create table store_internal.staging_policy_versions (version text primary key, active boolean not null);
create table store_internal.staging_orders (id uuid primary key, status text not null, stripe_test_session_id text);
create table store_internal.staging_test_holds (order_id uuid primary key, state text not null, session_id text);

-- This is deliberately a stub, not a reproduction of staging inventory logic.
create function public.staging_test_bind(p_order uuid, p_session text)
returns void language plpgsql as $$
begin
 update store_internal.staging_orders set stripe_test_session_id=p_session where id=p_order;
 update store_internal.staging_test_holds set session_id=p_session where order_id=p_order;
end $$;

create function public.staging_test_reserve(
 p_order uuid,p_user uuid,p_shipping integer,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql as $$
begin
 if p_ack is distinct from true then raise exception 'Fixture requires acknowledgment'; end if;
 insert into store_internal.staging_orders values(p_order,'pending',null);
 insert into store_internal.staging_test_holds values(p_order,'reserved',null);
 return jsonb_build_object('order_id',p_order,'subtotal_cents',1299,
  'shipping_cents',p_shipping,'total_cents',1299+p_shipping);
end $$;

insert into auth.users values
 ('00000000-0000-4000-8000-000000000001',now()),
 ('00000000-0000-4000-8000-000000000002',now()),
 ('00000000-0000-4000-8000-000000000003',now()),
 ('00000000-0000-4000-8000-000000000004',null),
 ('00000000-0000-4000-8000-000000000005',now()),
 ('00000000-0000-4000-8000-000000000006',now()),
 ('00000000-0000-4000-8000-000000000007',now());
insert into public.staging_customer_access select id from auth.users;
insert into store_internal.staging_policy_versions values ('fixture-policy',true);
