
begin;
-- Staging only. Keep mapping empty until Adam's staging account is explicitly verified.
create table store_internal.staging_owner_access (
 singleton boolean primary key default true check(singleton),
 user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table store_internal.staging_owner_access enable row level security;
revoke all on store_internal.staging_owner_access from public,anon,authenticated;
create function public.staging_owner_authorized()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select auth.jwt()->>'aal')='aal2',false)
 and not coalesce((select auth.jwt()->>'is_anonymous')='true',false)
 and exists(select 1 from store_internal.staging_owner_access o
 join public.staging_customer_access a on a.user_id=o.user_id
 join auth.users u on u.id=o.user_id
 join auth.sessions s on s.user_id=u.id
 where o.user_id=(select auth.uid()) and u.email_confirmed_at is not null
 and s.id::text=(select auth.jwt()->>'session_id')
 and (s.not_after is null or s.not_after>now()))
$$;
revoke all on function public.staging_owner_authorized() from public,anon,authenticated;
grant execute on function public.staging_owner_authorized() to authenticated;
create function public.staging_owner_read_labels()
returns table(order_id uuid, parcel_index integer, tracking_number text, label_url text, created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if public.staging_owner_authorized() is distinct from true then
  raise exception 'Authorized staging owner with MFA required' using errcode='42501';
 end if;
 return query select l.order_id,l.parcel_index,l.tracking_number,l.label_url,l.created_at
 from store_internal.staging_mixed_labels l
 join store_internal.staging_orders o on o.id=l.order_id
 join store_internal.staging_test_holds h on h.order_id=o.id
 where o.status='paid' and h.state='deducted' and h.checkout_kind='mixed'
 and l.state='success' and l.label_url is not null
 order by l.created_at desc,l.order_id,l.parcel_index limit 160;
end $$;
revoke all on function public.staging_owner_read_labels() from public,anon,authenticated;
grant execute on function public.staging_owner_read_labels() to authenticated;

do $$
declare u uuid; s uuid; n int;
begin
 select a.user_id, x.id into u,s from public.staging_customer_access a join auth.sessions x on x.user_id=a.user_id join auth.users au on au.id=a.user_id where au.email_confirmed_at is not null and (x.not_after is null or x.not_after>now()) limit 1;
 if u is null then raise exception 'No existing test session available for rollback assertions'; end if;
 if has_function_privilege('anon','public.staging_owner_read_labels()','execute') or has_table_privilege('authenticated','store_internal.staging_owner_access','select') then raise exception 'Permission regression';end if;
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal2','session_id',s,'role','authenticated')::text,true);
 if public.staging_owner_authorized() then raise exception 'Unmapped owner';end if;
 insert into store_internal.staging_owner_access(user_id) values(u);
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal1','session_id',s,'role','authenticated')::text,true);
 if public.staging_owner_authorized() then raise exception 'AAL1 permitted';end if;
 begin perform public.staging_owner_read_labels();raise exception 'AAL1 label disclosure'; exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal2','session_id',s,'role','authenticated')::text,true);
 if not public.staging_owner_authorized() then raise exception 'Mapped AAL2 not authorized';end if;
 select count(*) into n from public.staging_owner_read_labels() where order_id='2800bad5-69cc-46ee-81e1-80b5893c51bc';
 if n<>2 then raise exception 'Expected two labels';end if;
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal2','session_id','invalid','role','authenticated')::text,true);
 if public.staging_owner_authorized() then raise exception 'Invalid session permitted';end if;
end $$;
rollback;
