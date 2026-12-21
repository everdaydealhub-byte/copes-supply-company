-- STAGING ONLY: cope-webhook-staging; never apply to production.
-- Pre-change state: zero Auth users, zero storage objects, only existing empty category-picture table.
begin;
create schema if not exists store_internal;
revoke all on schema store_internal from public,anon,authenticated;
grant usage on schema store_internal to service_role;
create table public.products (
 id uuid primary key, sku text not null unique, name text not null, category text not null,
 description text not null, price numeric(10,2) not null check(price>0), image_url text,
 out_of_stock boolean not null default false, active boolean not null default true,
 created_at timestamptz not null default now()
);
insert into public.products(id,sku,name,category,description,price,image_url,out_of_stock,active) values
('00000000-0000-4000-8000-000000000001','jp-100','Joint Protectors 100 pack','joint protectors','concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.',12.99,'/staging-assets/product-1.jpg',false,true),
('00000000-0000-4000-8000-000000000002','jp- 50','joint protectors 50 pack','joint protectors','concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.',7.99,null,false,true),
('00000000-0000-4000-8000-000000000003','jp-150','joint protectors 150 pack','joint protectors','concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.',17.99,null,false,true),
('00000000-0000-4000-8000-000000000004','jp-500','Bulk concrete joint protectors – $0.10 each. Minimum purchase of 500 pieces ($50.00 before tax). Order any quantity of 500 pieces or more.','joint protectors','concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.',0.1,null,false,true),
('00000000-0000-4000-8000-000000000005','sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting','chop saw blade','chop saw blade','diablo metal cutting wheel',9.99,'/staging-assets/product-2.jpg',false,true),
('00000000-0000-4000-8000-000000000006','jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99','joint protectors  – $0.9 each. Minimum purchase of 1000 pieces  ($89.99 before tax).  Order any quantity of 1000 pieces or more.','joint protectors','concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.',89.99,null,false,true),
('00000000-0000-4000-8000-000000000007','jp-200','Joint Protectors 200 Pack','Joint Protectors','200-count concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.',22.93,null,false,true),
('00000000-0000-4000-8000-000000000008','jp-300','Joint Protectors 300 Pack','Joint Protectors','300-count concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Ideal for concrete contractors and larger commercial projects. Packaged in convenient resealable zipper bags for easy jobsite storage and handling.',29.99,null,false,true);
alter table public.products enable row level security;
revoke all on public.products from public,anon,authenticated;
grant select on public.products to anon,authenticated;
create policy "Sample catalog visible" on public.products for select to anon,authenticated using(active);
create function public.storefront_inventory_status() returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(id::text,not out_of_stock),'{}'::jsonb) from public.products where active;
$$;
create function public.storefront_cart_available(p_items jsonb) returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>40 then return false;end if;
 return not exists(select 1 from jsonb_to_recordset(p_items) x(sku text,quantity int) left join public.products p on p.sku=x.sku and p.active where p.sku is null or p.out_of_stock or x.quantity is null or x.quantity not between 1 and 100000);
exception when others then return false;
end $$;
revoke all on function public.storefront_inventory_status(),public.storefront_cart_available(jsonb) from public,anon,authenticated;
grant execute on function public.storefront_inventory_status(),public.storefront_cart_available(jsonb) to anon,authenticated;

