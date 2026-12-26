-- REVIEW ONLY: staging checkout attempts. Do not apply to production.
-- Recovery requires every worker for these attempt IDs to reserve through the
-- fenced RPC, and staging_test_reserve to atomically create the order and hold.
-- Drain older workers before enabling recovery; snapshots precede Stripe calls.
begin;

do $$ begin
 if to_regclass('store_internal.staging_orders') is null
    or to_regclass('store_internal.staging_test_holds') is null
    or to_regclass('public.staging_customer_access') is null then
  raise exception 'Staging checkout schema required';
 end if;
end $$;

create table store_internal.staging_checkout_attempts (
 id uuid primary key,
 actor_id uuid not null references auth.users(id),
 mode text not null check (mode in ('guest','account')),
 policy_version text not null,
 policy_language text not null check (policy_language in ('en','es-MX')),
 state text not null default 'creating' check (state in ('creating','retryable','ready','terminal')),
 preflight_token uuid not null default gen_random_uuid(),
 claim_started_at timestamptz not null default clock_timestamp(),
 shipping_rate_id text,
 shipping_cents integer,
 checkout_params text,
 stripe_session_id text unique,
 created_at timestamptz not null default now(),
 check (shipping_rate_id is null or shipping_rate_id ~ '^[a-f0-9]{32}$'),
 check (shipping_cents is null or shipping_cents between 1 and 50000),
 check (checkout_params is null or length(checkout_params) between 1 and 16000),
 check (stripe_session_id is null or stripe_session_id ~ '^cs_test_[A-Za-z0-9_]+$')
);
create unique index staging_checkout_one_active_per_tester
 on store_internal.staging_checkout_attempts(actor_id) where state <> 'terminal';
alter table store_internal.staging_checkout_attempts enable row level security;
revoke all on store_internal.staging_checkout_attempts from public,anon,authenticated;

