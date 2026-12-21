CREATE OR REPLACE FUNCTION store_internal.stage_create_order(p_id uuid, p_user uuid, p_email text, p_items jsonb, p_subtotal integer, p_shipping integer, p_policy_version text, p_policy_ack boolean, p_language text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if p_policy_ack is distinct from true or p_language not in ('en','es-MX') or p_language is null then raise exception 'Policy acknowledgment required';end if;
 if not exists(select 1 from store_internal.staging_policy_versions where active and version=p_policy_version) then raise exception 'Current policy version required';end if;
 if p_user is not null and not exists(select 1 from public.staging_customer_access where user_id=p_user) then raise exception 'Unknown staging customer';end if;
 insert into store_internal.staging_orders(id,user_id,customer_email,status,items,subtotal_cents,shipping_cents) values(p_id,p_user,p_email,'pending',p_items,p_subtotal,p_shipping);
 insert into store_internal.staging_policy_acceptances(order_id,policy_version,policy_language) values(p_id,p_policy_version,p_language);
end $function$
;
CREATE OR REPLACE FUNCTION store_internal.staging_project_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if new.user_id is not null then
  insert into public.customer_order_summaries(order_id,user_id,created_at,status,items,subtotal_cents,total_cents,shipping_cents,tax_cents,refunded_cents,paid_at,fulfillment_status,tracking_status,tracking_number,tracking_carrier)
  values(new.id,new.user_id,new.created_at,new.status,new.items,new.subtotal_cents,new.subtotal_cents+new.shipping_cents+new.tax_cents,new.shipping_cents,new.tax_cents,new.refunded_cents,new.paid_at,new.fulfillment_status,new.tracking_status,new.tracking_number,new.tracking_carrier)
  on conflict(order_id) do update set status=excluded.status,total_cents=excluded.total_cents,shipping_cents=excluded.shipping_cents,tax_cents=excluded.tax_cents,refunded_cents=excluded.refunded_cents,paid_at=excluded.paid_at,fulfillment_status=excluded.fulfillment_status,tracking_status=excluded.tracking_status,tracking_number=excluded.tracking_number,tracking_carrier=excluded.tracking_carrier;
 end if;
 if new.status='paid' and new.paid_at is not null then
  insert into store_internal.staging_notification_outbox(order_id,kind,recipient) values(new.id,'confirmation',new.customer_email) on conflict do nothing;
  if new.tracking_number is not null then insert into store_internal.staging_notification_outbox(order_id,kind,recipient) values(new.id,'tracking',new.customer_email) on conflict do nothing;end if;
 end if;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION store_internal.staging_require_policy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin if not exists(select 1 from store_internal.staging_policy_acceptances a where a.order_id=new.id) then raise exception 'Policy acknowledgment required';end if;return null;end $function$
;


