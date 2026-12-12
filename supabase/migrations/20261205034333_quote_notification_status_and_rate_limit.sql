alter table public.quote_requests add column if not exists notification_status text not null default 'pending' check (notification_status in ('pending','sent','failed'));
create schema if not exists private;
create or replace function private.limit_quote_submissions() returns trigger language plpgsql security definer set search_path = '' as $$
begin
perform pg_catalog.pg_advisory_xact_lock(72118413);
if (select count(*) from public.quote_requests where created_at > now() - interval '1 minute') >= 5
or (select count(*) from public.quote_requests where created_at > now() - interval '1 day') >= 80
or (select count(*) from public.quote_requests where lower(email)=lower(new.email) and created_at > now() - interval '1 hour') >= 3 then
raise exception 'Quote submission limit reached. Please try later.' using errcode='P0001';
end if;
return new;
end; $$;
revoke all on function private.limit_quote_submissions() from public, anon, authenticated;
create trigger limit_quote_submissions before insert on public.quote_requests for each row execute function private.limit_quote_submissions();
