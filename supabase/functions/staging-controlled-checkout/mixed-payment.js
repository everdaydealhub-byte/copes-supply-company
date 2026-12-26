// Staging-only mixed payment creation and reconciliation. Never issue a URL
// before the server-side reservation, immutable session form and bind succeed.
import {buildQuotedCustomer,buildLockedSession,sameQuoteAddress} from "../staging-locked-checkout/locked-checkout.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co",ORIGIN="https://staging-preview.copes-supply-company.pages.dev";
const POLICY="2026-12-21.prelaunch-v1";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION=/^cs_test_[A-Za-z0-9_]+$/;
const CUSTOMER=/^cus_[A-Za-z0-9]+$/;
export const MIXED_MODE="mixed-test-v1";
export class MixedPaymentError extends Error {
 constructor(message,status=409){super(message);this.status=status;}
}
const blocked=()=>new MixedPaymentError("Test checkout requires reconciliation. Do not start a new attempt.");
const integer=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
export function mixedServices(env,fetcher=fetch){
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"",key=(env("STRIPE_TEST_SECRET_KEY")||"").trim();
 if(env("SUPABASE_URL")!==STAGE||!service||!/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(key))throw new MixedPaymentError("Test payment is not configured.",503);
 const rpc=async(name,body)=>{
  const r=await fetcher(STAGE+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw blocked();
  return await r.json();
 };
 const stripe=async(path,form=null,idempotency=null)=>{
  const r=await fetcher("https://api.stripe.com/v1/"+path,{method:form===null?"GET":"POST",headers:{Authorization:"Bearer "+key,...(form===null?{}:{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":idempotency})},...(form===null?{}:{body:form.toString()}),signal:AbortSignal.timeout(17000)});
  if(!r.ok)throw blocked();
  const d=await r.json();if(d.livemode!==false&&!(d.object==="list"&&Array.isArray(d.data)))throw blocked();return d;
 };
 return {rpc,stripe};
}
function validContext(c,order,quote,rate,fingerprint){
 return c&&c.order_id===order&&c.quote_id===quote&&c.cart_fingerprint===fingerprint&&c.rate?.rate_id===rate;
}
function lineKeys(items){
 return items.map(i=>JSON.stringify([i.quantity,i.unit_cents, "TEST ONLY — "+i.name])).sort();
}
// Reconcile the actual provider customer and all line items, not merely a
// total. Expired sessions may have incomplete tax; paid/open must be complete.
export async function verifyMixedSession(session,context,stripe,{expired=false}={}){
 if(!context||typeof context.checkout_params!=="string"||!Array.isArray(context.items)||!context.items.length||context.items.length>40)return false;
 const f=new URLSearchParams(context.checkout_params),m=session?.metadata||{},order=context.order_id;
 if(session?.livemode!==false||!SESSION.test(session.id||"")||session.client_reference_id!==order||session.mode!=="payment"||session.currency!=="usd"||
  m.staging_harness!==MIXED_MODE||m.staging_order_id!==order||m.staging_quote_id!==context.quote_id||m.staging_paid_rate_id!==context.rate?.rate_id||
  m.policy_version!==POLICY||!["en","es-MX"].includes(m.policy_language)||m.test_only!=="true"||m.cope_address_locked!=="true"||m.staging_auto_mail!=="true"||
  ["staging_harness","staging_order_id","staging_quote_id","staging_paid_rate_id","policy_version","policy_language","test_only","cope_address_locked","shipping_service","staging_auto_mail"].some(k=>f.get("metadata["+k+"]")!==m[k])||
  !CUSTOMER.test(session.customer||"")||session.customer!==f.get("customer")||session.shipping_address_collection!==null||
  session.amount_subtotal!==context.subtotal_cents||session.total_details?.amount_shipping!==context.shipping_cents||
  !integer(session.total_details?.amount_tax)||session.total_details?.amount_discount!==0||
  session.amount_total!==context.subtotal_cents+context.shipping_cents+session.total_details.amount_tax||
  session.automatic_tax?.enabled!==true||(!expired&&session.automatic_tax?.status!=="complete"))return false;
 const customer=await stripe("customers/"+encodeURIComponent(session.customer));
 if(customer.id!==session.customer||customer.metadata?.cope_order_id!==order||!sameQuoteAddress(customer.shipping?.address,context.address))return false;
 const list=await stripe("checkout/sessions/"+encodeURIComponent(session.id)+"/line_items?limit=100");
 if(list.has_more!==false||!Array.isArray(list.data)||list.data.length!==context.items.length)return false;
 const got=list.data.map(i=>{
  if(!integer(i.quantity,1)||!integer(i.price?.unit_amount,1)||i.currency!=="usd"||i.price?.currency!=="usd"||i.price?.tax_behavior!=="exclusive"||typeof i.description!=="string"||i.amount_subtotal!==i.quantity*i.price.unit_amount||i.amount_discount!==0)return null;
  return JSON.stringify([i.quantity,i.price.unit_amount,i.description]);
 }).sort();
 return !got.includes(null)&&JSON.stringify(got)===JSON.stringify(lineKeys(context.items));
}
function readyUrl(session){
 try{const u=new URL(session.url);return u.origin==="https://checkout.stripe.com"&&!u.username&&!u.password&&u.pathname.includes(session.id);}catch{return false;}
}
export async function createMixedCheckout(input,actor,env,fetcher=fetch){
 if(env("STAGING_MIXED_CHECKOUT_ENABLED")!=="true")throw new MixedPaymentError("Mixed staging checkout is not enabled.",503);
 if(!UUID.test(actor||"")||!UUID.test(input.attempt_id||"")||!UUID.test(input.quote_id||"")||!UUID.test(input.rate_id||"")||
  typeof input.cart_fingerprint!=="string"||input.cart_fingerprint.length<1||input.cart_fingerprint.length>16000||
  input.confirm_test_only!==true||input.policy_acknowledged!==true||input.policy_version!==POLICY||
  !["en","es-MX"].includes(input.policy_language)||!["guest","account"].includes(input.mode)||
  Object.keys(input).some(k=>!["action","attempt_id","quote_id","rate_id","cart_fingerprint","confirm_test_only","policy_acknowledged","policy_version","policy_language","mode"].includes(k)))throw new MixedPaymentError("Select a test shipping rate, mode and current policy.",400);
 const {rpc,stripe}=mixedServices(env,fetcher);
 const a=await rpc("staging_checkout_attempt_begin",{p_id:input.attempt_id,p_actor:actor,p_mode:input.mode,p_policy:POLICY,p_language:input.policy_language});
 const order=input.attempt_id,answer=(state,more={})=>({test_only:true,attempt_id:order,state,mode:input.mode,...more});
 if(a?.id!==order)throw blocked();
 if(a.state==="terminal")return answer("terminal");
 const context=()=>rpc("staging_mixed_payment_context",{p_id:order});
 const matches=c=>validContext(c,order,input.quote_id,input.rate_id,input.cart_fingerprint);
 const ready=s=>answer("ready",{url:s.url,total_cents:s.amount_total});
 if(!a.created){
  if(a.state!=="ready"||!SESSION.test(a.session_id||"")||a.bound_session!==a.session_id||a.hold_session!==a.session_id)throw blocked();
  const c=await context();if(!matches(c))throw blocked();
  const s=await stripe("checkout/sessions/"+encodeURIComponent(a.session_id));
  if(s.id!==a.session_id||!await verifyMixedSession(s,c,stripe,{expired:s.status==="expired"}))throw blocked();
  if(s.status==="open"&&s.payment_status==="unpaid"&&a.order_status==="pending"&&a.hold_state==="reserved"&&readyUrl(s))return ready(s);
  if(((s.status==="complete"&&s.payment_status==="paid"&&a.order_status==="paid"&&a.hold_state==="deducted")||(s.status==="expired"&&s.payment_status==="unpaid"&&a.order_status==="expired"&&a.hold_state==="released"))&&await rpc("staging_checkout_attempt_terminal",{p_id:order,p_session:s.id})===true)return answer("terminal");
  throw blocked();
 }
 if(!UUID.test(a.preflight_token||""))throw blocked();
 let r;
 try{
  r=await rpc("staging_mixed_reserve",{p_id:order,p_token:a.preflight_token,p_user:input.mode==="account"?actor:null,p_quote:input.quote_id,p_fingerprint:input.cart_fingerprint,p_rate:input.rate_id,p_policy:POLICY,p_ack:true,p_language:input.policy_language});
 }catch{
  // Only the fenced DB check can declare a failed reservation retryable.
  if(await rpc("staging_checkout_attempt_preflight_retry",{p_id:order,p_token:a.preflight_token})===true)return answer("retryable");
  throw blocked();
 }
 if(r?.order_id!==order||r.cart_fingerprint!==input.cart_fingerprint||!integer(r.subtotal_cents,50)||!integer(r.shipping_cents,1)||!Array.isArray(r.items)||!r.items.length)throw blocked();
 const customer=await stripe("customers",buildQuotedCustomer(r.address,order,"cope-test-guest@example.com"),"staging-mixed-customer-"+order);
 if(!CUSTOMER.test(customer.id||"")||customer.metadata?.cope_order_id!==order||!sameQuoteAddress(customer.shipping?.address,r.address))throw blocked();
 const form=buildLockedSession({origin:ORIGIN,orderId:order,customer:customer.id,items:r.items,shippingCents:r.shipping_cents,shippingService:r.shipping_service,expiry:Math.floor(Date.now()/1000)+35*60,test:true,locale:input.policy_language});
 form.set("client_reference_id",order);form.set("success_url",ORIGIN+"/?test_checkout_return=1");form.set("cancel_url",ORIGIN+"/?test_checkout_cancelled=1");
 for(const [k,v] of Object.entries({staging_harness:MIXED_MODE,staging_order_id:order,staging_quote_id:input.quote_id,staging_paid_rate_id:input.rate_id,shipping_service:r.shipping_service,staging_auto_mail:"true",policy_version:POLICY,policy_language:input.policy_language}))form.set("metadata["+k+"]",v);
 // Customer creation cannot charge. The complete checkout form is persisted
 // before the Stripe session request (which could succeed despite a timeout).
 if(await rpc("staging_auto_mail_enable",{p_order:order})!==true)throw blocked();
 if(form.toString().length>16000||await rpc("staging_mixed_snapshot",{p_id:order,p_token:a.preflight_token,p_rate:input.rate_id,p_cents:r.shipping_cents,p_params:form.toString()})!==true)throw blocked();
 const c=await context();if(!matches(c)||c.checkout_params!==form.toString())throw blocked();
 const s=await stripe("checkout/sessions",form,"staging-mixed-session-"+order);
 if(s.status!=="open"||s.payment_status!=="unpaid"||!readyUrl(s)||!await verifyMixedSession(s,c,stripe))throw blocked();
 if(await rpc("staging_checkout_attempt_bind",{p_id:order,p_session:s.id})!==true)throw blocked();
 return ready(s);
}
