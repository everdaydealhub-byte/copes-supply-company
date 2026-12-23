-- REFERENCE ONLY — NOT A MIGRATION. DO NOT EXECUTE AGAINST ANY DATABASE.
-- Production Supabase snapshot retrieved via read-only catalog queries, 2026-12-23.
-- Function bodies are exact pg_get_functiondef exports from the user-provided CSV.
-- Privilege values are effective has_function_privilege results, not reconstructed GRANT/REVOKE statements.
-- Existing migrations must remain unchanged.

-- finish_live_order
-- Identity arguments: p_id uuid, p_session text, p_intent text, p_tax integer, p_email text, p_shipping jsonb, p_review boolean
-- SECURITY DEFINER: false
-- Settings: ["search_path=\"\""]
-- Effective EXECUTE: PUBLIC=false, anon=false, authenticated=false, service_role=true
-- BEGIN REFERENCE DEFINITION (DO NOT RUN)
CREATE OR REPLACE FUNCTION public.finish_live_order(p_id uuid, p_session text, p_intent text, p_tax integer, p_email text, p_shipping jsonb, p_review boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.live_orders%rowtype; i record; n integer;
begin
select * into strict o from public.live_orders where id=p_id for update;
if o.stripe_session_id is distinct from p_session or p_session not like 'cs_live_%' or p_intent is null or p_intent not like 'pi_%' or p_tax is null or p_tax<0 then raise exception 'Payment mismatch'; end if;
if o.status='paid' then return false; end if;
if o.status<>'pending' or o.inventory_state<>'reserved' then raise exception 'Order needs manual review'; end if;
if not exists(select 1 from public.live_stock_holds where order_id=p_id) then raise exception 'Missing stock reservation'; end if;
for i in select * from public.live_stock_holds where order_id=p_id order by sku loop
if i.sku='joint-protectors' then update public.shared_inventory set stock_quantity=stock_quantity-i.quantity,updated_at=now() where sku=i.sku and stock_quantity>=i.quantity;
else update public.products set stock_quantity=stock_quantity-i.quantity where sku=i.sku and stock_quantity>=i.quantity; end if;
get diagnostics n=row_count;
if n<>1 then raise exception 'Inventory changed; payment requires review'; end if;
end loop;
delete from public.live_stock_holds where order_id=p_id;
update public.live_orders set status='paid',inventory_state='deducted',fulfillment_state=case when p_review then 'needs_review' else 'awaiting_shipment' end,paid_at=now(),stripe_payment_intent_id=p_intent,tax_cents=p_tax,customer_email=p_email,shipping_details=p_shipping where id=p_id;
return true;
end $function$
-- END REFERENCE DEFINITION

-- live_transactional_mail_claim
-- Identity arguments: p_order uuid
-- SECURITY DEFINER: false
-- Settings: ["search_path=\"\""]
-- Effective EXECUTE: PUBLIC=false, anon=false, authenticated=false, service_role=true
-- BEGIN REFERENCE DEFINITION (DO NOT RUN)
CREATE OR REPLACE FUNCTION public.live_transactional_mail_claim(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
-- END REFERENCE DEFINITION

-- live_transactional_mail_finish
-- Identity arguments: p_order uuid, p_kind text, p_claim uuid, p_provider uuid, p_error text
-- SECURITY DEFINER: false
-- Settings: ["search_path=\"\""]
-- Effective EXECUTE: PUBLIC=false, anon=false, authenticated=false, service_role=true
-- BEGIN REFERENCE DEFINITION (DO NOT RUN)
CREATE OR REPLACE FUNCTION public.live_transactional_mail_finish(p_order uuid, p_kind text, p_claim uuid, p_provider uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
-- END REFERENCE DEFINITION

-- Constraint snapshot, read-only catalog query: public.live_notification_queue
-- Constraint name: live_notification_queue_kind_check
-- Exact pg_get_constraintdef: CHECK ((kind = ANY (ARRAY['customer_confirmation'::text, 'owner_push'::text, 'customer_delivery'::text, 'customer_review'::text, 'customer_cancel'::text, 'customer_refund'::text, 'customer_receipt'::text, 'customer_label'::text, 'customer_shipment'::text, 'customer_transit'::text])))