create function public.staging_checkout_attempt_begin(p_id uuid,p_actor uuid,p_mode text,p_policy text,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a store_internal.staging_checkout_attempts%rowtype; fresh boolean:=false;
        order_status text; hold_state text; bound_session text; hold_session text;
begin
 if p_id is null or p_actor is null or p_mode is null or p_mode not in ('guest','account') or p_policy is null
    or p_language is null or p_language not in ('en','es-MX')
    or not exists(select 1 from public.staging_customer_access c join auth.users u on u.id=c.user_id
                  where c.user_id=p_actor and u.email_confirmed_at is not null) then
  raise exception 'Invalid staging attempt';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 select * into a from store_internal.staging_checkout_attempts
  where actor_id=p_actor and state<>'terminal' for update;
 if found and a.mode<>p_mode then raise exception 'Another mode requires reconciliation'; end if;
 if not found then
  select * into a from store_internal.staging_checkout_attempts where id=p_id for update;
  if found then
   if a.actor_id<>p_actor or a.mode<>p_mode then raise exception 'Attempt mismatch'; end if;
  else
   if not exists(select 1 from store_internal.staging_policy_versions where version=p_policy and active) then
    raise exception 'Current policy required';
   end if;
   insert into store_internal.staging_checkout_attempts(id,actor_id,mode,policy_version,policy_language)
    values(p_id,p_actor,p_mode,p_policy,p_language) returning * into a;
   fresh:=true;
  end if;
 end if;
 if a.state<>'terminal' and (a.policy_language<>p_language or a.policy_version<>p_policy
    or not exists(select 1 from store_internal.staging_policy_versions where version=p_policy and active)) then
  raise exception 'Attempt policy mismatch';
 end if;
 -- Reservation takes the same row lock and requires this token before any Stripe call.
 if (a.state='retryable' or (not fresh and a.state='creating'
    and a.claim_started_at < clock_timestamp()-interval '2 minutes'))
    and a.checkout_params is null and a.stripe_session_id is null
    and not exists(select 1 from store_internal.staging_orders o where o.id=a.id)
    and not exists(select 1 from store_internal.staging_test_holds h where h.order_id=a.id) then
  update store_internal.staging_checkout_attempts
   set state='creating',preflight_token=gen_random_uuid(),claim_started_at=clock_timestamp()
   where id=a.id returning * into a;
  fresh:=true;
 end if;
 select o.status,h.state,o.stripe_test_session_id,h.session_id into order_status,hold_state,bound_session,hold_session
  from store_internal.staging_orders o
  left join store_internal.staging_test_holds h on h.order_id=o.id where o.id=a.id;
 return jsonb_build_object('id',a.id,'created',fresh,'state',a.state,
  'preflight_token',case when fresh then a.preflight_token else null end,
  'session_id',a.stripe_session_id,'checkout_params',a.checkout_params,
  'order_status',order_status,'hold_state',hold_state,'bound_session',bound_session,'hold_session',hold_session);
end $$;

create function public.staging_checkout_attempt_reserve(
 p_order uuid,p_token uuid,p_user uuid,p_shipping integer,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a store_internal.staging_checkout_attempts%rowtype;
begin
 select * into a from store_internal.staging_checkout_attempts where id=p_order for update;
 if not found or a.state<>'creating' or a.preflight_token is distinct from p_token
    or a.checkout_params is not null or a.stripe_session_id is not null
    or a.policy_version is distinct from p_policy or a.policy_language is distinct from p_language
    or (a.mode='guest' and p_user is not null) or (a.mode='account' and p_user is distinct from a.actor_id)
    or exists(select 1 from store_internal.staging_orders o where o.id=p_order)
    or exists(select 1 from store_internal.staging_test_holds h where h.order_id=p_order) then
  raise exception 'Checkout claim requires reconciliation';
 end if;
 return public.staging_test_reserve(p_order,p_user,p_shipping,p_policy,p_ack,p_language);
end $$;

create function public.staging_checkout_attempt_preflight_retry(p_id uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform 1 from store_internal.staging_checkout_attempts where id=p_id for update;
 if not found then return false; end if;
 update store_internal.staging_checkout_attempts a set state='retryable'
  where a.id=p_id and a.state='creating' and a.preflight_token=p_token
    and a.checkout_params is null and a.stripe_session_id is null
    and not exists(select 1 from store_internal.staging_orders o where o.id=a.id)
    and not exists(select 1 from store_internal.staging_test_holds h where h.order_id=a.id);
 return found;
end $$;

create function public.staging_checkout_attempt_snapshot(p_id uuid,p_token uuid,p_rate text,p_cents integer,p_params text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update store_internal.staging_checkout_attempts set shipping_rate_id=p_rate,shipping_cents=p_cents,checkout_params=p_params
  where id=p_id and state='creating' and preflight_token=p_token and checkout_params is null;
 return found;
end $$;

create function public.staging_checkout_attempt_bind(p_id uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
declare h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype;
begin
 perform 1 from store_internal.staging_checkout_attempts
  where id=p_id and state='creating' and checkout_params is not null for update;
 if not found then raise exception 'Attempt cannot be bound'; end if;
 select * into strict h from store_internal.staging_test_holds where order_id=p_id for update;
 select * into strict o from store_internal.staging_orders where id=p_id for update;
 if h.state<>'reserved' or o.status<>'pending'
    or (h.session_id is not null and h.session_id<>p_session)
    or (o.stripe_test_session_id is not null and o.stripe_test_session_id<>p_session) then
  raise exception 'Existing checkout requires reconciliation';
 end if;
 perform public.staging_test_bind(p_id,p_session);
 update store_internal.staging_checkout_attempts set state='ready',stripe_session_id=p_session where id=p_id;
 return true;
end $$;

create function public.staging_checkout_attempt_lookup(p_id uuid)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('id',a.id,'state',a.state,'checkout_params',a.checkout_params,
  'order_status',o.status,'hold_state',h.state,'bound_session',o.stripe_test_session_id,
  'hold_session',h.session_id)
 from store_internal.staging_checkout_attempts a
 left join store_internal.staging_orders o on o.id=a.id
 left join store_internal.staging_test_holds h on h.order_id=a.id
 where a.id=p_id
$$;

create function public.staging_checkout_attempt_terminal(p_id uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update store_internal.staging_checkout_attempts a set state='terminal'
  where a.id=p_id and a.state='ready' and a.stripe_session_id=p_session
    and exists(select 1 from store_internal.staging_orders o
      join store_internal.staging_test_holds h on h.order_id=o.id
      where o.id=a.id and o.stripe_test_session_id=p_session and h.session_id=p_session
        and ((o.status in ('paid','refunded') and h.state='deducted')
          or (o.status='expired' and h.state='released')));
 return found;
end $$;

revoke all on function public.staging_checkout_attempt_begin(uuid,uuid,text,text,text),
 public.staging_checkout_attempt_reserve(uuid,uuid,uuid,integer,text,boolean,text),
 public.staging_checkout_attempt_preflight_retry(uuid,uuid),
 public.staging_checkout_attempt_snapshot(uuid,uuid,text,integer,text),
 public.staging_checkout_attempt_bind(uuid,text),
 public.staging_checkout_attempt_lookup(uuid),
 public.staging_checkout_attempt_terminal(uuid,text) from public,anon,authenticated;
grant execute on function public.staging_checkout_attempt_begin(uuid,uuid,text,text,text),
 public.staging_checkout_attempt_reserve(uuid,uuid,uuid,integer,text,boolean,text),
 public.staging_checkout_attempt_preflight_retry(uuid,uuid),
 public.staging_checkout_attempt_snapshot(uuid,uuid,text,integer,text),
 public.staging_checkout_attempt_bind(uuid,text),
 public.staging_checkout_attempt_lookup(uuid),
 public.staging_checkout_attempt_terminal(uuid,text) to service_role;
commit;
