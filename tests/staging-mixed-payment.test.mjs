import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {createMixedCheckout} from "../supabase/functions/staging-controlled-checkout/mixed-payment.js";
import {handle} from "../supabase/functions/staging-stripe-webhook/index.js";
const order="11111111-1111-4111-8111-111111111111",actor="22222222-2222-4222-8222-222222222222",quote="33333333-3333-4333-8333-333333333333",rate="44444444-4444-4444-8444-444444444444",token="55555555-5555-4555-8555-555555555555";
const policy="2026-12-21.prelaunch-v1",stage="https://bclnypsfhfmsgyoapjxt.supabase.co",secret="whsec_fixture";
const env=k=>({SUPABASE_URL:stage,STAGING_MIXED_CHECKOUT_ENABLED:"true",SUPABASE_SERVICE_ROLE_KEY:"fixture-service",STRIPE_TEST_SECRET_KEY:"sk_test_fixture",STRIPE_TEST_WEBHOOK_SECRET:secret}[k]);
const items=[{sku:"jp-100",name:"100-pack",unit_cents:1299,quantity:2},{sku:"trowel",name:"Trowel",unit_cents:1999,quantity:1}];
const subtotal=4597,shipping=856,tax=502;
const address={name:"STAGING TEST ONLY",line1:"200 4th Ave N",line2:"",city:"Nashville",state:"TN",postal_code:"37219",country:"US"};
const input={action:"mixed-checkout",attempt_id:order,quote_id:quote,rate_id:rate,cart_fingerprint:"fixture",confirm_test_only:true,policy_acknowledged:true,policy_version:policy,policy_language:"en",mode:"guest"};
function fixture(overrides={}){
 const calls=[];let params=null,state="creating",bound=null,orderStatus="pending",holdState="reserved",session;
 const customer={id:"cus_fixture",livemode:false,metadata:{cope_order_id:order},shipping:{address}};
 const rpc=(name,b)=>{
  calls.push(name);
  if(name==="staging_checkout_attempt_begin")return {id:order,created:!params,state,preflight_token:token,session_id:bound,bound_session:bound,hold_session:bound,order_status:orderStatus,hold_state:holdState};
  if(name==="staging_mixed_reserve"){assert.equal(b.p_user,overrides.account?actor:null);assert.equal(b.p_token,token);assert.equal(b.p_quote,quote);return {order_id:order,items,subtotal_cents:subtotal,shipping_cents:shipping,shipping_service:"USPS Ground",cart_fingerprint:"fixture",address};}
  if(name==="staging_auto_mail_enable")return true;
  if(name==="staging_mixed_snapshot"){params=b.p_params;return !overrides.snapshotFails;}
  if(name==="staging_mixed_payment_context")return {order_id:order,quote_id:quote,cart_fingerprint:"fixture",rate:{rate_id:rate},subtotal_cents:subtotal,shipping_cents:shipping,address,items,checkout_params:params,state,bound_session:bound,hold_session:bound,session_id:bound};
  if(name==="staging_checkout_attempt_bind"){bound=b.p_session;state="ready";return true;}
  if(name==="staging_mixed_apply_event"){assert.equal(b.p_tax,tax);assert.equal(b.p_shipping,shipping);assert.equal(b.p_subtotal,subtotal);if(state==="terminal")return "duplicate";orderStatus=b.p_outcome;holdState=b.p_outcome==="paid"?"deducted":"released";return b.p_outcome;}
  if(name==="staging_checkout_attempt_terminal"){state="terminal";return true;}
  throw Error("Unexpected RPC "+name);
 };
 const fetcher=async(url,o={})=>{
  if(url.startsWith(stage+"/rest/v1/rpc/"))return Response.json(rpc(url.split("/").at(-1),JSON.parse(o.body)));
  if(url===stage+"/functions/v1/staging-auto-mail"){calls.push("mail");assert.equal(JSON.parse(o.body).order_id,order);return Response.json({test_only:true,review:0});}
  assert.equal(o.headers.Authorization,"Bearer sk_test_fixture");
  const path=url.split("/v1/")[1];calls.push(path);
  if(path==="customers"||path==="customers/cus_fixture")return Response.json({...customer,...(overrides.badAddress?{shipping:{address:{...address,state:"CA"}}}:{})});
  if(path==="checkout/sessions"){
   assert.ok(params);assert.equal(o.body,params);const form=new URLSearchParams(o.body);
   assert.equal(form.get("automatic_tax[enabled]"),"true");assert.equal(form.get("customer"),customer.id);
   const metadata=Object.fromEntries([...form].filter(([k])=>k.startsWith("metadata[")).map(([k,v])=>[k.slice(9,-1),v]));
   session={livemode:false,id:"cs_test_fixture",mode:"payment",status:"open",payment_status:"unpaid",client_reference_id:order,customer:customer.id,currency:"usd",amount_subtotal:subtotal,amount_total:subtotal+shipping+tax,total_details:{amount_shipping:shipping,amount_tax:tax,amount_discount:0},metadata,shipping_address_collection:null,automatic_tax:{enabled:true,status:"complete"},url:"https://checkout.stripe.com/c/pay/cs_test_fixture"};
   return Response.json(session);
  }
  if(path==="checkout/sessions/cs_test_fixture")return Response.json(session);
  if(path==="checkout/sessions/cs_test_fixture/line_items?limit=100")return Response.json({object:"list",has_more:false,data:items.map((i,n)=>({quantity:i.quantity,description:"TEST ONLY — "+i.name,currency:"usd",amount_subtotal:i.unit_cents*i.quantity,amount_discount:0,price:{currency:"usd",unit_amount:i.unit_cents,tax_behavior:"exclusive"},...(overrides.badLine&&n===1?{description:"Different tool"}:{})}))});
  throw Error("Unexpected Stripe path "+path);
 };
 const event=async(outcome="paid",valid=true)=>{
  session.status=outcome==="paid"?"complete":"expired";session.payment_status=outcome==="paid"?"paid":"unpaid";
  const body=JSON.stringify({id:"evt_fixture",type:outcome==="paid"?"checkout.session.completed":"checkout.session.expired",livemode:false,data:{object:session}});
  const time=Math.floor(Date.now()/1000),sig=createHmac("sha256",secret).update(time+"."+body).digest("hex");
  return handle(new Request("https://example.invalid",{method:"POST",headers:{"Stripe-Signature":"t="+time+",v1="+(valid?sig:"0".repeat(64))},body}),env,fetcher);
 };
 return {calls,fetcher,event};
}
test("guest and account reserve correct identity; snapshot before session; bind before redirect",async()=>{
 for(const account of [false,true]){
  const f=fixture({account}),r=await createMixedCheckout({...input,mode:account?"account":"guest"},actor,env,f.fetcher);
  assert.equal(r.state,"ready");assert.equal(r.total_cents,subtotal+shipping+tax);
  assert.ok(f.calls.indexOf("staging_mixed_snapshot")<f.calls.indexOf("checkout/sessions"));
  assert.ok(f.calls.indexOf("staging_checkout_attempt_bind")>f.calls.indexOf("checkout/sessions/cs_test_fixture/line_items?limit=100"));
 }
});
test("ready recovery reuses the same verified session without creating a second",async()=>{
 const f=fixture();await createMixedCheckout(input,actor,env,f.fetcher);
 const r=await createMixedCheckout(input,actor,env,f.fetcher);
 assert.equal(r.state,"ready");assert.equal(f.calls.filter(x=>x==="checkout/sessions").length,1);
 await assert.rejects(createMixedCheckout({...input,cart_fingerprint:"changed"},actor,env,f.fetcher));
});
test("snapshot failure prevents session creation; line or address discrepancy prevents bind",async()=>{
 for(const options of [{snapshotFails:true},{badLine:true},{badAddress:true}]){
  const f=fixture(options);await assert.rejects(createMixedCheckout(input,actor,env,f.fetcher));
  assert.ok(!f.calls.includes("staging_checkout_attempt_bind"));
  if(options.snapshotFails||options.badAddress)assert.ok(!f.calls.includes("checkout/sessions"));
 }
});
test("signed paid webhook settles once and permits duplicate",async()=>{
 const f=fixture();await createMixedCheckout(input,actor,env,f.fetcher);
 const before=f.calls.length;assert.equal((await f.event("paid",false)).status,400);assert.equal(f.calls.length,before);
 assert.equal((await f.event()).status,200);
 assert.equal((await f.event()).status,200);
 assert.equal(f.calls.filter(x=>x==="staging_checkout_attempt_terminal").length,1);assert.equal(f.calls.filter(x=>x==="mail").length,2);
});
test("signed expiration goes through mixed lifecycle, not fixed settlement",async()=>{
 const f=fixture();await createMixedCheckout(input,actor,env,f.fetcher);
 assert.equal((await f.event("expired")).status,200);
 assert.ok(f.calls.includes("staging_mixed_apply_event"));assert.ok(!f.calls.includes("staging_test_apply_event"));assert.ok(!f.calls.includes("mail"));
});
test("disabled staging release gate and live key cannot create payment",async()=>{
 const f=fixture();await assert.rejects(createMixedCheckout(input,actor,k=>k==="STAGING_MIXED_CHECKOUT_ENABLED"?"false":env(k),f.fetcher));
 await assert.rejects(createMixedCheckout(input,actor,k=>k==="STRIPE_TEST_SECRET_KEY"?"sk_live_fixture":env(k),f.fetcher));assert.equal(f.calls.length,0);
});
