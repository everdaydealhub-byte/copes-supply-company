alter table public.shopping_feed_products add column brand text not null default '' check(char_length(brand)<=100);
grant update(brand) on public.shopping_feed_products to authenticated;
