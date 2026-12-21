-- Production candidate. Apply only with a freshly verified encrypted backup and checkout closed.
-- No existing product, inventory, order, checkout gate, or session setting is changed.
do $$ begin
 if to_regclass('public.live_orders') is null or to_regclass('public.live_notification_queue') is null or to_regclass('store_internal.staging_orders') is not null then raise exception 'Wrong database'; end if;
 if exists(select 1 from public.live_checkout_gate where enabled) then raise exception 'Close public checkout first'; end if;
 if exists(select 1 from public.live_orders) or exists(select 1 from public.live_notification_queue) then raise exception 'Existing order/notification history needs separate migration review'; end if;
end $$;
alter table public.live_notification_queue drop constraint live_notification_queue_kind_check;
alter table public.live_notification_queue add constraint live_notification_queue_kind_check check(kind in ('customer_confirmation','owner_push','customer_delivery','customer_review','customer_cancel','customer_refund','customer_receipt','customer_label','customer_shipment','customer_transit'));
alter table public.live_notification_queue add column claim_token uuid, add column provider_id uuid, add column error_code text;
alter table public.live_notification_queue add constraint live_notification_queue_provider_id_unique unique(provider_id);
alter table public.live_notification_queue add constraint live_notification_queue_error_code_check check(error_code is null or error_code in ('invalid_snapshot','provider_rejected','uncertain','ineligible'));
alter table public.live_notification_queue enable row level security;
revoke all on public.live_notification_queue from public,anon,authenticated;

-- Existing paid/owner push and delivered/review/refund/cancel triggers stay intact.
create function store_internal.queue_live_transactional_mail() returns trigger
language plpgsql set search_path to '' as $$
begin
 if new.status<>'paid' or new.inventory_state<>'deducted' or new.stripe_session_id not like 'cs_live_%' or new.stripe_payment_intent_id not like 'pi_%' then return new; end if;
 if old.status is distinct from new.status then
  insert into public.live_notification_queue(order_id,kind) values(new.id,'customer_receipt') on conflict do nothing;
 end if;
 if new.label_state='created' and old.label_state is distinct from new.label_state
    and new.label_refund_status is null and new.label_transaction_id ~ '^[a-fA-F0-9]{32}$' and new.tracking_number ~ '^[A-Za-z0-9]{8,40}$' then
  insert into public.live_notification_queue(order_id,kind) values(new.id,'customer_label') on conflict do nothing;
 end if;
 if new.fulfillment_state='shipped' and old.fulfillment_state is distinct from new.fulfillment_state and new.label_state='created' and new.label_refund_status is null then
  insert into public.live_notification_queue(order_id,kind) values(new.id,'customer_shipment') on conflict do nothing;
 end if;
 if new.fulfillment_state='shipped' and new.label_state='created' and new.label_refund_status is null
    and new.shipment_tracking_status is distinct from old.shipment_tracking_status
    and (new.shipment_tracking_status='TRANSIT' or new.shipment_tracking_status ~ '^[1-7]/[2-8] DELIVERED$') then
  insert into public.live_notification_queue(order_id,kind) values(new.id,'customer_transit') on conflict do nothing;
 end if;
 return new;
end $$;
revoke all on function store_internal.queue_live_transactional_mail() from public,anon,authenticated;
grant execute on function store_internal.queue_live_transactional_mail() to service_role;
create trigger queue_live_transactional_mail after update of status,label_state,fulfillment_state,shipment_tracking_status on public.live_orders
 for each row execute function store_internal.queue_live_transactional_mail();

-- No security-definer elevation: the production service role alone can call these RPCs.
create function public.live_transactional_mail_claim(p_order uuid) returns jsonb
language plpgsql set search_path to '' as $$
declare q public.live_notification_queue%rowtype; o public.live_orders%rowtype; token uuid; snap jsonb;
begin
 select * into o from public.live_orders where id=p_order for update;
 if not found then return null; end if;
 loop
  select * into q from public.live_notification_queue where order_id=p_order and state='pending' and available_at<=now()
   and kind in ('customer_confirmation','customer_receipt','customer_label','customer_shipment','customer_transit','customer_delivery')
   order by available_at, case kind when 'customer_confirmation' then 1 when 'customer_receipt' then 2 when 'customer_label' then 3 when 'customer_shipment' then 4 when 'customer_transit' then 5 else 6 end for update skip locked limit 1;
  if not found then return null; end if;
  if o.status='paid' and o.inventory_state='deducted' and o.stripe_session_id like 'cs_live_%' and o.stripe_payment_intent_id like 'pi_%'
      and o.customer_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      and (q.kind in ('customer_confirmation','customer_receipt') or
       (o.label_state='created' and o.label_refund_status is null and o.label_transaction_id ~ '^[a-fA-F0-9]{32}$' and o.tracking_number ~ '^[A-Za-z0-9]{8,40}$'
        and (q.kind='customer_label' or o.fulfillment_state='shipped')
        and (q.kind<>'customer_delivery' or o.delivered_at is not null))) then exit; end if;
  update public.live_notification_queue set state='review',error_code='ineligible' where order_id=p_order and kind=q.kind and state='pending';
 end loop;
 token=gen_random_uuid();
 update public.live_notification_queue set state='sending',attempted_at=now(),claim_token=token where order_id=p_order and kind=q.kind and state='pending';
 snap=jsonb_build_object('order_id',o.id,'email',o.customer_email,'items',o.items,'subtotal_cents',o.subtotal_cents,'shipping_cents',o.shipping_cents,'tax_cents',o.tax_cents,'paid_at',o.paid_at,'shipping_service',o.shipping_service,'label_service',o.label_service,'label_carrier',o.label_carrier,'tracking_number',o.tracking_number,'parcel_labels',o.parcel_labels,'fulfillment_state',o.fulfillment_state,'tracking_status',o.shipment_tracking_status);
 return jsonb_build_object('kind',q.kind,'claim_token',token,'snapshot',snap);
end $$;
create function public.live_transactional_mail_finish(p_order uuid,p_kind text,p_claim uuid,p_provider uuid,p_error text) returns boolean
language plpgsql set search_path to '' as $$
declare consumed integer;
begin
 if (p_provider is null and (p_error is null or p_error not in ('invalid_snapshot','provider_rejected','uncertain'))) or (p_provider is not null and p_error is not null) then return false; end if;
 update public.live_notification_queue set state=case when p_provider is null then 'review' else 'sent' end,
  provider_id=p_provider,error_code=p_error,sent_at=case when p_provider is not null then now() end
 where order_id=p_order and kind=p_kind and state='sending' and claim_token=p_claim
  and kind in ('customer_confirmation','customer_receipt','customer_label','customer_shipment','customer_transit','customer_delivery');
 get diagnostics consumed=row_count;
 if consumed<>1 then return false;end if;
 if p_kind='customer_confirmation' then update public.live_orders set confirmation_status=case when p_provider is null then 'failed' else 'sent' end where id=p_order;
 elsif p_kind='customer_shipment' then update public.live_orders set shipment_email_status=case when p_provider is null then 'review' else 'sent' end where id=p_order;end if;
 return true;
end $$;
revoke all on function public.live_transactional_mail_claim(uuid),public.live_transactional_mail_finish(uuid,text,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.live_transactional_mail_claim(uuid),public.live_transactional_mail_finish(uuid,text,uuid,uuid,text) to service_role;
