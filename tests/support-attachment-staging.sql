-- Synthetic staging-only transaction; never run against production.
begin;
create schema if not exists store_internal;
create table public.store_support_requests(id uuid primary key,body text not null,photos jsonb not null,reply_photos jsonb not null,created_at timestamptz not null);
create table public.store_support_followups(id uuid primary key,request_id uuid not null references public.store_support_requests(id),body text not null,photos jsonb not null,created_at timestamptz not null, constraint store_support_followups_check check(char_length(body)>0 or photos<>'[]'::jsonb));
create table public.synthetic_unrelated_store_records(id int primary key,photos jsonb);insert into public.synthetic_unrelated_store_records values(1,'["invoice","product","category"]');
-- REVIEW ONLY. No daily job is installed by this migration. Apply first in synthetic staging.
-- Customer-supplied photo arrays only; excludes owner replies, products, categories, invoices,
-- orders, shipping, storage objects, and written conversations.

create table public.store_support_attachment_policy (
  singleton boolean primary key default true check (singleton),
  retention_days integer not null default 7 check (retention_days in (7,14,30))
);
insert into public.store_support_attachment_policy(singleton) values(true);
alter table public.store_support_attachment_policy enable row level security;
revoke all on public.store_support_attachment_policy from public, anon, authenticated;
grant select on public.store_support_attachment_policy to anon, authenticated;
grant update(retention_days) on public.store_support_attachment_policy to authenticated;
create policy "Attachment retention notice is public" on public.store_support_attachment_policy for select to anon, authenticated using (true);
create policy "Owner MFA updates attachment retention" on public.store_support_attachment_policy for update to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and ((select auth.jwt())->>'aal')='aal2')
with check ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and ((select auth.jwt())->>'aal')='aal2');

create table public.store_support_attachment_holds (
  request_id uuid primary key references public.store_support_requests(id) on delete cascade,
  retained_at timestamptz not null default now()
);
alter table public.store_support_attachment_holds enable row level security;
revoke all on public.store_support_attachment_holds from public, anon, authenticated;
grant select, insert, delete on public.store_support_attachment_holds to authenticated;
create policy "Owner MFA reads attachment holds" on public.store_support_attachment_holds for select to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and ((select auth.jwt())->>'aal')='aal2');
create policy "Owner MFA places attachment holds" on public.store_support_attachment_holds for insert to authenticated
with check ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and ((select auth.jwt())->>'aal')='aal2');
create policy "Owner MFA releases attachment holds" on public.store_support_attachment_holds for delete to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid and ((select auth.jwt())->>'aal')='aal2');

alter table public.store_support_requests add column expired_photo_count integer not null default 0 check (expired_photo_count between 0 and 10),
  add column attachments_expired_at timestamptz;
alter table public.store_support_followups add column expired_photo_count integer not null default 0 check (expired_photo_count between 0 and 10),
  add column attachments_expired_at timestamptz;
-- A photo-only message must remain a conversation row after its photos expire.
alter table public.store_support_followups drop constraint store_support_followups_check;
alter table public.store_support_followups add constraint store_support_followups_check
check (char_length(body)>0 or photos<>'[]'::jsonb or (expired_photo_count>0 and attachments_expired_at is not null));

-- Serialize the hold/retention changes with the scheduled job.
create function store_internal.lock_support_attachment_retention() returns trigger language plpgsql set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(721804281::bigint);
  return null;
end $$;
revoke all on function store_internal.lock_support_attachment_retention() from public, anon, authenticated, service_role;
create trigger lock_support_attachment_policy before update on public.store_support_attachment_policy
for each statement execute function store_internal.lock_support_attachment_retention();
create trigger lock_support_attachment_holds before insert or delete on public.store_support_attachment_holds
for each statement execute function store_internal.lock_support_attachment_retention();

