-- REVIEW ONLY: staging project bclnypsfhfmsgyoapjxt; never apply to production.
-- Requires the staging owner and order schemas. Does not authorize order writes.
begin;

create function public.staging_owner_orders()
returns table (
 id uuid, user_id uuid, customer_email text, created_at timestamptz, paid_at timestamptz,
 status text, items jsonb, subtotal_cents integer, shipping_cents integer, tax_cents integer,
 refunded_cents integer, tracking_number text, tracking_carrier text, fulfillment_status text,
 tracking_status text, stripe_test_session_id text
)
language plpgsql stable security definer set search_path='' as $$
begin
 if public.staging_owner_authorized() is distinct from true then
  raise exception 'Authorized staging owner with MFA required' using errcode='42501';
 end if;
 return query
 select o.id,o.user_id,o.customer_email,o.created_at,o.paid_at,o.status,o.items,
        o.subtotal_cents,o.shipping_cents,o.tax_cents,o.refunded_cents,o.tracking_number,
        o.tracking_carrier,o.fulfillment_status,o.tracking_status,o.stripe_test_session_id
 from store_internal.staging_orders o order by o.created_at desc;
end $$;
revoke all on function public.staging_owner_orders() from public, anon, authenticated;
grant execute on function public.staging_owner_orders() to authenticated;
commit;
