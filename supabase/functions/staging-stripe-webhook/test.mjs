import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {handle} from "./index.js";
const cfg={SUPABASE_URL:"https://bclnypsfhfmsgyoapjxt.supabase.co",STRIPE_TEST_SECRET_KEY:"sk_test_SYNTHETIC",STRIPE_TEST_WEBHOOK_SECRET:"whsec_SYNTHETIC",SUPABASE_SERVICE_ROLE_KEY:"mock-service"};
const order="00000000-0000-4000-8000-000000000001";
let session={id:"cs_test_mock",livemode:false,mode:"payment",currency:"usd",status:"complete",payment_status:"paid",amount_subtotal:1299,amount_total:1955,total_details:{amount_shipping:656,amount_discount:0,amount_tax:0},client_reference_id:order,metadata:{staging_harness:"linked-test-v2",policy_version:"2026-12-21.prelaunch-v1",policy_language:"en",staging_order_id:order}};
let stripeHits=0,dbHits=0,result="paid";
const fetcher=async(url,opts)=>{
 if(url.startsWith("https://api.stripe.com/")){stripeHits++;return Response.json(session);}
 dbHits++;assert.equal(url,cfg.SUPABASE_URL+"/rest/v1/rpc/staging_test_apply_event");const data=JSON.parse(opts.body);
 assert.equal(data.p_order,order);assert.equal(data.p_session,"cs_test_mock");assert.equal(data.p_total,1955);
 return Response.json(result);
};
const event=()=>({id:"evt_mock",livemode:false,type:"checkout.session.completed",data:{object:session}});
const send=async(e=event(),options={})=>{const raw=JSON.stringify(e),t=Math.floor(Date.now()/1000)+(options.old?-1000:0),sig=createHmac("sha256",cfg.STRIPE_TEST_WEBHOOK_SECRET).update(t+"."+raw).digest("hex");
 return handle(new Request("https://local.test",{method:"POST",body:raw,headers:{"Stripe-Signature":"t="+t+",v1="+(options.bad?"0".repeat(64):sig)}}),k=>cfg[k],fetcher);};
assert.equal((await send(event(),{bad:true})).status,400);assert.equal(stripeHits,0);
assert.equal((await send(event(),{old:true})).status,400);assert.equal(stripeHits,0);
assert.equal((await send({...event(),livemode:true})).status,400);assert.equal(stripeHits,0);
assert.equal((await send()).status,200);assert.equal(dbHits,1);
result="duplicate";assert.equal((await send()).status,200);assert.equal(dbHits,2);
const orig=session;session={...session,status:"expired",payment_status:"unpaid"};result="expired";
assert.equal((await send({...event(),type:"checkout.session.expired"})).status,200);assert.equal(dbHits,3);
session={...orig,amount_total:1954};assert.equal((await send()).status,409);assert.equal(dbHits,3);
session={...orig,metadata:{...orig.metadata,staging_harness:"guest-test-v1"}};assert.equal((await send()).status,200);assert.equal(dbHits,3);
cfg.STRIPE_TEST_SECRET_KEY="sk_live_SYNTHETIC";assert.equal((await send()).status,503);
console.log("PASS signed webhook mock: invalid/replayed/live rejected, exact total checked, completed and expired linked order, duplicate, v1 provider-only no DB call. No provider webhook sent in this test.");
