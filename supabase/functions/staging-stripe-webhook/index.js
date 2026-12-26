// Staging-only webhook. Never deploy to the production project or point a live Stripe endpoint here.
// Requires the dashboard test endpoint's STRIPE_TEST_WEBHOOK_SECRET. Signature verification
// happens before any provider or database calls. Only card Checkout Session events are handled.
import {MIXED_MODE,mixedServices,verifyMixedSession} from "../staging-controlled-checkout/mixed-payment.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const POLICY="2026-12-21.prelaunch-v1";
const enc=new TextEncoder();
const reply=(status,message)=>new Response(JSON.stringify({message}),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const equal=(a,b)=>{if(a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0;};
const uuid=s=>typeof s==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
export async function verifyStripeSignature(raw,header,secret,now=Date.now()){
 if(!header||header.length>4096||!secret?.startsWith("whsec_"))return false;
 const pairs=header.split(",").map(v=>v.trim().split("=")),ts=pairs.filter(([k])=>k==="t"),sigs=pairs.filter(([k,v])=>k==="v1"&&/^[a-f0-9]{64}$/.test(v||""));
 if(ts.length!==1||!/^\d{1,12}$/.test(ts[0][1]||"")||!sigs.length)return false;
 const t=Number(ts[0][1]);if(Math.abs(Math.floor(now/1000)-t)>300)return false;
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const digest=Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(ts[0][1]+"."+raw))),n=>n.toString(16).padStart(2,"0")).join("");
 return sigs.some(([,v])=>equal(v,digest));
}
export async function handle(req,env,fetcher=fetch){
 if(env("SUPABASE_URL")!==STAGE||req.method!=="POST")return reply(403,"Not allowed");
 const stripeKey=(env("STRIPE_TEST_SECRET_KEY")||"").trim(),webhookSecret=(env("STRIPE_TEST_WEBHOOK_SECRET")||"").trim();
 if(!/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(stripeKey)||!webhookSecret.startsWith("whsec_"))return reply(503,"Test webhook not configured");
 try{
  const raw=await req.text();if(raw.length>200000||!await verifyStripeSignature(raw,req.headers.get("Stripe-Signature"),webhookSecret))return reply(400,"Invalid signature");
  const event=JSON.parse(raw);
  if(event.livemode!==false||!/^evt_[A-Za-z0-9_]+$/.test(event.id||""))return reply(400,"Test event required");
  if(!["checkout.session.completed","checkout.session.expired"].includes(event.type))return reply(200,"Ignored unrelated event");
  const object=event.data?.object;
  if(object?.livemode!==false||!/^cs_test_[A-Za-z0-9_]+$/.test(object.id||""))return reply(400,"Test session required");
  if(!["guest-test-v1","linked-test-v2",MIXED_MODE].includes(object.metadata?.staging_harness))return reply(200,"Ignored unrelated checkout");
  const r=await fetcher("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(object.id),{headers:{Authorization:"Bearer "+stripeKey},signal:AbortSignal.timeout(12000)});
  if(!r.ok)return reply(503,"Provider verification unavailable");
  const s=await r.json(),mode=s.metadata?.staging_harness;
  if(object.metadata?.staging_harness===MIXED_MODE){
   const id=s.metadata?.staging_order_id,outcome=event.type==="checkout.session.completed"?"paid":"expired";
   if(s.id!==object.id||s.metadata?.staging_harness!==MIXED_MODE||!uuid(id)||id!==object.metadata?.staging_order_id||
    ["staging_harness","staging_order_id","staging_quote_id","staging_paid_rate_id","policy_version","policy_language","shipping_service","test_only","cope_address_locked","staging_auto_mail"].some(k=>s.metadata?.[k]!==object.metadata?.[k])||
    (outcome==="paid"&&(s.status!=="complete"||s.payment_status!=="paid"))||(outcome==="expired"&&(s.status!=="expired"||s.payment_status!=="unpaid")))return reply(409,"Mixed session or event mismatch");
   try{
    const {rpc,stripe}=mixedServices(env,fetcher);
    const c=await rpc("staging_mixed_payment_context",{p_id:id});
    if(c?.bound_session!==s.id||c.hold_session!==s.id||c.session_id!==s.id||!await verifyMixedSession(s,c,stripe,{expired:outcome==="expired"}))return reply(409,"Mixed checkout failed snapshot reconciliation");
    const result=await rpc("staging_mixed_apply_event",{p_event:event.id,p_order:id,p_session:s.id,p_outcome:outcome,p_subtotal:s.amount_subtotal,p_shipping:s.total_details.amount_shipping,p_tax:s.total_details.amount_tax});
    if(![outcome,"duplicate","already settled"].includes(result))return reply(503,"Unexpected mixed settlement state");
    if(c.state!=="terminal"&&await rpc("staging_checkout_attempt_terminal",{p_id:id,p_session:s.id})!==true){
     const current=await rpc("staging_mixed_payment_context",{p_id:id});
     if(current?.state!=="terminal"||current.session_id!==s.id)return reply(503,"Settlement recorded; attempt reconciliation required");
    }
    if(outcome==="paid"){
     const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";
     const sent=await fetcher(STAGE+"/functions/v1/staging-auto-mail",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({action:"dispatch",order_id:id}),signal:AbortSignal.timeout(25000)});
     if(!sent.ok)return reply(503,"Payment settled; mail dispatch requires reconciliation");
     const mail=await sent.json();if(mail.test_only!==true||mail.review>0)return reply(503,"Payment settled; test mail requires review");
    }
    return reply(200,result);
   }catch{return reply(503,"Mixed lifecycle unavailable; retry required");}
  }
  if(s.livemode!==false||s.id!==object.id||s.mode!=="payment"||s.currency!=="usd"||s.metadata?.policy_version!==object.metadata?.policy_version||s.metadata?.policy_version!==POLICY||mode!==object.metadata?.staging_harness||
    !["en","es-MX"].includes(s.metadata?.policy_language)||!Number.isSafeInteger(s.amount_subtotal)||!Number.isSafeInteger(s.amount_total)||!Number.isSafeInteger(s.total_details?.amount_shipping)||s.total_details?.amount_tax!==0||s.total_details?.amount_discount!==0||s.amount_total!==s.amount_subtotal+s.total_details.amount_shipping)
    return reply(409,"Session failed reconciliation");
  const outcome=event.type==="checkout.session.completed"?"paid":"expired";
  if(outcome==="paid"&&(s.status!=="complete"||s.payment_status!=="paid")||outcome==="expired"&&(s.status!=="expired"||s.payment_status!=="unpaid"))return reply(409,"Provider status mismatch");
  if(mode==="guest-test-v1") {
   // Existing probe has no reservation; do not invent or retroactively create an order.
   console.log("Signed staging provider-only webhook verified:",outcome);
   return reply(200,"Verified signed provider-only test event; no linked order");
  }
  const id=s.metadata?.staging_order_id;
  if(mode!=="linked-test-v2"||!uuid(id)||id!==s.client_reference_id||id!==object.metadata?.staging_order_id)return reply(409,"Missing linked staging order");
  const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";
  if(!service)return reply(503,"Staging service configuration unavailable");
  const db=await fetcher(STAGE+"/rest/v1/rpc/staging_test_apply_event",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({p_event:event.id,p_order:id,p_session:s.id,p_outcome:outcome,p_total:s.amount_total}),signal:AbortSignal.timeout(12000)});
  if(!db.ok)return reply(503,"Staging lifecycle unavailable; retry required");
  const result=await db.json();if(![outcome,"duplicate","already settled"].includes(result))return reply(503,"Unexpected settlement state");
  if(outcome==="paid"&&s.metadata?.staging_auto_mail==="true"){
   if(object.metadata?.staging_auto_mail!=="true")return reply(409,"Automatic mail flag mismatch");
   try{
    const sent=await fetcher(STAGE+"/functions/v1/staging-auto-mail",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({action:"dispatch",order_id:id}),signal:AbortSignal.timeout(25000)});
    if(!sent.ok)return reply(503,"Payment settled; mail dispatch requires reconciliation");
   }catch{return reply(503,"Payment settled; mail dispatch unavailable");}
  }
  console.log("Signed linked staging webhook verified:",result);
  return reply(200,result);
 }catch{return reply(400,"Invalid or unverifiable event");}
}
if(typeof Deno!=="undefined")Deno.serve(req=>handle(req,name=>Deno.env.get(name)));
