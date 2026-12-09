create table public.owner_alert_preferences (
    kind text primary key,
    email boolean not null default true,
    phone boolean not null default true
);
insert into public.owner_alert_preferences(kind) values ('question'),('followup'),('review'),('order'),('stock');

create table public.owner_alerts (
    id uuid primary key default gen_random_uuid(),
    kind text not null check (kind in ('question','followup','review','order','stock','test')),
    source_id text not null,
    target_id text not null,
    title text not null,
    message text not null,
    created_at timestamptz not null default now(),
    read_at timestamptz,
    email_status text not null default 'pending',
    phone_status text not null default 'pending',
    email_provider_id text,
    phone_provider_id text,
    lease_until timestamptz,
    unique(kind,source_id)
);
create index owner_alerts_created_idx on public.owner_alerts(created_at desc);
create index owner_alerts_outbox_idx on public.owner_alerts(created_at)
    where email_status='pending' or phone_status='pending';

create table public.owner_alert_worker_config (
    singleton boolean primary key default true check(singleton),
    secret text not null
);
insert into public.owner_alert_worker_config(secret)
values (replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''));

alter table public.owner_alert_preferences enable row level security;
alter table public.owner_alerts enable row level security;
alter table public.owner_alert_worker_config enable row level security;
revoke all on public.owner_alert_preferences, public.owner_alerts, public.owner_alert_worker_config from public,anon,authenticated;
grant select,update on public.owner_alerts to service_role;
grant select on public.owner_alert_worker_config,public.owner_alert_preferences to service_role;
grant select on public.owner_alerts,public.owner_alert_preferences to authenticated;
grant update(read_at) on public.owner_alerts to authenticated;
grant update(email,phone) on public.owner_alert_preferences to authenticated;

create policy "Owner reads alerts" on public.owner_alerts for select to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner marks alerts" on public.owner_alerts for update to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
with check ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner reads alert preferences" on public.owner_alert_preferences for select to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
create policy "Owner updates alert preferences" on public.owner_alert_preferences for update to authenticated
using ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
with check ((select auth.uid())='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);

create function public.enqueue_owner_alert() returns trigger
language plpgsql security definer set search_path='' as $$
declare
    event_kind text := tg_argv[0];
    source text := new.id::text;
    target text := new.id::text;
    heading text;
    detail text;
begin
    case event_kind
      when 'question' then
        heading := case new.kind when 'product' then 'New product question' else 'New technical support request' end;
        detail := 'Review a new customer request.';
      when 'followup' then
        target := new.request_id::text;
        heading := 'New support follow-up';
        detail := 'A customer replied to an existing support request.';
      when 'review' then
        heading := 'New customer review';
        detail := 'A new review is ready for moderation.';
      when 'order' then
        if new.status <> 'paid' then return new; end if;
        if tg_op='UPDATE' and old.status='paid' then return new; end if;
        heading := 'New paid order';
        detail := 'A paid order is ready for review.';
      when 'stock' then
        target := new.sku;
        heading := 'Low stock';
        detail := new.product_name || ': ' || new.quantity || ' remaining (threshold ' || new.threshold || ').';
      else return new;
    end case;
    insert into public.owner_alerts(kind,source_id,target_id,title,message)
    values(event_kind,source,target,heading,detail)
    on conflict(kind,source_id) do nothing;
    return new;
end;
$$;
revoke all on function public.enqueue_owner_alert() from public,anon,authenticated;
create trigger support_owner_alert after insert on public.store_support_requests
for each row execute function public.enqueue_owner_alert('question');
create trigger support_followup_owner_alert after insert on public.store_support_followups
for each row execute function public.enqueue_owner_alert('followup');
create trigger review_owner_alert after insert on public.product_reviews
for each row execute function public.enqueue_owner_alert('review');
create trigger paid_order_owner_alert after insert or update of status on public.live_orders
for each row execute function public.enqueue_owner_alert('order');
create trigger stock_owner_alert after insert on public.low_stock_alerts
for each row execute function public.enqueue_owner_alert('stock');

select cron.schedule('dispatch-copeco-owner-alerts','* * * * *',$cron$
    select net.http_post(
        url:='https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/owner-alert-dispatch',
        headers:=jsonb_build_object('Content-Type','application/json','X-Alert-Worker',(select secret from public.owner_alert_worker_config)),
        body:='{}'::jsonb, timeout_milliseconds:=55000
    )
    where exists(select 1 from public.owner_alerts where (email_status='pending' or phone_status='pending' or email_status='accepted') and (lease_until is null or lease_until<now()));
$cron$);
