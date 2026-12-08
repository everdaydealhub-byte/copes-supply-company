create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table store_internal.worker_credentials (
  id boolean primary key check (id),
  token text not null
);
revoke all on store_internal.worker_credentials from public, anon, authenticated;
insert into store_internal.worker_credentials values (true, concat(gen_random_uuid(),gen_random_uuid())::text)
  on conflict (id) do nothing;
update store_internal.worker_credentials set token=replace(token,'-','');

create function public.check_store_worker_token(p_token text) returns boolean
language sql security definer set search_path = '' stable as $$
  select coalesce((select token = p_token from store_internal.worker_credentials where id), false);
$$;
revoke all on function public.check_store_worker_token(text) from public, anon, authenticated;
grant execute on function public.check_store_worker_token(text) to service_role;

create function store_internal.schedule_store_order_sync() returns void
language plpgsql security invoker set search_path = '' as $$
declare token text;
begin
  if not exists (
    select 1 from public.live_orders
    where (status in ('paid','refunded') and stripe_payment_intent_id is not null
      and paid_at>=now()-interval '180 days'
      and (payment_checked_at is null or payment_checked_at<now()-interval '22 hours'))
      or (status='pending' and reservation_expires_at < now()-interval '10 minutes')
      or (status='paid' and fulfillment_state='shipped' and delivered_at is null and tracking_number is not null)
      or (label_refund_id is not null and label_refund_status not in ('SUCCESS','ERROR','REJECTED'))
  ) and not exists (
    select 1 from public.live_notification_queue
    where state='pending' and available_at<=now()
      and kind in ('customer_delivery','customer_review','customer_cancel','customer_refund')
  ) then return; end if;
  select w.token into strict token from store_internal.worker_credentials w where w.id;
  perform net.http_post(
    url := 'https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/store-order-operations',
    body := '{"action":"sync"}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function store_internal.schedule_store_order_sync() from public, anon, authenticated;
select cron.schedule('copes-store-order-sync','17 * * * *','select store_internal.schedule_store_order_sync()');

create or replace function store_internal.queue_store_lifecycle_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='paid' and new.delivered_at is not null and old.delivered_at is null then
    insert into public.live_notification_queue (order_id,kind,available_at) values
      (new.id,'customer_delivery',now()),(new.id,'customer_review',new.delivered_at+interval '7 days')
    on conflict do nothing;
  end if;
  if new.status in ('expired','cancelled') and old.status is distinct from new.status
    and new.customer_email is not null then
    insert into public.live_notification_queue (order_id,kind) values (new.id,'customer_cancel') on conflict do nothing;
  end if;
  if new.status='refunded' and old.status is distinct from 'refunded' then
    insert into public.live_notification_queue (order_id,kind) values (new.id,'customer_refund') on conflict do nothing;
  end if;
  return new;
end;
$$;

create function public.expire_orphan_store_checkout(p_id uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.live_orders set status='expired', inventory_state='released', fulfillment_state='cancelled'
  where id=p_id and status='pending' and stripe_session_id is null
    and reservation_expires_at < now()-interval '10 minutes';
  if not found then return false; end if;
  delete from public.live_stock_holds where order_id=p_id;
  return true;
end;
$$;
revoke all on function public.expire_orphan_store_checkout(uuid) from public, anon, authenticated;
grant execute on function public.expire_orphan_store_checkout(uuid) to service_role;
