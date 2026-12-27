begin; set local lock_timeout='3s';
-- Staging only: mark labels created only after every original paid parcel is journaled.
-- Do not set shipped, tracking scan, or a misleading single tracking number.
create function store_internal.staging_sync_mixed_label_status(p_order uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare c jsonb; parts jsonb; expected integer; matched integer; o store_internal.staging_orders%rowtype;
begin
 select * into o from store_internal.staging_orders where id=p_order for update;
 if not found or o.status<>'paid' or o.fulfillment_status is distinct from 'unfulfilled' then return false;end if;
 c:=public.staging_mixed_payment_context(p_order);
 if c is null or c->>'order_status' is distinct from 'paid' or c->>'state' is distinct from 'terminal' or c->>'hold_state' is distinct from 'deducted' then return false;end if;
 parts:=c->'rate'->'parcel_rates';
 if jsonb_typeof(parts) is distinct from 'array' then return false;end if;
 expected:=jsonb_array_length(parts);
 if expected not between 1 and 8 then return false;end if;
 select count(*) into matched
 from jsonb_array_elements(parts) with ordinality p(rate,n)
 join store_internal.staging_mixed_labels l on l.order_id=p_order and l.parcel_index=p.n-1 and l.rate_id=p.rate->>'id'
 where l.state='success' and l.transaction_id is not null and l.tracking_number is not null and l.label_url like 'https://%';
 if matched<>expected or (select count(*) from store_internal.staging_mixed_labels where order_id=p_order)<>expected then return false;end if;
 update store_internal.staging_orders set fulfillment_status='label_created' where id=p_order;
 return true;
end $$;
revoke all on function store_internal.staging_sync_mixed_label_status(uuid) from public,anon,authenticated,service_role;
create function store_internal.staging_mixed_label_status_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.state='success' then perform store_internal.staging_sync_mixed_label_status(new.order_id);end if;
 return new;
end $$;
revoke all on function store_internal.staging_mixed_label_status_trigger() from public,anon,authenticated,service_role;
create trigger staging_mixed_label_status after insert or update on store_internal.staging_mixed_labels
for each row execute function store_internal.staging_mixed_label_status_trigger();
-- Existing synthetic label journal is validated against the original paid quote.
select store_internal.staging_sync_mixed_label_status(order_id) from (select distinct order_id from store_internal.staging_mixed_labels) l;
commit;
