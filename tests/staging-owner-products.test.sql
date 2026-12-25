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

set role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2"}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update() and not public.fixture_insert(),'Unprovisioned user received management access');
reset role;
insert into store_internal.staging_owner_access(user_id) values ('10000000-0000-4000-8000-000000000001');
set role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","aal":"aal2"}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update() and not public.fixture_insert(),'Invited tester received management access');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal1"}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update() and not public.fixture_insert(),'Owner without MFA received management access');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2","is_anonymous":true}',false);
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update(),'Anonymous session received management access');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2"}',false);
select public.fixture_assert(public.staging_owner_authorized() and public.fixture_update() and public.fixture_insert(),'Authorized owner could not manage products');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","aal":"aal2"}',false);
select public.fixture_assert(not public.fixture_delete(),'Invited tester could delete a product');
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","aal":"aal2"}',false);
select public.fixture_assert(public.fixture_delete(),'Authorized owner could not delete a product');
reset role;
select public.fixture_assert(not has_table_privilege('authenticated','store_internal.staging_owner_access','select'),'Owner mapping is client-readable');
delete from public.staging_customer_access where user_id='10000000-0000-4000-8000-000000000001';
set role authenticated;
select public.fixture_assert(not public.staging_owner_authorized() and not public.fixture_update(),'Owner without an invitation received management access');
reset role;
