-- Read-only assertions after stage-only status reconciliation.
do $$
declare oid uuid:='2800bad5-69cc-46ee-81e1-80b5893c51bc';
begin
 if (select fulfillment_status from store_internal.staging_orders where id=oid) is distinct from 'label_created' then raise exception 'Full journal status not projected';end if;
 if (select fulfillment_status from public.customer_order_summaries where order_id=oid) is distinct from 'label_created' then raise exception 'Account summary not projected';end if;
 if (select tracking_number from store_internal.staging_orders where id=oid) is not null then raise exception 'Misleading primary tracking set';end if;
 if exists(select 1 from store_internal.staging_auto_mail_outbox where order_id=oid and kind not in ('confirmation','receipt')) then raise exception 'Unrequested tracking mail';end if;
 if store_internal.staging_sync_mixed_label_status(oid) then raise exception 'Non-idempotent';end if;
 if has_function_privilege('authenticated','store_internal.staging_sync_mixed_label_status(uuid)','execute') or has_function_privilege('anon','store_internal.staging_sync_mixed_label_status(uuid)','execute') then raise exception 'Client status RPC leak';end if;
end $$;
