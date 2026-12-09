CREATE OR REPLACE FUNCTION public.start_live_order(p_id uuid, p_quote uuid, p_fingerprint text, p_rate text, p_items jsonb, p_subtotal integer, p_pieces integer, p_expiry timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare q public.live_shipping_quotes%rowtype; rate jsonb; cents integer;
begin
if not exists(select 1 from public.live_checkout_gate where id and enabled) then raise exception 'Checkout closed'; end if;
select * into strict q from public.live_shipping_quotes where id=p_quote for update;
if q.used_order_id is not null or q.created_at<now()-interval '15 minutes' or q.cart_fingerprint<>p_fingerprint or q.address->>'country' is distinct from 'US' then raise exception 'Quote unavailable'; end if;
select x into strict rate from jsonb_array_elements(q.rates) x where x->>'rate_id'=p_rate;
cents=(rate->>'cents')::integer;
if cents<0 or cents>1000000 or rate->>'service' is null or rate->>'carrier' not in ('UPS','USPS') or rate->>'carrier' is null then raise exception 'Invalid carrier rate'; end if;
insert into public.live_orders(id,items,subtotal_cents,protector_count,shipping_cents,shipping_service,shipping_quote,reservation_expires_at) values(p_id,p_items,p_subtotal,p_pieces,cents,(rate->>'carrier') || ' ' || (rate->>'service'),jsonb_build_object('address',q.address,'package',q.package,'rate_id',p_rate,'quote_id',p_quote),p_expiry);
perform public.reserve_live_order(p_id);
update public.live_shipping_quotes set used_order_id=p_id where id=p_quote;
end $function$
;
