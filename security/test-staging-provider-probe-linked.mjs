import assert from "node:assert/strict";
let handler;const stage="https://bclnypsfhfmsgyoapjxt.supabase.co",order="00000000-0000-4000-8000-000000000020",policy="2026-12-21.prelaunch-v1",service="sandbox_service_fixture";
const vars={SUPABASE_URL:stage,SUPABASE_SERVICE_ROLE_KEY:service,STRIPE_TEST_SECRET_KEY:"sk_test_fixture",SHIPPO_TEST_API_KEY:"shippo_test_fixture"};
globalThis.Deno={env:{get:n=>vars[n]},serve:h=>{handler=h;}};
let calls=[],reserveOK=true,bindOK=true,sessionStatus="open";
globalThis.fetch=async(url,opts)=>{
 calls.push(url);
 if(url.includes("/rest/v1/products"))return Response.json([{name:"100 pack",price:"12.99"}]);
 if(url.includes("goshippo.com/shipments"))return Response.json({test:true,rates:[{test:true,currency:"USD",provider:"UPS",amount:"6.56",object_id:"a".repeat(32),servicelevel:{name:"Ground Saver"}}]});
 if(url.endsWith("/staging_test_reserve")){
 const data=JSON.parse(opts.body);assert.equal(data.p_order,order);assert.equal(data.p_ack,true);
 return reserveOK?Response.json({order_id:order,subtotal_cents:1299,shipping_cents:656,total_cents:1955,available_pieces:900}):new Response("",{status:400});
 }
 if(url.endsWith("/staging_test_bind")){
 assert.deepEqual(JSON.parse(opts.body),{p_order:order,p_session:"cs_test_linked"});
 return bindOK?new Response(null,{status:204}):new Response("",{status:400});
 }
 if(url.endsWith("/checkout/sessions")){
 assert.equal(opts.body.get("metadata[staging_order_id]"),order);assert.equal(opts.body.get("allowed_payment_method_types[0]"),"card");
 return Response.json({id:"cs_test_linked",livemode:false,url:"https://checkout.stripe.com/example",amount_total:1955,amount_subtotal:1299});
 }
 if(url.endsWith("/checkout/sessions/cs_test_linked"))return Response.json({id:"cs_test_linked",livemode:false,status:sessionStatus,payment_status:"unpaid",metadata:{staging_harness:"linked-test-v2"}});
 if(url.endsWith("/expire"))return Response.json({id:"cs_test_linked",livemode:false,status:"expired",payment_status:"unpaid"});
 throw Error("Unexpected URL");
};
await import("./staging-provider-probe-linked.REVIEW.js");
const data={action:"checkout-create-linked",confirm_test_only:true,mode:"guest",policy_acknowledged:true,policy_version:policy,policy_language:"en",order_id:order};
const send=(input,auth=true)=>handler(new Request("https://local.test",{method:"POST",headers:auth?{authorization:"Bearer "+service}:{},body:JSON.stringify(input)}));
assert.equal((await send(data,false)).status,403);assert.equal(calls.length,0);
assert.equal((await send({...data,policy_acknowledged:false})).status,400);assert.equal(calls.length,0);
reserveOK=false;assert.equal((await send(data)).status,502);assert.ok(!calls.some(x=>x.includes("stripe.com")));
reserveOK=true;calls=[];
const r=await send(data);assert.equal(r.status,200);assert.equal((await r.json()).total_cents,1955);
assert.ok(calls.findIndex(x=>x.includes("staging_test_reserve"))<calls.findIndex(x=>x.endsWith("/checkout/sessions")));
assert.ok(calls.findIndex(x=>x.endsWith("/checkout/sessions"))<calls.findIndex(x=>x.includes("staging_test_bind")));
bindOK=false;const failed=await send(data);assert.equal(failed.status,503);assert.equal((await failed.json()).order_id,order);
assert.equal((await send({action:"checkout-expire-linked",confirm_test_only:true,session_id:"cs_test_linked"})).status,200);
sessionStatus="complete";assert.equal((await send({action:"checkout-expire-linked",confirm_test_only:true,session_id:"cs_test_linked"})).status,409);
console.log("PASS linked checkout mock: test-only service guard, policy, reserve before Stripe, bind before return, retained ambiguous hold, provider-confirmed expiry.");
