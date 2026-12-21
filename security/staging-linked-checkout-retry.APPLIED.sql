-- Staging only: retry an identical pending unbound checkout after confirmed provider failure.
begin;
create or replace function public.staging_test_reserve(p_order uuid,p_user uuid,p_shipping integer,p_policy text,p_ack boolean,p_language text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stock integer; reserved integer; unit_price integer; label text; email text; h store_internal.staging_test_holds%rowtype; o store_internal.staging_orders%rowtype;
begin
 if p_order is null or p_shipping is null or p_shipping<=0 or p_shipping>50000 then raise exception 'Invalid test checkout'; end if;
 if p_user is null then email:='cope-test-guest@example.com';
 else select u.email into email from auth.users u join public.staging_customer_access a on a.user_id=u.id
 where u.id=p_user and u.email_confirmed_at is not null;
 if email is null then raise exception 'Verified staging account required'; end if; end if;
 select round(price*100)::int,name into strict unit_price,label from public.products
 where sku='jp-100' and active and not out_of_stock;
 if unit_price<50 or unit_price>10000 then raise exception 'Invalid test catalog price'; end if;
 select on_hand_pieces into strict stock from store_internal.staging_test_stock where sku='jp-100' for update;
 select coalesce(sum(pieces),0)::int into reserved from store_internal.staging_test_holds where sku='jp-100' and state='reserved';
 -- Idempotent retry only for the exact still-pending unbound reservation.
 select * into h from store_internal.staging_test_holds where order_id=p_order for update;
 if found then
  select * into strict o from store_internal.staging_orders where id=p_order for update;
  if h.state<>'reserved' or h.session_id is not null or o.stripe_test_session_id is not null or o.status<>'pending'
     or o.user_id is distinct from p_user or o.customer_email is distinct from email
     or o.subtotal_cents<>unit_price or o.shipping_cents<>p_shipping or o.tax_cents<>0
     or p_ack is distinct from true or not exists(select 1 from store_internal.staging_policy_acceptances a
       join store_internal.staging_policy_versions v on v.version=a.policy_version
       where a.order_id=p_order and a.policy_version=p_policy and a.policy_language=p_language and v.active)
  then raise exception 'Existing reservation requires manual reconciliation'; end if;
  return jsonb_build_object('order_id',p_order,'subtotal_cents',unit_price,'shipping_cents',p_shipping,'total_cents',unit_price+p_shipping,'available_pieces',stock-reserved);
 end if;
 if stock-reserved<100 then raise exception 'Insufficient isolated staging stock'; end if;
 perform store_internal.stage_create_order(p_order,p_user,email,
 jsonb_build_array(jsonb_build_object('sku','jp-100','name',label,'quantity',1,'unit_price_cents',unit_price,'pieces_per_pack',100)),
 unit_price,p_shipping,p_policy,p_ack,p_language);
 insert into store_internal.staging_test_holds(order_id,sku,pieces) values(p_order,'jp-100',100);
 return jsonb_build_object('order_id',p_order,'subtotal_cents',unit_price,'shipping_cents',p_shipping,'total_cents',unit_price+p_shipping,'available_pieces',stock-reserved-100);
end $$;
revoke all on function public.staging_test_reserve(uuid,uuid,integer,text,boolean,text) from public,anon,authenticated;
grant execute on function public.staging_test_reserve(uuid,uuid,integer,text,boolean,text) to service_role;
commit;
