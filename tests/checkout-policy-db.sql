begin;
-- Synthetic staging tables only. The transaction always rolls back.
create table public.live_orders(id uuid primary key, items jsonb,subtotal_cents int,protector_count int,shipping_cents int,shipping_service text,shipping_quote jsonb,reservation_expires_at timestamptz);
create table public.live_checkout_gate(id boolean primary key,enabled boolean);
insert into public.live_checkout_gate values(true,false);
create table public.live_shipping_quotes(id uuid primary key,used_order_id uuid,created_at timestamptz,cart_fingerprint text,address jsonb,package jsonb,rates jsonb);
create table public.fixture_inventory(stock integer);
insert into public.fixture_inventory values(100);
create function public.reserve_live_order(p_id uuid) returns void language plpgsql set search_path='' as $$begin update public.fixture_inventory set stock=stock-(select protector_count from public.live_orders where id=p_id); if exists(select 1 from public.fixture_inventory where stock<0) then raise exception 'stock'; end if; end$$;
create function public.start_live_order(p_id uuid,p_quote uuid,p_fingerprint text,p_rate text,p_items jsonb,p_subtotal integer,p_pieces integer,p_expiry timestamptz) returns void language plpgsql set search_path='' as $$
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
end $$;
-- REVIEW ONLY. No production migration or change to checkout gate.
create schema if not exists store_internal;
create table public.storefront_customer_account_gate(singleton boolean primary key default true,enabled boolean not null default false);
insert into public.storefront_customer_account_gate(singleton) values(true);
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
('11111111-1111-4111-8111-111111111111','authenticated','authenticated','fixture-customer@example.invalid',now(),now(),now());
create table store_internal.live_order_customer_bindings(
 order_id uuid primary key references public.live_orders(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade
);
create table public.checkout_policy_versions (
 version text primary key check(char_length(version) between 1 and 80),
 policy_snapshot jsonb not null check(jsonb_typeof(policy_snapshot)='object' and policy_snapshot ? 'en' and policy_snapshot ? 'es-MX'),
 active boolean not null default false,
 created_at timestamptz not null default now()
);
create unique index checkout_policy_one_active on public.checkout_policy_versions(active) where active;
insert into public.checkout_policy_versions(version,policy_snapshot,active) values('2026-12-21.prelaunch-v1',$snapshot${"en":{"shipping":"<section id=\"shipping\" class=\"store-policy\" data-policy-view hidden><h2>Shipping &amp; Delivery</h2>\n<p>Once online ordering opens, we aim to process orders within 1–3 business days. Carrier transit time is additional. Shipping costs will be calculated at checkout before payment. Contact us for bulk orders and special shipping requirements. Online checkout is currently closed while shipping is being configured.</p>\n</section>","returns":"<section id=\"returns\" class=\"store-policy\" data-policy-view hidden><h2>Returns &amp; Refunds</h2>\n<p>Returns may be requested within 30 days of delivery. For ordinary returns, products must be unused and in their original condition. Email customer support with your order number before sending anything back.</p>\n<p>If you receive a defective or incorrect product, contact us for a replacement or refund. We cover return shipping for incorrect or defective items when a return is required. If you ordered the wrong item or changed your mind, you are responsible for return shipping. No restocking fee applies.</p>\n<p>Approved refunds will be issued to the original payment method. Your payment provider may require additional time to post the refund.</p>\n</section>","privacy":"<section id=\"privacy\" class=\"store-policy\" data-policy-view hidden><h2>Privacy</h2>\n<p>We use information you provide, such as your name, email, shipping and billing details and order information, to process purchases, fulfill orders, respond to inquiries, prevent fraud and meet recordkeeping obligations. Our website hosting and inventory providers may process technical information necessary to operate the website.</p>\n<p>When checkout opens, payments will be handled by Stripe and shipping details will be shared with shipping service providers and carriers as necessary to quote rates and deliver orders. This website does not directly collect full payment card details. Providers process information under their own applicable privacy terms.</p>\n<p>For questions about your personal information or to request access, correction or deletion where applicable, contact <a style=\"color:#83c8ff;overflow-wrap:anywhere\" href=\"mailto:everdaydealhub@gmail.com\">everdaydealhub@gmail.com</a>. Information may be retained as needed to fulfill orders, resolve disputes and meet legal obligations. This notice will be updated if our data practices change.</p>\n</section>","terms":"<section id=\"terms\" class=\"store-policy\" data-policy-view hidden><h2>Terms of Sale</h2>\n<p>Prices are in US dollars. Applicable sales tax and shipping charges will be shown before payment. Products are subject to availability. Bulk quantity discounts may be available; contact us for a quote.</p>\n<p>Check product dimensions, compatibility and intended use before ordering. Follow equipment manufacturer instructions and applicable safety precautions. Our shipping and return policies above apply to online orders. Nothing in these terms limits rights that cannot lawfully be waived.</p>\n<p>Online checkout is not yet open. Product previews are not an offer to complete an online purchase until ordering is enabled.</p>\n</section>","payment-security":"<section id=\"payment-security\" class=\"store-policy\" data-policy-view hidden><h2>Payment Security</h2><p>When checkout opens, payments will be handled by Stripe and shipping details will be shared with shipping service providers and carriers as necessary to quote rates and deliver orders. This website does not directly collect full payment card details. Providers process information under their own applicable privacy terms.</p></section>"},"es-MX":{"shipping":"<section id=\"shipping\" class=\"store-policy\" data-policy-view hidden><h2>Envío y entrega</h2>\n<p>Cuando abran las compras en línea, procuraremos preparar los pedidos en 1 a 3 días hábiles. El tiempo de tránsito se suma a ese plazo. El costo de envío se calcula antes del pago. Contáctanos para pedidos de mayoreo o envíos especiales. Las compras en línea permanecen cerradas mientras configuramos los envíos.</p>\n</section>","returns":"<section id=\"returns\" class=\"store-policy\" data-policy-view hidden><h2>Devoluciones y reembolsos</h2>\n<p>Puedes solicitar una devolución dentro de los 30 días siguientes a la entrega. Para devoluciones ordinarias, el producto debe estar sin usar y en su estado original. Antes de enviarlo, escribe a atención al cliente e incluye tu número de pedido.</p>\n<p>Si recibes un producto defectuoso o incorrecto, contáctanos para solicitar un reemplazo o reembolso. Cubrimos el envío de devolución de esos artículos cuando sea necesario devolverlos. Si pediste el artículo equivocado o cambiaste de opinión, el envío de devolución corre por tu cuenta. No cobramos cargo por reposición de inventario.</p>\n<p>Los reembolsos aprobados se emiten al método de pago original. Tu proveedor de pagos puede tardar en reflejar el abono.</p>\n</section>","privacy":"<section id=\"privacy\" class=\"store-policy\" data-policy-view hidden><h2>Privacidad</h2>\n<p>Usamos los datos que proporcionas, como nombre, correo, datos de envío y facturación y detalles del pedido, para procesar compras, surtir pedidos, responder consultas, prevenir fraudes y mantener los registros requeridos. Nuestros proveedores de alojamiento e inventario pueden procesar los datos técnicos necesarios para el funcionamiento de la tienda.</p>\n<p>Cuando se habiliten las compras, Stripe procesará los pagos y compartiremos los datos de envío con los proveedores y transportistas para cotizar y entregar pedidos. Este sitio no recopila directamente los datos completos de tu tarjeta. Los proveedores procesan la información según sus propios términos de privacidad.</p>\n<p>Para consultar, corregir o solicitar acceso o eliminación de tus datos personales, cuando proceda, escribe a <a style=\"color:#83c8ff;overflow-wrap:anywhere\" href=\"mailto:everdaydealhub@gmail.com\">everdaydealhub@gmail.com</a>. Podemos conservar información para cumplir pedidos, resolver disputas y atender obligaciones legales. Actualizaremos este aviso si cambian nuestras prácticas.</p>\n</section>","terms":"<section id=\"terms\" class=\"store-policy\" data-policy-view hidden><h2>Condiciones de venta</h2>\n<p>Los precios están en dólares estadounidenses. Los impuestos aplicables y el costo de envío se mostrarán antes del pago. Los productos están sujetos a disponibilidad. Para descuentos por volumen, solicita una cotización.</p>\n<p>Antes de pedir, verifica las medidas, la compatibilidad y el uso previsto. Sigue las instrucciones y precauciones de seguridad del fabricante. Nuestras políticas de envío y devolución se aplican a los pedidos en línea. Estas condiciones no limitan derechos irrenunciables conforme a la ley.</p>\n<p>Las compras en línea aún están cerradas. Las vistas previas de productos no constituyen una oferta de compra en línea hasta que se habiliten los pedidos.</p>\n</section>","payment-security":"<section id=\"payment-security\" class=\"store-policy\" data-policy-view hidden><h2>Seguridad de pagos</h2><p>Cuando se habiliten las compras, Stripe procesará los pagos y compartiremos los datos de envío con los proveedores y transportistas para cotizar y entregar pedidos. Este sitio no recopila directamente los datos completos de tu tarjeta. Los proveedores procesan la información según sus propios términos de privacidad.</p></section>"}}$snapshot$::jsonb,false);
create table public.order_policy_acceptances (
 order_id uuid primary key references public.live_orders(id) on delete restrict,
 policy_version text not null references public.checkout_policy_versions(version) on delete restrict,
 accepted_at timestamptz not null default now(),
 policy_language text not null check(policy_language in ('en','es-MX'))
);
alter table public.checkout_policy_versions enable row level security;
alter table public.order_policy_acceptances enable row level security;
revoke all on public.checkout_policy_versions,public.order_policy_acceptances from public,anon,authenticated,service_role;
grant select on public.checkout_policy_versions to service_role;
grant select,insert on public.order_policy_acceptances to service_role;
-- Disallow changes to archived terms; only an authorized database release may toggle active.
create function store_internal.protect_policy_archive() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' or new.version is distinct from old.version or new.policy_snapshot is distinct from old.policy_snapshot or new.created_at is distinct from old.created_at then raise exception 'Policy versions are immutable'; end if;
 return new;
end $$;
create trigger protect_checkout_policy_archive before update or delete on public.checkout_policy_versions for each row execute function store_internal.protect_policy_archive();
-- Deferred enforcement keeps reservation and acceptance in the SAME transaction,
-- including protection against older trusted checkout callers that omit acceptance.
create function store_internal.require_order_policy_acceptance() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists (select 1 from public.order_policy_acceptances a where a.order_id=new.id) then raise exception 'Checkout policy acceptance is required'; end if;
 return null;
end $$;
revoke all on function store_internal.require_order_policy_acceptance() from public,anon,authenticated;
create constraint trigger live_order_requires_policy_acceptance after insert on public.live_orders deferrable initially deferred for each row execute function store_internal.require_order_policy_acceptance();
create function public.start_live_order_with_policy(p_id uuid,p_quote uuid,p_fingerprint text,p_rate text,p_items jsonb,p_subtotal integer,p_pieces integer,p_expiry timestamptz,p_policy_version text,p_policy_acknowledged boolean,p_policy_language text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_policy_acknowledged is distinct from true or p_policy_language is null or p_policy_language not in ('en','es-MX') then raise exception 'Checkout policy acknowledgment is required'; end if;
 perform 1 from public.checkout_policy_versions where version=p_policy_version and active for share;
 if not found then raise exception 'Current checkout policy version is required'; end if;
 perform public.start_live_order(p_id,p_quote,p_fingerprint,p_rate,p_items,p_subtotal,p_pieces,p_expiry);
 insert into public.order_policy_acceptances(order_id,policy_version,policy_language) values(p_id,p_policy_version,p_policy_language);
end $$;
revoke all on function public.start_live_order_with_policy(uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text) from public,anon,authenticated;
grant execute on function public.start_live_order_with_policy(uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text) to service_role;
create function public.start_live_customer_order(p_id uuid,p_quote uuid,p_fingerprint text,p_rate text,p_items jsonb,p_subtotal integer,p_pieces integer,p_expiry timestamptz,p_policy_version text,p_policy_acknowledged boolean,p_policy_language text,p_customer_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_customer_id is not null then
  if not exists(select 1 from public.storefront_customer_account_gate where singleton and enabled)
    or p_customer_id='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid
    or not exists(select 1 from auth.users where id=p_customer_id and email_confirmed_at is not null and not coalesce(is_anonymous,false)) then
   raise exception 'Verified customer account required';
  end if;
 end if;
 perform public.start_live_order_with_policy(p_id,p_quote,p_fingerprint,p_rate,p_items,p_subtotal,p_pieces,p_expiry,p_policy_version,p_policy_acknowledged,p_policy_language);
 if p_customer_id is not null then insert into store_internal.live_order_customer_bindings(order_id,user_id) values(p_id,p_customer_id); end if;
end $$;
revoke all on function public.start_live_customer_order(uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.start_live_customer_order(uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text,uuid) to service_role;
insert into public.live_shipping_quotes(id,created_at,cart_fingerprint,address,package,rates) values('33333333-3333-4333-8333-333333333333',now(),'fixture','{"country":"US"}','{}','[{"rate_id":"fixture-rate","cents":800,"service":"Ground","carrier":"UPS"}]');
insert into public.live_shipping_quotes(id,created_at,cart_fingerprint,address,package,rates) values('66666666-6666-4666-8666-666666666666',now(),'fixture','{"country":"US"}','{}','[{"rate_id":"fixture-rate","cents":800,"service":"Ground","carrier":"UPS"}]');
do $$begin
begin perform public.start_live_order_with_policy(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'en');raise exception 'inactive accepted';exception when raise_exception then if sqlerrm<>'Current checkout policy version is required' then raise;end if;end;
end$$;
update public.checkout_policy_versions set active=true;
do $$begin
begin perform public.start_live_order_with_policy(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'en');raise exception 'closed allowed';exception when raise_exception then if sqlerrm<>'Checkout closed' then raise;end if;end;
end$$;
update public.live_checkout_gate set enabled=true;
do $$begin
begin perform public.start_live_order_with_policy(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','obsolete',true,'en');raise exception 'old accepted';exception when raise_exception then if sqlerrm<>'Current checkout policy version is required' then raise;end if;end;
begin perform public.start_live_order_with_policy(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',false,'en');raise exception 'unchecked accepted';exception when raise_exception then if sqlerrm<>'Checkout policy acknowledgment is required' then raise;end if;end;
begin perform public.start_live_order(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes');set constraints live_order_requires_policy_acceptance immediate;raise exception 'old caller bypassed';exception when raise_exception then if sqlerrm<>'Checkout policy acceptance is required' then raise;end if;end;
if (select stock from public.fixture_inventory)<>100 or exists(select 1 from public.live_orders) or exists(select 1 from public.live_shipping_quotes where used_order_id is not null) then raise exception 'invalid request changed data';end if;
begin perform public.start_live_customer_order(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'en','11111111-1111-4111-8111-111111111111');raise exception 'account gate ignored';exception when raise_exception then if sqlerrm<>'Verified customer account required' then raise;end if;end;
end$$;
set local role service_role;
select public.start_live_customer_order('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'es-MX',null);
set constraints live_order_requires_policy_acceptance immediate;
do $$begin
begin perform public.start_live_customer_order('77777777-7777-4777-8777-777777777777','33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'en',null);raise exception 'quote reused';exception when raise_exception then if sqlerrm<>'Quote unavailable' then raise;end if;end;
end$$;
reset role;
do $$begin
if (select stock from public.fixture_inventory)<>90 or (select shipping_cents from public.live_orders)<>800 or not exists(select 1 from public.order_policy_acceptances where order_id='44444444-4444-4444-8444-444444444444' and policy_version='2026-12-21.prelaunch-v1' and accepted_at is not null and policy_language='es-MX') then raise exception 'acceptance failed';end if;
begin update public.checkout_policy_versions set policy_snapshot='{"en":{},"es-MX":{}}'; raise exception 'archive editable'; exception when raise_exception then if sqlerrm<>'Policy versions are immutable' then raise;end if;end;
end$$;
update public.storefront_customer_account_gate set enabled=true;
set local role service_role;
set constraints live_order_requires_policy_acceptance deferred;
select public.start_live_customer_order('88888888-8888-4888-8888-888888888888','66666666-6666-4666-8666-666666666666','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'en','11111111-1111-4111-8111-111111111111');
set constraints live_order_requires_policy_acceptance immediate;
reset role;
do $$begin
if (select stock from public.fixture_inventory)<>80 or not exists(select 1 from store_internal.live_order_customer_bindings where order_id='88888888-8888-4888-8888-888888888888' and user_id='11111111-1111-4111-8111-111111111111') then raise exception 'account order binding or inventory failed';end if;
end$$;
set local role authenticated;
do $$begin
begin perform * from public.order_policy_acceptances;raise exception 'private records readable';exception when insufficient_privilege then null;end;
begin perform public.start_live_order_with_policy(gen_random_uuid(),'33333333-3333-4333-8333-333333333333','fixture','fixture-rate','[]',1000,10,now()+interval '35 minutes','2026-12-21.prelaunch-v1',true,'es-MX');raise exception 'allows customer RPC';exception when insufficient_privilege then null;end;
end$$;
reset role;
rollback;
select 'PASS: inactive and stale versions, explicit acknowledgment, closed gate, guest and verified-account paths, account gate/binding, quote reuse prevention, atomic stock/quote/order acceptance, immutable archive, private records and service-role-only RPC' result;