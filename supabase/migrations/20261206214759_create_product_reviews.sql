create table public.product_reviews (
id uuid primary key default gen_random_uuid(),
product_id uuid not null references public.products(id),
display_name text not null check (char_length(trim(display_name)) between 1 and 80),
rating smallint not null check (rating between 1 and 5),
body text not null check (char_length(trim(body)) between 1 and 2000),
created_at timestamptz not null default now(),
status text not null default 'pending' check(status in ('pending','published','rejected'))
);
alter table public.product_reviews enable row level security;
revoke all on public.product_reviews from public, anon, authenticated;
grant select on public.product_reviews to anon, authenticated;
grant insert(product_id,display_name,rating,body) on public.product_reviews to anon, authenticated;
grant update(status) on public.product_reviews to authenticated;
create policy "Read published reviews" on public.product_reviews for select to anon,authenticated using(status='published');
create policy "Owner reads all reviews" on public.product_reviews for select to authenticated using((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Submit pending review for active product" on public.product_reviews for insert to anon,authenticated with check(status='pending' and exists(select 1 from public.products p where p.id=product_id and p.active));
create policy "Owner moderates reviews" on public.product_reviews for update to authenticated using((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid) with check((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create index product_reviews_product_status_idx on public.product_reviews(product_id,status);
