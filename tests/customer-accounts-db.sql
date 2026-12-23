begin;
create table public.products(sku text primary key);
create table public.live_orders(id uuid primary key);
insert into public.products values('fixture-sku');
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
('11111111-1111-4111-8111-111111111111','authenticated','authenticated','fixture-a@example.invalid',now(),now(),now()),
('22222222-2222-4222-8222-222222222222','authenticated','authenticated','fixture-b@example.invalid',now(),now(),now()),
('a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4','authenticated','authenticated','fixture-owner@example.invalid',now(),now(),now());
-- Review-only until staging and commercial-host/Auth-email readiness are verified.
-- Explicitly separate customer data from all existing owner tables and permissions.
create table public.storefront_customer_account_gate (
 singleton boolean primary key default true check (singleton),
 enabled boolean not null default false
);
insert into public.storefront_customer_account_gate(singleton) values(true);
alter table public.storefront_customer_account_gate enable row level security;
revoke all on public.storefront_customer_account_gate from public, anon, authenticated;
grant select on public.storefront_customer_account_gate to anon, authenticated;
create policy "Account readiness is public" on public.storefront_customer_account_gate for select to anon, authenticated using(true);

create table public.customer_cart_items (
 user_id uuid not null references auth.users(id) on delete cascade,
 sku text not null references public.products(sku) on update cascade on delete cascade,
 quantity integer not null check (quantity between 1 and 100000),
 primary key(user_id,sku)
);
create table public.customer_favorites (
 user_id uuid not null references auth.users(id) on delete cascade,
 sku text not null references public.products(sku) on update cascade on delete cascade,
 primary key(user_id,sku)
);
create table public.customer_shipping_addresses (
 user_id uuid not null references auth.users(id) on delete cascade,
 slot smallint not null check (slot between 1 and 5),
 name text not null check (char_length(btrim(name)) between 1 and 100),
 line1 text not null check (char_length(btrim(line1)) between 1 and 150),
 line2 text not null default '' check (char_length(line2)<=100),
 city text not null check (char_length(btrim(city)) between 1 and 100),
 state text not null check (state in ('AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC')),
 postal_code text not null check (postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
 country text not null default 'US' check(country='US'),
 primary key(user_id,slot)
);
-- A sanitized customer-only order projection. Trusted checkout/fulfillment writes this later;
-- no grants on existing live_orders are changed and no email-based linking is permitted.
create table public.customer_order_summaries (
 order_id uuid primary key references public.live_orders(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null,
 status text not null check(char_length(status) between 1 and 40),
 items jsonb not null check(jsonb_typeof(items)='array' and octet_length(items::text)<=40000),
 subtotal_cents integer not null check(subtotal_cents>=0),
 total_cents integer check(total_cents>=0),
 shipping_cents integer not null check(shipping_cents>=0),
 tax_cents integer not null check(tax_cents>=0),
 refunded_cents integer not null default 0 check(refunded_cents>=0),
 paid_at timestamptz,
 fulfillment_status text,
 tracking_status text,
 tracking_number text check(char_length(tracking_number)<=120),
 tracking_carrier text check(char_length(tracking_carrier)<=30)
);
create index customer_order_summaries_user_date on public.customer_order_summaries(user_id,created_at desc);
do $$
declare t text; predicate text := 'user_id=(select auth.uid()) and (select auth.uid()) is distinct from ''a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4''::uuid and coalesce(((select auth.jwt())->>''is_anonymous'')::boolean,false)=false and (select enabled from public.storefront_customer_account_gate where singleton) is true';
begin
 foreach t in array array['customer_cart_items','customer_favorites','customer_shipping_addresses','customer_order_summaries'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public, anon, authenticated',t);
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy "Customer reads own records" on public.%I for select to authenticated using (%s)',t,predicate);
   if t <> 'customer_order_summaries' then
     execute format('grant insert, update, delete on public.%I to authenticated',t);
     execute format('create policy "Customer inserts own records" on public.%I for insert to authenticated with check (%s)',t,predicate);
     execute format('create policy "Customer changes own records" on public.%I for update to authenticated using (%s) with check (%s)',t,predicate,predicate);
     execute format('create policy "Customer removes own records" on public.%I for delete to authenticated using (%s)',t,predicate);
   end if;
 end loop;
end $$;
grant select, insert, update, delete on public.customer_order_summaries to service_role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);
do $$begin
begin insert into public.customer_cart_items values(auth.uid(),'fixture-sku',2); raise exception 'gate failed'; exception when insufficient_privilege then null; end;
end$$;
reset role;
update public.storefront_customer_account_gate set enabled=true;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);
insert into public.customer_cart_items values(auth.uid(),'fixture-sku',2);
insert into public.customer_favorites values(auth.uid(),'fixture-sku');
insert into public.customer_shipping_addresses(user_id,slot,name,line1,city,state,postal_code) values(auth.uid(),1,'Fixture','123 Test','Test','TN','00000');
do $$begin
if (select count(*) from public.customer_cart_items)<>1 or (select count(*) from public.customer_favorites)<>1 or (select count(*) from public.customer_shipping_addresses)<>1 then raise exception 'A unreadable';end if;
begin update public.customer_cart_items set user_id='22222222-2222-4222-8222-222222222222';raise exception 'spoof accepted';exception when insufficient_privilege then null;end;
begin update public.customer_cart_items set quantity=0;raise exception 'invalid quantity accepted';exception when check_violation then null;end;
begin insert into public.customer_order_summaries(order_id,user_id,created_at,status,items,subtotal_cents) values(gen_random_uuid(),auth.uid(),now(),'paid','[]',100);raise exception 'customer wrote order';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',true);
do $$begin
if (select count(*) from public.customer_cart_items)<>0 or (select count(*) from public.customer_favorites)<>0 or (select count(*) from public.customer_shipping_addresses)<>0 then raise exception 'B saw A data';end if;
begin insert into public.customer_cart_items values('11111111-1111-4111-8111-111111111111','fixture-sku',1);raise exception 'B wrote A';exception when insufficient_privilege then null;end;
update public.customer_cart_items set quantity=5;if found then raise exception 'B edited A';end if;
end$$;
insert into public.customer_cart_items values(auth.uid(),'fixture-sku',4);
select set_config('request.jwt.claims','{"sub":"a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4","role":"authenticated"}',true);
do $$begin
begin insert into public.customer_cart_items values(auth.uid(),'fixture-sku',1);raise exception 'owner inserted';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","is_anonymous":true}',true);
do $$begin if (select count(*) from public.customer_cart_items)<>0 then raise exception 'anonymous saw data';end if;end$$;
reset role;
set local role anon;
do $$begin
begin perform * from public.customer_cart_items;raise exception 'anon read private';exception when insufficient_privilege then null;end;
end$$;
reset role;
do $$begin if (select count(*) from public.customer_cart_items)<>2 or (select quantity from public.customer_cart_items where user_id='11111111-1111-4111-8111-111111111111')<>2 then raise exception 'cart changed unexpectedly';end if;end$$;
rollback;
select 'PASS: gate, per-customer isolation, owner/anonymous exclusions, spoof prevention, quantity constraint, order read-only and rollback' as result;