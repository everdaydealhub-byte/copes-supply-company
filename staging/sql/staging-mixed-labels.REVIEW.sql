-- Staging-only test fulfillment journal. No customer or public access.
create table store_internal.staging_mixed_labels (
 order_id uuid not null references store_internal.staging_orders(id),
 parcel_index integer not null check(parcel_index between 0 and 7),
 rate_id text not null check(rate_id ~ '^[a-f0-9]{32}$'),
 state text not null default 'claimed' check(state in ('claimed','success')),
 transaction_id text unique,
 tracking_number text,
 label_url text,
 created_at timestamptz not null default now(),
 primary key(order_id,parcel_index),
 check((state='claimed' and transaction_id is null and tracking_number is null and label_url is null) or
 (state='success' and transaction_id is not null and tracking_number is not null and label_url like 'https://%'))
);
alter table store_internal.staging_mixed_labels enable row level security;
revoke all on store_internal.staging_mixed_labels from public,anon,authenticated;
create function public.staging_mixed_label_claim(p_order uuid,p_index integer,p_rate text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb; r store_internal.staging_mixed_labels%rowtype; inserted boolean;
begin
 c:=public.staging_mixed_payment_context(p_order);
 if c is null or c->>'order_status'<>'paid' or c->>'state'<>'terminal' or c->>'hold_state'<>'deducted'
 or p_index not between 0 and 7 or c->'rate'->'parcel_rates'->p_index->>'id' is distinct from p_rate
 then raise exception 'Invalid paid parcel';end if;
 insert into store_internal.staging_mixed_labels(order_id,parcel_index,rate_id)
 values(p_order,p_index,p_rate) on conflict do nothing;
 inserted:=found;
 select * into strict r from store_internal.staging_mixed_labels where order_id=p_order and parcel_index=p_index;
 if r.rate_id<>p_rate then raise exception 'Parcel rate changed';end if;
 return jsonb_build_object('new_claim',inserted,'state',r.state,'transaction_id',r.transaction_id,'tracking_number',r.tracking_number,'label_url',r.label_url);
end $$;
create function public.staging_mixed_label_finish(p_order uuid,p_index integer,p_rate text,p_transaction text,p_tracking text,p_url text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_transaction !~ '^[a-f0-9]{32}$' or length(p_tracking) not between 1 and 120 or p_url not like 'https://%' or length(p_url)>4096 then return false;end if;
 update store_internal.staging_mixed_labels set state='success',transaction_id=p_transaction,tracking_number=p_tracking,label_url=p_url
 where order_id=p_order and parcel_index=p_index and rate_id=p_rate and state='claimed';
 return found;
end $$;
revoke all on function public.staging_mixed_label_claim(uuid,integer,text),public.staging_mixed_label_finish(uuid,integer,text,text,text,text) from public,anon,authenticated;
grant execute on function public.staging_mixed_label_claim(uuid,integer,text),public.staging_mixed_label_finish(uuid,integer,text,text,text,text) to service_role;
