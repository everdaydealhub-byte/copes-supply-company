create table public.store_support_requests (
    id uuid primary key default gen_random_uuid(),
    product_id uuid references public.products(id) on delete set null,
    kind text not null check (kind in ('product','technical')),
    language text not null check (language in ('en','es-MX')),
    email text not null check (char_length(email) between 5 and 254),
    body text not null check (char_length(body) between 10 and 2000),
    photos jsonb not null default '[]'::jsonb,
    rate_key text not null,
    created_at timestamptz not null default now(),
    state text not null default 'pending' check (state in ('pending','private','public','rejected')),
    reply text,
    public_question text,
    notified_at timestamptz,
    owner_notified_at timestamptz,
    check (case when jsonb_typeof(photos)='array' then jsonb_array_length(photos) <= 2 else false end),
    check (state <> 'public' or (public_question is not null and reply is not null))
);
create index store_support_requests_created on public.store_support_requests (created_at desc);
create index store_support_requests_product on public.store_support_requests (product_id, created_at desc) where state='public';
alter table public.store_support_requests enable row level security;
revoke all on public.store_support_requests from public, anon, authenticated;
grant select, insert, update on public.store_support_requests to service_role;

create function public.limit_store_support_requests() returns trigger
language plpgsql set search_path = '' as $$
declare
    hourly_count integer;
    sender_count integer;
begin
    perform pg_catalog.pg_advisory_xact_lock(718983142);
    select count(*), count(*) filter (where request.rate_key = new.rate_key or request.email = new.email)
    into hourly_count, sender_count
    from public.store_support_requests as request
    where request.created_at > pg_catalog.now() - interval '1 hour';
    if hourly_count >= 50 or sender_count >= 5 then
        raise exception 'support_rate_limited' using errcode='P0001';
    end if;
    return new;
end;
$$;
revoke all on function public.limit_store_support_requests() from public, anon, authenticated;
create trigger limit_store_support_requests before insert on public.store_support_requests
for each row execute function public.limit_store_support_requests();
