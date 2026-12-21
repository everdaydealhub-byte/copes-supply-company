const {PGlite}=await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {buildLiveMail,dispatchLiveMail} from "../supabase/functions/_shared/live-transactional-mail.js";
const db=new PGlite();let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++};
const id="00000000-0000-4000-8000-000000000001", id2="00000000-0000-4000-8000-000000000002", claimId="00000000-0000-4000-8000-000000000010",provider="00000000-0000-4000-8000-000000000020";
const scalar=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
const fixture=`create role anon;create role authenticated;create role service_role;create schema private;create schema store_internal;
create table public.live_checkout_gate(enabled boolean);insert into public.live_checkout_gate values(false);
create table public.live_orders(id uuid primary key, status text, inventory_state text, fulfillment_state text, stripe_session_id text, stripe_payment_intent_id text, customer_email text,items jsonb,subtotal_cents int,shipping_cents int,tax_cents int,paid_at timestamptz,shipping_service text,label_service text,label_carrier text,tracking_number text,parcel_labels jsonb default '[]',label_state text,label_refund_status text,label_transaction_id text,shipment_tracking_status text,delivered_at timestamptz,confirmation_status text,shipment_email_status text);
create table public.live_notification_queue(order_id uuid references live_orders(id),kind text check(kind in ('customer_confirmation','owner_push','customer_delivery','customer_review','customer_cancel','customer_refund')),state text default 'pending' check(state in ('pending','sending','sent','review')),available_at timestamptz default now(),attempted_at timestamptz,sent_at timestamptz,primary key(order_id,kind));
grant usage on schema private,store_internal to service_role; grant select,update,insert on public.live_orders,public.live_notification_queue to service_role;
`;
const legacy=`CREATE OR REPLACE FUNCTION private.queue_live_order_notifications()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin if new.status='paid' and old.status is distinct from new.status then insert into public.live_notification_queue(order_id,kind) values(new.id,'customer_confirmation'),(new.id,'owner_push') on conflict do nothing; end if; return new; end $function$;

CREATE OR REPLACE FUNCTION store_internal.queue_store_lifecycle_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status='paid' and new.delivered_at is not null and old.delivered_at is null then
    insert into public.live_notification_queue (order_id,kind,available_at) values
      (new.id,'customer_delivery',now()),(new.id,'customer_review',new.delivered_at+interval '7 days')
    on conflict do nothing;
  end if;
  if new.status in ('expired','cancelled') and old.status is distinct from new.status
    and new.customer_email is not null then
    insert into public.live_notification_queue (order_id,kind) values (new.id,'customer_cancel') on conflict do nothing;
  end if;
  if new.status='refunded' and old.status is distinct from 'refunded' then
    insert into public.live_notification_queue (order_id,kind) values (new.id,'customer_refund') on conflict do nothing;
  end if;
  return new;
end;
$function$;

create trigger queue_live_order_notifications after update of status on public.live_orders for each row execute function private.queue_live_order_notifications();create trigger queue_store_lifecycle_email after update of status,delivered_at on public.live_orders for each row execute function store_internal.queue_store_lifecycle_email();`;
const init=async(order,session)=>db.query("insert into public.live_orders(id,status,inventory_state,fulfillment_state,stripe_session_id,items,subtotal_cents,shipping_cents,tax_cents,label_state,confirmation_status,shipment_email_status) values($1,'pending','reserved','unfulfilled',$2,'[{\"name\":\"Example <product>\",\"quantity\":1,\"unit_cents\":1299}]',1299,656,191,'not_created','not_sent','not_sent')",[order,session]);
const pay=async order=>db.query("update public.live_orders set status='paid',inventory_state='deducted',fulfillment_state='awaiting_shipment',stripe_payment_intent_id='pi_fixture',paid_at=now(),customer_email='fixture@example.invalid' where id=$1",[order]);
const kinds=async order=>scalar("select array_agg(kind order by kind) from public.live_notification_queue where order_id=$1",[order]);
const claim=async order=>scalar("select public.live_transactional_mail_claim($1)",[order]);
const finish=async(order,c,p=provider,e=null)=>scalar("select public.live_transactional_mail_finish($1,$2,$3,$4,$5)",[order,c.kind,c.claim_token,p,e]);
try{
 await db.exec(fixture);await db.exec(legacy);await db.exec(readFileSync(new URL("live-transactional-mail.REVIEW.sql",import.meta.url),"utf8"));
 eq(await scalar("select relrowsecurity from pg_class where oid='public.live_notification_queue'::regclass"),true);
 for(const role of ["anon","authenticated"]) {eq(await scalar("select has_function_privilege($1,'public.live_transactional_mail_claim(uuid)','execute')",[role]),false);eq(await scalar("select has_table_privilege($1,'public.live_notification_queue','select')",[role]),false);}
 eq(await scalar("select has_function_privilege('service_role','public.live_transactional_mail_claim(uuid)','execute')"),true);
 await init(id,"cs_live_fixture");await init(id2,"cs_test_fixture");eq(await kinds(id),null);
 await pay(id);await pay(id2);eq(await kinds(id),["customer_confirmation","customer_receipt","owner_push"]);eq(await kinds(id2),["customer_confirmation","owner_push"]);eq(await claim(id2),null);
 await db.query("update public.live_orders set status='paid' where id=$1",[id]);eq(await kinds(id),["customer_confirmation","customer_receipt","owner_push"]);
 const c=await claim(id);eq(c.kind,"customer_confirmation");eq(c.snapshot.email,"fixture@example.invalid");eq(c.snapshot.order_id,id);
 const next=await claim(id);eq(next.kind,"customer_receipt");eq(await claim(id),null);
 eq(await finish(id,{...c,claim_token:claimId}),false);eq(await finish(id,c),true);eq(await finish(id,c),false);
 eq(await finish(id,next,null,"uncertain"),true);eq(await claim(id),null);eq(await scalar("select count(*)::int from public.live_notification_queue where state='review'"),2);
 await db.query("update public.live_orders set label_state='created',label_transaction_id=$2,label_carrier='UPS',label_service='UPS Ground',tracking_number='TRACKING123' where id=$1",[id,"a".repeat(32)]);
 const label=await claim(id);eq(label.kind,"customer_label");eq(label.snapshot.tracking_number,"TRACKING123");eq(await finish(id,label,"00000000-0000-4000-8000-000000000021"),true);
 await db.query("update public.live_orders set label_state='created' where id=$1",[id]);eq(await claim(id),null);
 await db.query("update public.live_orders set fulfillment_state='shipped' where id=$1",[id]);const shipped=await claim(id);eq(shipped.kind,"customer_shipment");eq(await finish(id,shipped,"00000000-0000-4000-8000-000000000022"),true);
 eq(await scalar("select shipment_email_status from public.live_orders where id=$1",[id]),"sent");
 await db.query("update public.live_orders set shipment_tracking_status='TRANSIT' where id=$1",[id]);const tr=await claim(id);eq(tr.kind,"customer_transit");eq(await finish(id,tr,"00000000-0000-4000-8000-000000000023"),true);
 await db.query("update public.live_orders set shipment_tracking_status='TRANSIT' where id=$1",[id]);eq(await claim(id),null);
 await db.query("update public.live_orders set shipment_tracking_status='DELIVERED',delivered_at=now() where id=$1",[id]);const delivery=await claim(id);eq(delivery.kind,"customer_delivery");eq(await finish(id,delivery,"00000000-0000-4000-8000-000000000024"),true);eq(await claim(id),null);
 eq(await scalar("select count(*)::int from public.live_notification_queue where provider_id is not null"),5);
 eq(await scalar("select count(*)::int from public.live_notification_queue where kind='customer_review' and available_at>now()"),1);
 const mail=buildLiveMail("customer_label",label.snapshot,id);eq(mail.to,["fixture@example.invalid"]);eq(mail.text.includes("does not mean the carrier"),true);eq(mail.html.includes("&lt;product&gt;"),true);eq(mail.html.includes("ups.com/track"),true);
 assert.throws(()=>buildLiveMail("customer_receipt",{...label.snapshot,email:"bad"},id));checks++;
 const h={apikey:"fake-key",Authorization:"Bearer fake-key"};const base="https://qpaygnrzcwtrcbumfhvi.supabase.co";
 const calls=[];let n=0;const fetcher=async(url,o)=>{calls.push({url,body:JSON.parse(o.body),headers:o.headers});if(url.endsWith("_claim"))return Response.json(n++===0?{kind:"customer_confirmation",claim_token:claimId,snapshot:c.snapshot}:null);if(url==="https://api.resend.com/emails")return Response.json({id:provider});if(url.endsWith("_finish"))return Response.json(true);throw Error()};
 eq(await dispatchLiveMail(base,h,id,{resendKey:"re_mock",fetcher}),{sent:1,review:0,configured:true});
 eq(calls.filter(x=>x.url==="https://api.resend.com/emails").length,1);
 eq(calls.find(x=>x.url==="https://api.resend.com/emails").headers["Idempotency-Key"],"copes-live-mail-v1-"+id+"-customer_confirmation");
 eq(await dispatchLiveMail(base,h,id,{resendKey:"",fetcher}),{sent:0,review:0,configured:false});
 await assert.rejects(dispatchLiveMail("https://bclnypsfhfmsgyoapjxt.supabase.co",h,id,{resendKey:"re_mock",fetcher}));checks++;
 console.log("PASSED "+checks+" SQL, queue, worker and permission assertions");
}finally{await db.close()}
