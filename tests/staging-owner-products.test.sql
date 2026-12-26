-- Disposable PostgreSQL fixture only; never run against a Supabase project.
create role anon;
create role authenticated;
create schema auth;
create schema store_internal;
create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$
 select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(auth.jwt()->>'sub','')::uuid
$$;
grant usage on schema auth to authenticated;
grant execute on function auth.jwt(), auth.uid() to authenticated;
create table public.staging_customer_access(user_id uuid primary key references auth.users(id));
create table public.products(id integer primary key, price integer not null, active boolean not null default true);
create table public.shared_inventory(id integer primary key, value integer not null);
create table public.product_costs(id integer primary key, value integer not null);
create table public.shipping_boxes(id integer primary key, value integer not null);
create table public.storefront_category_pictures(category_key text primary key,image_data text not null);
alter table public.storefront_category_pictures enable row level security;
grant select on public.storefront_category_pictures to anon,authenticated;
grant insert,update,delete on public.storefront_category_pictures to authenticated;
create policy "Published category pictures are public" on public.storefront_category_pictures for select to anon,authenticated using(true);
create policy "Owner MFA inserts category pictures" on public.storefront_category_pictures for insert to authenticated with check(false);
create policy "Owner MFA replaces category pictures" on public.storefront_category_pictures for update to authenticated using(false) with check(false);
create policy "Owner MFA removes category pictures" on public.storefront_category_pictures for delete to authenticated using(false);
-- Model permissive policy introduced accidentally; restrictive rules must still block it.
create policy "Unrelated picture write policy" on public.storefront_category_pictures for all to authenticated using(true) with check(true);
insert into public.storefront_category_pictures values ('fixture','synthetic');
create table store_internal.staging_orders(
 id uuid primary key, user_id uuid, customer_email text, created_at timestamptz, paid_at timestamptz,
 status text, items jsonb, subtotal_cents integer, shipping_cents integer, tax_cents integer,
 refunded_cents integer, tracking_number text, tracking_carrier text, fulfillment_status text,
 tracking_status text, stripe_test_session_id text
);
insert into store_internal.staging_orders(id,customer_email,created_at,status,items,subtotal_cents,shipping_cents,tax_cents,refunded_cents,fulfillment_status)
 values ('20000000-0000-4000-8000-000000000001','fixture@example.invalid',now(),'paid','[]',100,10,0,0,'unfulfilled');
