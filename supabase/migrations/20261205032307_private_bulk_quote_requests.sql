create table public.quote_requests (
id uuid primary key default gen_random_uuid(),
created_at timestamptz not null default now(),
customer_name text not null check (char_length(trim(customer_name)) between 1 and 100),
company text not null default '' check (char_length(company)<=150),
email text not null check (char_length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
phone text not null default '' check (char_length(phone)<=40),
quantity integer not null check (quantity between 500 and 1000000),
zip text not null check (zip ~ '^[0-9]{5}(-[0-9]{4})?$'),
comments text not null default '' check (char_length(comments)<=2000),
status text not null default 'new' check (status in ('new','reviewed','closed'))
);
alter table public.quote_requests enable row level security;
revoke all on public.quote_requests from anon, authenticated;
grant insert (customer_name,company,email,phone,quantity,zip,comments) on public.quote_requests to anon, authenticated;
grant select, update(status) on public.quote_requests to authenticated;
create policy "Visitors can submit quotes" on public.quote_requests for insert to anon, authenticated with check (status='new');
create policy "Owner reads quotes" on public.quote_requests for select to authenticated using (auth.uid()='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner updates quote status" on public.quote_requests for update to authenticated using (auth.uid()='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid) with check (auth.uid()='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
