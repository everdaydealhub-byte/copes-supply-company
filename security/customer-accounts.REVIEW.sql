-- Review-only until staging and commercial-host/Auth-email readiness are verified.
-- Explicitly separate customer data from all existing owner tables and permissions.
begin;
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
commit;