create table public.staging_customer_access(user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.staging_customer_access enable row level security;
revoke all on public.staging_customer_access from public,anon,authenticated;
grant select on public.staging_customer_access to authenticated;
grant select,insert,delete on public.staging_customer_access to service_role;
create policy "Invited tester may see own access" on public.staging_customer_access for select to authenticated using(user_id=(select auth.uid()));

create table store_internal.staging_orders(
 id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), customer_email text not null check(length(customer_email)<=254 and customer_email like '%@%'),
 created_at timestamptz not null default now(), paid_at timestamptz, status text not null check(status in ('pending','paid','expired','cancelled','refunded','review')),
 items jsonb not null check(jsonb_typeof(items)='array' and octet_length(items::text)<=40000),
 subtotal_cents integer not null check(subtotal_cents>=0), shipping_cents integer not null check(shipping_cents>=0),tax_cents integer not null default 0 check(tax_cents>=0),
 refunded_cents integer not null default 0 check(refunded_cents>=0),tracking_number text check(length(tracking_number)<=120),tracking_carrier text check(tracking_carrier in ('UPS','USPS')),
 fulfillment_status text not null default 'unfulfilled', tracking_status text, stripe_test_session_id text unique check(stripe_test_session_id is null or stripe_test_session_id like 'cs_test_%')
);
alter table store_internal.staging_orders enable row level security;
revoke all on store_internal.staging_orders from public,anon,authenticated;
grant select,insert,update on store_internal.staging_orders to service_role;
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
 order_id uuid primary key references store_internal.staging_orders(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null,
 status text not null check(char_length(status) between 1 and 40),
 items jsonb not null check(jsonb_typeof(items)='array' and octet_length(items::text)<=40000),
 subtotal_cents integer not null check(subtotal_cents>=0),
 total_cents integer check(total_cents>=0),
 tracking_number text check(char_length(tracking_number)<=120),
 tracking_carrier text check(char_length(tracking_carrier)<=30)
);
create index customer_order_summaries_user_date on public.customer_order_summaries(user_id,created_at desc);
do $$
declare t text; predicate text := 'user_id=(select auth.uid()) and exists (select 1 from public.staging_customer_access a where a.user_id=(select auth.uid())) and coalesce(((select auth.jwt())->>''is_anonymous'')::boolean,false)=false and (select enabled from public.storefront_customer_account_gate where singleton) is true';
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
alter table public.customer_order_summaries add column shipping_cents integer not null default 0 check(shipping_cents>=0),add column tax_cents integer not null default 0 check(tax_cents>=0),add column refunded_cents integer not null default 0 check(refunded_cents>=0),add column paid_at timestamptz,add column fulfillment_status text not null default 'unfulfilled',add column tracking_status text;
update public.storefront_customer_account_gate set enabled=true where singleton;
create table store_internal.staging_policy_versions(version text primary key,policy_snapshot jsonb not null,active boolean not null default false);
create unique index staging_policy_active on store_internal.staging_policy_versions(active) where active;
insert into store_internal.staging_policy_versions(version,policy_snapshot,active) values('2026-12-21.prelaunch-v1',$snapshot${"en":{"shipping":"<section id=\"shipping\" class=\"store-policy\" data-policy-view hidden><h2>Shipping &amp; Delivery</h2>\n<p>Once online ordering opens, we aim to process orders within 1–3 business days. Carrier transit time is additional. Shipping costs will be calculated at checkout before payment. Contact us for bulk orders and special shipping requirements. Online checkout is currently closed while shipping is being configured.</p>\n</section>","returns":"<section id=\"returns\" class=\"store-policy\" data-policy-view hidden><h2>Returns &amp; Refunds</h2>\n<p>Returns may be requested within 30 days of delivery. For ordinary returns, products must be unused and in their original condition. Email customer support with your order number before sending anything back.</p>\n<p>If you receive a defective or incorrect product, contact us for a replacement or refund. We cover return shipping for incorrect or defective items when a return is required. If you ordered the wrong item or changed your mind, you are responsible for return shipping. No restocking fee applies.</p>\n<p>Approved refunds will be issued to the original payment method. Your payment provider may require additional time to post the refund.</p>\n</section>","privacy":"<section id=\"privacy\" class=\"store-policy\" data-policy-view hidden><h2>Privacy</h2>\n<p>We use information you provide, such as your name, email, shipping and billing details and order information, to process purchases, fulfill orders, respond to inquiries, prevent fraud and meet recordkeeping obligations. Our website hosting and inventory providers may process technical information necessary to operate the website.</p>\n<p>When checkout opens, payments will be handled by Stripe and shipping details will be shared with shipping service providers and carriers as necessary to quote rates and deliver orders. This website does not directly collect full payment card details. Providers process information under their own applicable privacy terms.</p>\n<p>For questions about your personal information or to request access, correction or deletion where applicable, contact <a style=\"color:#83c8ff;overflow-wrap:anywhere\" href=\"mailto:everdaydealhub@gmail.com\">everdaydealhub@gmail.com</a>. Information may be retained as needed to fulfill orders, resolve disputes and meet legal obligations. This notice will be updated if our data practices change.</p>\n</section>","terms":"<section id=\"terms\" class=\"store-policy\" data-policy-view hidden><h2>Terms of Sale</h2>\n<p>Prices are in US dollars. Applicable sales tax and shipping charges will be shown before payment. Products are subject to availability. Bulk quantity discounts may be available; contact us for a quote.</p>\n<p>Check product dimensions, compatibility and intended use before ordering. Follow equipment manufacturer instructions and applicable safety precautions. Our shipping and return policies above apply to online orders. Nothing in these terms limits rights that cannot lawfully be waived.</p>\n<p>Online checkout is not yet open. Product previews are not an offer to complete an online purchase until ordering is enabled.</p>\n</section>","payment-security":"<section id=\"payment-security\" class=\"store-policy\" data-policy-view hidden><h2>Payment Security</h2><p>When checkout opens, payments will be handled by Stripe and shipping details will be shared with shipping service providers and carriers as necessary to quote rates and deliver orders. This website does not directly collect full payment card details. Providers process information under their own applicable privacy terms.</p></section>"},"es-MX":{"shipping":"<section id=\"shipping\" class=\"store-policy\" data-policy-view hidden><h2>Envío y entrega</h2>\n<p>Cuando abran las compras en línea, procuraremos preparar los pedidos en 1 a 3 días hábiles. El tiempo de tránsito se suma a ese plazo. El costo de envío se calcula antes del pago. Contáctanos para pedidos de mayoreo o envíos especiales. Las compras en línea permanecen cerradas mientras configuramos los envíos.</p>\n</section>","returns":"<section id=\"returns\" class=\"store-policy\" data-policy-view hidden><h2>Devoluciones y reembolsos</h2>\n<p>Puedes solicitar una devolución dentro de los 30 días siguientes a la entrega. Para devoluciones ordinarias, el producto debe estar sin usar y en su estado original. Antes de enviarlo, escribe a atención al cliente e incluye tu número de pedido.</p>\n<p>Si recibes un producto defectuoso o incorrecto, contáctanos para solicitar un reemplazo o reembolso. Cubrimos el envío de devolución de esos artículos cuando sea necesario devolverlos. Si pediste el artículo equivocado o cambiaste de opinión, el envío de devolución corre por tu cuenta. No cobramos cargo por reposición de inventario.</p>\n<p>Los reembolsos aprobados se emiten al método de pago original. Tu proveedor de pagos puede tardar en reflejar el abono.</p>\n</section>","privacy":"<section id=\"privacy\" class=\"store-policy\" data-policy-view hidden><h2>Privacidad</h2>\n<p>Usamos los datos que proporcionas, como nombre, correo, datos de envío y facturación y detalles del pedido, para procesar compras, surtir pedidos, responder consultas, prevenir fraudes y mantener los registros requeridos. Nuestros proveedores de alojamiento e inventario pueden procesar los datos técnicos necesarios para el funcionamiento de la tienda.</p>\n<p>Cuando se habiliten las compras, Stripe procesará los pagos y compartiremos los datos de envío con los proveedores y transportistas para cotizar y entregar pedidos. Este sitio no recopila directamente los datos completos de tu tarjeta. Los proveedores procesan la información según sus propios términos de privacidad.</p>\n<p>Para consultar, corregir o solicitar acceso o eliminación de tus datos personales, cuando proceda, escribe a <a style=\"color:#83c8ff;overflow-wrap:anywhere\" href=\"mailto:everdaydealhub@gmail.com\">everdaydealhub@gmail.com</a>. Podemos conservar información para cumplir pedidos, resolver disputas y atender obligaciones legales. Actualizaremos este aviso si cambian nuestras prácticas.</p>\n</section>","terms":"<section id=\"terms\" class=\"store-policy\" data-policy-view hidden><h2>Condiciones de venta</h2>\n<p>Los precios están en dólares estadounidenses. Los impuestos aplicables y el costo de envío se mostrarán antes del pago. Los productos están sujetos a disponibilidad. Para descuentos por volumen, solicita una cotización.</p>\n<p>Antes de pedir, verifica las medidas, la compatibilidad y el uso previsto. Sigue las instrucciones y precauciones de seguridad del fabricante. Nuestras políticas de envío y devolución se aplican a los pedidos en línea. Estas condiciones no limitan derechos irrenunciables conforme a la ley.</p>\n<p>Las compras en línea aún están cerradas. Las vistas previas de productos no constituyen una oferta de compra en línea hasta que se habiliten los pedidos.</p>\n</section>","payment-security":"<section id=\"payment-security\" class=\"store-policy\" data-policy-view hidden><h2>Seguridad de pagos</h2><p>Cuando se habiliten las compras, Stripe procesará los pagos y compartiremos los datos de envío con los proveedores y transportistas para cotizar y entregar pedidos. Este sitio no recopila directamente los datos completos de tu tarjeta. Los proveedores procesan la información según sus propios términos de privacidad.</p></section>"}}$snapshot$::jsonb,true);
create table store_internal.staging_policy_acceptances(order_id uuid primary key references store_internal.staging_orders(id) on delete restrict,policy_version text not null references store_internal.staging_policy_versions(version),policy_language text not null check(policy_language in ('en','es-MX')),accepted_at timestamptz not null default now());
create table store_internal.staging_notification_outbox(order_id uuid references store_internal.staging_orders(id) on delete restrict,kind text check(kind in('confirmation','tracking')),recipient text not null,created_at timestamptz not null default now(),primary key(order_id,kind));
alter table store_internal.staging_policy_versions enable row level security;
alter table store_internal.staging_policy_acceptances enable row level security;
alter table store_internal.staging_notification_outbox enable row level security;
revoke all on store_internal.staging_policy_versions,store_internal.staging_policy_acceptances,store_internal.staging_notification_outbox from public,anon,authenticated;
grant select on store_internal.staging_policy_versions to service_role;
grant select,insert on store_internal.staging_policy_acceptances,store_internal.staging_notification_outbox to service_role;
create function store_internal.staging_project_order() returns trigger language plpgsql security invoker set search_path='' as $$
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
end $$;
revoke all on function store_internal.staging_project_order() from public,anon,authenticated;
create trigger staging_order_projection after insert or update on store_internal.staging_orders for each row execute function store_internal.staging_project_order();
create function store_internal.staging_require_policy() returns trigger language plpgsql security invoker set search_path='' as $$
begin if not exists(select 1 from store_internal.staging_policy_acceptances a where a.order_id=new.id) then raise exception 'Policy acknowledgment required';end if;return null;end $$;
revoke all on function store_internal.staging_require_policy() from public,anon,authenticated;
create constraint trigger staging_order_requires_policy after insert on store_internal.staging_orders deferrable initially deferred for each row execute function store_internal.staging_require_policy();
-- The function is private, not a public checkout endpoint. Service-only integration tests invoke it.
create function store_internal.stage_create_order(p_id uuid,p_user uuid,p_email text,p_items jsonb,p_subtotal int,p_shipping int,p_policy_version text,p_policy_ack boolean,p_language text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_policy_ack is distinct from true or p_language not in ('en','es-MX') or p_language is null then raise exception 'Policy acknowledgment required';end if;
 if not exists(select 1 from store_internal.staging_policy_versions where active and version=p_policy_version) then raise exception 'Current policy version required';end if;
 if p_user is not null and not exists(select 1 from public.staging_customer_access where user_id=p_user) then raise exception 'Unknown staging customer';end if;
 insert into store_internal.staging_orders(id,user_id,customer_email,status,items,subtotal_cents,shipping_cents) values(p_id,p_user,p_email,'pending',p_items,p_subtotal,p_shipping);
 insert into store_internal.staging_policy_acceptances(order_id,policy_version,policy_language) values(p_id,p_policy_version,p_language);
end $$;
revoke all on function store_internal.stage_create_order(uuid,uuid,text,jsonb,int,int,text,boolean,text) from public,anon,authenticated;
grant execute on function store_internal.stage_create_order(uuid,uuid,text,jsonb,int,int,text,boolean,text) to service_role;
commit;