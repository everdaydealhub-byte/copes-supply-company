alter table public.store_support_requests drop constraint store_support_requests_photos_check;
alter table public.store_support_requests add constraint store_support_requests_photos_check
    check (case when jsonb_typeof(photos)='array' then jsonb_array_length(photos)<=10 else false end);
alter table public.store_support_requests add column reply_photos jsonb not null default '[]'::jsonb
    check (case when jsonb_typeof(reply_photos)='array' then jsonb_array_length(reply_photos)<=10 else false end);

create table public.store_support_followups (
    id uuid primary key default gen_random_uuid(),
    request_id uuid not null references public.store_support_requests(id) on delete cascade,
    body text not null check (char_length(body)<=2000),
    photos jsonb not null check (case when jsonb_typeof(photos)='array' then jsonb_array_length(photos)<=10 else false end),
    created_at timestamptz not null default now(),
    check (char_length(body)>0 or photos<>'[]'::jsonb)
);
create index store_support_followups_request_date on public.store_support_followups(request_id,created_at desc);
alter table public.store_support_followups enable row level security;
revoke all on public.store_support_followups from public, anon, authenticated;
grant select, insert on public.store_support_followups to service_role;

create function public.limit_support_followups() returns trigger
language plpgsql set search_path='' as $$
begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.request_id::text, 0));
    if (select count(*) from public.store_support_followups
        where request_id=new.request_id and created_at>pg_catalog.now()-interval '1 hour')>=5 then
        raise exception 'support_rate_limited' using errcode='P0001';
    end if;
    return new;
end;
$$;
revoke all on function public.limit_support_followups() from public, anon, authenticated;
create trigger limit_support_followups before insert on public.store_support_followups
for each row execute function public.limit_support_followups();