do $$
declare t text;
begin
 foreach t in array array['shared_inventory','product_costs','shipping_boxes'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy "Unrelated permissive policy" on public.%I for all to authenticated using (true) with check (true)',t);
  execute format('insert into public.%I values (1,10)',t);
 end loop;
end $$;
alter table public.products enable row level security;
grant select on public.products to authenticated;
create policy "Sample catalog visible" on public.products for select to authenticated using (active);
-- Model an unrelated permissive policy: the owner restriction must still win.
create policy "Unrelated permissive policy" on public.products for all to authenticated
 using (true) with check (true);
insert into auth.users values
 ('10000000-0000-4000-8000-000000000001',now()),
 ('10000000-0000-4000-8000-000000000002',now());
insert into public.staging_customer_access select id from auth.users;
insert into public.products values (1,100,true);

\ir ../staging/sql/staging-owner-products.REVIEW.sql
\ir ../staging/sql/staging-owner-inventory-shipping.REVIEW.sql
\ir ../staging/sql/staging-owner-orders.REVIEW.sql
\ir ../staging/sql/staging-owner-current-schema.REVIEW.sql

create function public.fixture_assert(condition boolean, message text) returns void language plpgsql as $$
begin
 if condition is distinct from true then raise exception '%',message; end if;
end $$;
create function public.fixture_insert() returns boolean language plpgsql as $$
begin
 insert into public.products values (2,200,true);
 return true;
exception when insufficient_privilege then return false;
end $$;
create function public.fixture_update() returns boolean language plpgsql as $$
declare n integer;
begin
 update public.products set price=101 where id=1;
 get diagnostics n = row_count;
 return n=1;
end $$;
create function public.fixture_delete() returns boolean language plpgsql as $$
declare n integer;
begin
 delete from public.products where id=2;
 get diagnostics n = row_count;
 return n=1;
end $$;
create function public.fixture_manage_table(t text) returns boolean language plpgsql as $$
declare n integer;
begin
 execute format('update public.%I set value=11 where id=1',t);
 get diagnostics n = row_count;
 return n=1;
end $$;
create function public.fixture_read_table(t text) returns integer language plpgsql as $$
declare n integer;
begin
 execute format('select count(*) from public.%I',t) into n;
 return n;
end $$;
create function public.fixture_write_picture() returns boolean language plpgsql as $
declare n integer;
begin
 update public.storefront_category_pictures set image_data='synthetic-updated' where category_key='fixture';
 get diagnostics n = row_count;
 return n=1;
end $;
create function public.fixture_read_orders() returns integer language plpgsql as $$
declare n integer;
begin
 select count(*) into n from public.staging_owner_orders();
 return n;
exception when insufficient_privilege then return -1;
end $$;

set role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2"}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update() and not public.fixture_insert(),'Unprovisioned user received management access');
select public.fixture_assert(public.fixture_read_orders()=-1,'Unprovisioned user received order access');
reset role;
insert into store_internal.staging_owner_access(user_id) values ('10000000-0000-4000-8000-000000000001');
set role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","aal":"aal2"}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update() and not public.fixture_insert(),'Invited tester received management access');
select public.fixture_assert(public.fixture_read_orders()=-1,'Invited tester received order access');
select public.fixture_assert(not public.fixture_write_picture(),'Invited tester changed category picture');
select public.fixture_assert(public.fixture_read_table('shared_inventory')=0 and not public.fixture_manage_table('shared_inventory') and public.fixture_read_table('product_costs')=0 and not public.fixture_manage_table('product_costs') and public.fixture_read_table('shipping_boxes')=0 and not public.fixture_manage_table('shipping_boxes'),'Invited tester accessed private management data');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal1"}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update() and not public.fixture_insert(),'Owner without MFA received management access');
select public.fixture_assert(public.fixture_read_orders()=-1,'Owner without MFA received order access');
select public.fixture_assert(not public.fixture_write_picture(),'Owner AAL1 changed category picture');
select public.fixture_assert(public.fixture_read_table('shared_inventory')=0 and not public.fixture_manage_table('shipping_boxes'),'Owner without MFA accessed management data');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2","is_anonymous":true}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update(),'Anonymous session received management access');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2"}',false);
select public.fixture_assert(public.staging_owner_authorized() and public.fixture_update() and public.fixture_insert(),'Authorized owner could not manage products');
select public.fixture_assert(public.fixture_read_orders()=1,'Authorized owner could not read staging orders');
select public.fixture_assert(public.fixture_write_picture(),'Authorized owner could not update category picture');
select public.fixture_assert(public.fixture_read_table('shared_inventory')=1 and public.fixture_manage_table('shared_inventory') and public.fixture_manage_table('product_costs') and public.fixture_manage_table('shipping_boxes'),'Authorized owner could not manage inventory, costs or shipping boxes');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","aal":"aal2"}',false);
select public.fixture_assert(not public.fixture_delete(),'Invited tester could delete a product');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2"}',false);
select public.fixture_assert(public.fixture_delete(),'Authorized owner could not delete a product');
reset role;
select public.fixture_assert(not has_table_privilege('authenticated','store_internal.staging_owner_access','select'),'Owner mapping is client-readable');
select public.fixture_assert(not has_function_privilege('anon','public.staging_owner_orders()','execute'),'Anonymous order access was granted');
delete from public.staging_customer_access where user_id='10000000-0000-4000-8000-000000000001';
set role authenticated;
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update(),'Owner without an invitation received management access');
select public.fixture_assert(public.fixture_read_orders()=-1,'Owner without an invitation received order access');
reset role;

set role anon;
select public.fixture_assert((select count(*) from public.storefront_category_pictures)=1,'Public category picture access was lost');
reset role;