create function store_internal.expire_customer_support_attachments() returns jsonb
language plpgsql set search_path='' as $$
declare days integer; cutoff timestamptz; n_requests integer; n_followups integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(721804281::bigint);
  select retention_days into strict days from public.store_support_attachment_policy where singleton;
  cutoff := pg_catalog.now() - pg_catalog.make_interval(days=>days);
  update public.store_support_requests r
  set expired_photo_count=pg_catalog.jsonb_array_length(r.photos), attachments_expired_at=pg_catalog.now(), photos='[]'::jsonb
  where r.created_at<cutoff and r.photos<>'[]'::jsonb
  and not exists(select 1 from public.store_support_attachment_holds h where h.request_id=r.id);
  get diagnostics n_requests=row_count;
  update public.store_support_followups f
  set expired_photo_count=pg_catalog.jsonb_array_length(f.photos), attachments_expired_at=pg_catalog.now(), photos='[]'::jsonb
  where f.created_at<cutoff and f.photos<>'[]'::jsonb
  and not exists(select 1 from public.store_support_attachment_holds h where h.request_id=f.request_id);
  get diagnostics n_followups=row_count;
  return pg_catalog.jsonb_build_object('requests',n_requests,'followups',n_followups);
end $$;
revoke all on function store_internal.expire_customer_support_attachments() from public, anon, authenticated, service_role;

insert into public.store_support_requests values ('22222222-2222-4222-8222-222222222220','old written message','["fake"]','["owner reply"]',now()-interval '8 days'),('22222222-2222-4222-8222-222222222221','held old message','["held"]','["reply"]',now()-interval '31 days'),('22222222-2222-4222-8222-222222222222','recent message','["recent"]','[]',now()-interval '6 days');
insert into public.store_support_followups values ('22222222-2222-4222-8222-222222222220','22222222-2222-4222-8222-222222222220','','["fake"]',now()-interval '8 days'),('22222222-2222-4222-8222-222222222221','22222222-2222-4222-8222-222222222221','held followup','["held"]',now()-interval '31 days');
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $t$ declare n int;begin
 update public.store_support_attachment_policy set retention_days=14; get diagnostics n=row_count; if n<>0 then raise exception 'customer settings write'; end if;
 begin insert into public.store_support_attachment_holds(request_id) values ('22222222-2222-4222-8222-222222222221'); raise exception 'customer hold succeeded'; exception when insufficient_privilege then null; end;
 begin perform store_internal.expire_customer_support_attachments();raise exception 'customer invoked cleanup';exception when insufficient_privilege then null;end;
end $t$;
reset role;
select set_config('request.jwt.claims','{"sub":"a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
insert into public.store_support_attachment_holds(request_id) values ('22222222-2222-4222-8222-222222222221');
update public.store_support_attachment_policy set retention_days=30;
reset role;
do $t$ begin if store_internal.expire_customer_support_attachments()<>'{"requests":0,"followups":0}'::jsonb then raise exception '30 day hold failed';end if;end $t$;
set local role authenticated;
update public.store_support_attachment_policy set retention_days=7;
reset role;
do $t$ begin
 if store_internal.expire_customer_support_attachments()<>'{"requests":1,"followups":1}'::jsonb then raise exception '7 day retention incorrect';end if;
 if (select count(*) from public.store_support_requests)<>3 or (select count(*) from public.store_support_followups)<>2 then raise exception 'message records removed';end if;
 if (select body from public.store_support_requests where id='22222222-2222-4222-8222-222222222220')<>'old written message' then raise exception 'message changed';end if;
 if (select reply_photos from public.store_support_requests where id='22222222-2222-4222-8222-222222222220')<>'["owner reply"]'::jsonb then raise exception 'owner reply changed';end if;
 if (select expired_photo_count from public.store_support_followups where id='22222222-2222-4222-8222-222222222220')<>1 then raise exception 'photo-only marker missing';end if;
 if (select photos from public.synthetic_unrelated_store_records where id=1)<>'["invoice","product","category"]'::jsonb then raise exception 'other image records changed';end if;
 if store_internal.expire_customer_support_attachments()<>'{"requests":0,"followups":0}'::jsonb then raise exception 'repeat cleanup incorrect';end if;
end $t$;
set local role authenticated;
delete from public.store_support_attachment_holds where request_id='22222222-2222-4222-8222-222222222221';
reset role;
do $t$ begin if store_internal.expire_customer_support_attachments()<>'{"requests":1,"followups":1}'::jsonb then raise exception 'released hold cleanup incorrect';end if;end $t$;
select 'PASS real staging synthetic retention tests; all rows and fixture DDL rolled back' as result;
rollback;
