-- Review-only candidate, not deployed: retain production gate closed and all existing security/stock.
begin;
do $$ begin
 if to_regclass('public.live_orders') is null or to_regclass('store_internal.staging_orders') is not null then raise exception 'Wrong project'; end if;
 if exists(select 1 from public.live_checkout_gate where enabled) or exists(select 1 from public.live_orders) then raise exception 'Checkout must be closed and orders absent for this release'; end if;
end $$;
-- Production candidate; keep account gate false until explicit approval.
-- Explicitly separate customer data from all existing owner tables and permissions.
create table public.storefront_customer_account_gate (
 singleton boolean primary key default true check (singleton),
 enabled boolean not null default false
);
insert into public.storefront_customer_account_gate(singleton) values(true);
alter table public.storefront_customer_account_gate enable row level security;
revoke all on public.storefront_customer_account_gate from public, anon, authenticated;
grant select on public.storefront_customer_account_gate to anon, authenticated;
create policy "Account readiness is public" on public.storefront_customer_account_gate for select to anon, authenticated using(true);

create table public.customer_cart_items (
 user_id uuid not null references auth.users(id) on delete cascade,
 sku text not null references public.products(sku) on update cascade on delete cascade,
 quantity integer not null check (quantity between 1 and 100000),
 primary key(user_id,sku)
);
create table public.customer_favorites (
 user_id uuid not null references auth.users(id) on delete cascade,
 sku text not null references public.products(sku) on update cascade on delete cascade,
 primary key(user_id,sku)
);
create table public.customer_shipping_addresses (
 user_id uuid not null references auth.users(id) on delete cascade,
 slot smallint not null check (slot between 1 and 5),
 name text not null check (char_length(btrim(name)) between 1 and 100),
 line1 text not null check (char_length(btrim(line1)) between 1 and 150),
 line2 text not null default '' check (char_length(line2)<=100),
 city text not null check (char_length(btrim(city)) between 1 and 100),
 state text not null check (state in ('AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC')),
 postal_code text not null check (postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
 country text not null default 'US' check(country='US'),
 primary key(user_id,slot)
);
-- A sanitized customer-only order projection. Trusted checkout/fulfillment writes this later;
-- no grants on existing live_orders are changed and no email-based linking is permitted.
create table public.customer_order_summaries (
 order_id uuid primary key references public.live_orders(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null,
 status text not null check(char_length(status) between 1 and 40),
 items jsonb not null check(jsonb_typeof(items)='array' and octet_length(items::text)<=40000),
 subtotal_cents integer not null check(subtotal_cents>=0),
 total_cents integer check(total_cents>=0),
 tracking_number text check(char_length(tracking_number)<=120),
 tracking_carrier text check(char_length(tracking_carrier)<=30),
 shipping_cents integer not null check(shipping_cents>=0), tax_cents integer not null check(tax_cents>=0), refunded_cents integer not null default 0 check(refunded_cents>=0), paid_at timestamptz, fulfillment_status text, tracking_status text
);
create index customer_order_summaries_user_date on public.customer_order_summaries(user_id,created_at desc);
do $$
declare t text; predicate text := 'user_id=(select auth.uid()) and (select auth.uid()) is distinct from ''a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4''::uuid and coalesce(((select auth.jwt())->>''is_anonymous'')::boolean,false)=false and (select enabled from public.storefront_customer_account_gate where singleton) is true';
begin
 foreach t in array array['customer_cart_items','customer_favorites','customer_shipping_addresses','customer_order_summaries'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public, anon, authenticated',t);
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy "Customer reads own records" on public.%I for select to authenticated using (%s)',t,predicate);
   if t <> 'customer_order_summaries' then
     execute format('grant insert, update, delete on public.%I to authenticated',t);
     execute format('create policy "Customer inserts own records" on public.%I for insert to authenticated with check (%s)',t,predicate);
     execute format('create policy "Customer changes own records" on public.%I for update to authenticated using (%s) with check (%s)',t,predicate,predicate);
     execute format('create policy "Customer removes own records" on public.%I for delete to authenticated using (%s)',t,predicate);
   end if;
 end loop;
end $$;
grant select, insert, update, delete on public.customer_order_summaries to service_role;
-- REVIEW ONLY. No production migration or change to checkout gate.
create schema if not exists store_internal;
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
-- Bind accounts using authenticated UUID, not email matching or browser supplied identities.
create table store_internal.live_order_customer_bindings (
 order_id uuid primary key references public.live_orders(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade
);
alter table store_internal.live_order_customer_bindings enable row level security;
revoke all on store_internal.live_order_customer_bindings from public,anon,authenticated;
-- Project only purchased line items and customer-visible totals/tracking. Never expose payment IDs,
-- private shipping details, label URLs, internal costs, or another account's records.
create function store_internal.project_live_customer_order() returns trigger
language plpgsql security definer set search_path='' as $$
declare owner_user uuid; sanitized jsonb;
begin
 if new.paid_at is null then return new; end if;
 select b.user_id into owner_user from store_internal.live_order_customer_bindings b where b.order_id=new.id;
 if owner_user is null then return new; end if;
 select coalesce(jsonb_agg(jsonb_build_object('sku',e->>'sku','name',e->>'name','quantity',e->'quantity','unit_cents',e->'unit_cents','pieces_per_pack',e->'pieces_per_pack')),'[]'::jsonb)
 into sanitized from jsonb_array_elements(new.items) e;
 insert into public.customer_order_summaries(order_id,user_id,created_at,paid_at,status,items,subtotal_cents,total_cents,shipping_cents,tax_cents,refunded_cents,fulfillment_status,tracking_status,tracking_number,tracking_carrier)
 values(new.id,owner_user,new.created_at,new.paid_at,new.status,sanitized,new.subtotal_cents,new.subtotal_cents+new.shipping_cents+coalesce(new.tax_cents,0),new.shipping_cents,coalesce(new.tax_cents,0),coalesce(new.refunded_cents,0),new.fulfillment_state,new.shipment_tracking_status,new.tracking_number,new.label_carrier)
 on conflict(order_id) do update set status=excluded.status,paid_at=excluded.paid_at,items=excluded.items,subtotal_cents=excluded.subtotal_cents,total_cents=excluded.total_cents,shipping_cents=excluded.shipping_cents,tax_cents=excluded.tax_cents,refunded_cents=excluded.refunded_cents,fulfillment_status=excluded.fulfillment_status,tracking_status=excluded.tracking_status,tracking_number=excluded.tracking_number,tracking_carrier=excluded.tracking_carrier
 where public.customer_order_summaries.user_id=excluded.user_id;
 return new;
end $$;
revoke all on function store_internal.project_live_customer_order() from public,anon,authenticated;
create trigger project_live_customer_order after update on public.live_orders for each row execute function store_internal.project_live_customer_order();
create function public.start_live_customer_order(p_id uuid,p_quote uuid,p_fingerprint text,p_rate text,p_items jsonb,p_subtotal integer,p_pieces integer,p_expiry timestamptz,p_policy_version text,p_policy_acknowledged boolean,p_policy_language text,p_customer_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_customer_id is not null then
  if not exists(select 1 from public.storefront_customer_account_gate where singleton and enabled) or p_customer_id='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid or not exists(select 1 from auth.users where id=p_customer_id and email_confirmed_at is not null and not coalesce(is_anonymous,false)) then
   raise exception 'Verified customer account required';
  end if;
 end if;
 perform public.start_live_order_with_policy(p_id,p_quote,p_fingerprint,p_rate,p_items,p_subtotal,p_pieces,p_expiry,p_policy_version,p_policy_acknowledged,p_policy_language);
 if p_customer_id is not null then insert into store_internal.live_order_customer_bindings(order_id,user_id) values(p_id,p_customer_id); end if;
end $$;
revoke all on function public.start_live_customer_order(uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.start_live_customer_order(uuid,uuid,text,text,jsonb,integer,integer,timestamptz,text,boolean,text,uuid) to service_role;
commit;
