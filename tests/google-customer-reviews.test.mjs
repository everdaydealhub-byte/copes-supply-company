import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {issueReviewProof,verifyReviewProof} from "../supabase/functions/_shared/google-reviews-proof.js";
import {combineParcelRates} from "../supabase/functions/live-shipping-rates/parcel-plan.js";
const id="12345678-1234-4123-8123-123456789abc",quoteId="abcdef01-1234-4123-8123-123456789abc",secret="fixture-only-secret-not-for-production-001";
const now=Date.now(),proof=await issueReviewProof(id,secret,now);
let handler,reads=[],order,quote;
globalThis.Deno={serve(fn){handler=fn;},env:{get(k){return {GOOGLE_REVIEWS_RECEIPT_SECRET:secret,SUPABASE_URL:"https://fixture.invalid",SUPABASE_SERVICE_ROLE_KEY:"fixture"}[k];}}};
const {deliveryDate,reviewData}=await import("../supabase/functions/google-customer-reviews/index.js");
const makeOrder=()=>({id,customer_email:"buyer@example.invalid",shipping_details:{address:{country:"US"}},shipping_quote:{quote_id:quoteId,rate_id:"selected"},paid_at:new Date(now).toISOString(),fulfillment_state:"awaiting_shipment"});
const makeQuote=()=>({used_order_id:id,rates:[{rate_id:"selected",estimated_days:5}]});
const origin="https://shopcopessupply.com";
const request=(p=proof,site=origin)=>new Request("https://fixture.invalid/reviews",{method:"POST",headers:{origin:site},body:JSON.stringify({proof:p})});
test("proof is valid only for the signed order, correct secret and expiry",async()=>{
 assert.equal(await verifyReviewProof(proof,secret,now),id);
 assert.equal(await verifyReviewProof(proof,secret,now+7200001),null);
 assert.equal(await verifyReviewProof(proof.replace(id,quoteId),secret,now),null);
 assert.equal(await verifyReviewProof(proof,secret+"wrong",now),null);
 assert.equal(await issueReviewProof(id,"",now),null);
});
test("slowest parcel estimate retained without changing price or selection",()=>{
 const r=(n,amount,days)=>({test:false,provider:"UPS",currency:"USD",object_id:n.repeat(32),servicelevel:{name:"Ground",token:"ground"},amount,estimated_days:days});
 const rate=combineParcelRates([[r("a","5.00",2)],[r("b","6.00",5)]],false)[0];
 assert.equal(rate.cents,1100);assert.equal(rate.estimated_days,5);
 assert.deepEqual(rate.parcel_rates,[{id:"a".repeat(32),cents:500},{id:"b".repeat(32),cents:600}]);
 assert.equal(combineParcelRates([[r("a","5.00",2)],[r("b","6.00",null)]],false)[0].estimated_days,undefined);
});
test("delivery estimate uses Central time, weekdays, handling and selected rate",()=>{
 assert.equal(deliveryDate("2026-12-11T22:00:00Z",2),"2026-12-18");
 assert.equal(deliveryDate("2026-12-11T02:00:00Z",1),"2026-12-16");
 assert.equal(deliveryDate("2026-12-18T22:00:00Z",null),null);
 assert.equal(deliveryDate("2026-12-24T22:00:00Z",2),"2027-01-04");
 assert.equal(deliveryDate("2027-12-30T22:00:00Z",1),"2028-01-06");
 const data=reviewData(makeOrder(),makeQuote());
 assert.deepEqual(Object.keys(data).sort(),["delivery_country","email","estimated_delivery_date","merchant_id","order_id"]);
 assert.equal(data.merchant_id,5951008751);
 assert.equal(reviewData({...makeOrder(),fulfillment_state:"needs_review"},makeQuote()),null);
 assert.equal(reviewData({...makeOrder(),customer_email:""},makeQuote()),null);
 assert.equal(reviewData(makeOrder(),{...makeQuote(),used_order_id:quoteId}),null);
 assert.equal(reviewData(makeOrder(),{...makeQuote(),rates:[{rate_id:"selected"}]}),null);
});
test("endpoint fails closed for forged, cross-origin, unpaid or incomplete orders",async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async url=>{reads.push(url);return Response.json(url.pathname.endsWith("live_orders")?order:quote);};
 try{
  reads=[];assert.equal((await handler(request(proof.replace(id,quoteId)))).status,403);assert.equal(reads.length,0);
  assert.equal((await handler(request(proof,"https://other.invalid"))).status,403);assert.equal(reads.length,0);
  order=[];quote=[makeQuote()];assert.equal((await handler(request())).status,204);
  assert.equal(reads.length,1);assert.equal(reads[0].searchParams.get("status"),"eq.paid");assert.equal(reads[0].searchParams.get("stripe_payment_intent_id"),"not.is.null");
  order=[makeOrder()];quote=[{...makeQuote(),rates:[]}];assert.equal((await handler(request())).status,422);
  quote=[makeQuote()];const res=await handler(request());assert.equal(res.status,200);assert.equal(res.headers.get("cache-control"),"no-store");assert.deepEqual(await res.json(),reviewData(order[0],quote[0]));
 }finally{globalThis.fetch=original;}
});
const script=fs.readFileSync(new URL("../store-google-reviews.js",import.meta.url),"utf8");
async function browser(search,site=origin,stored=proof,status=200){
 let requests=0,appended=[],rendered=[],storage=new Map(stored?[["copes-google-review-proof-v1",stored]]:[]);
 const context={location:{origin:site,pathname:"/",search},URLSearchParams,sessionStorage:{getItem:k=>storage.get(k),removeItem:k=>storage.delete(k),setItem:(k,v)=>storage.set(k,v)},AbortSignal,fetch:async()=>{requests++;return {status,json:async()=>reviewData(makeOrder(),makeQuote())};},setTimeout:f=>f(),document:{createElement:()=>({}),body:{append:s=>appended.push(s)}},window:{gapi:{load:(_n,cb)=>cb(),surveyoptin:{render:d=>rendered.push(d)}}}};
 vm.runInNewContext(script,context);
 await new Promise(resolve=>setImmediate(resolve));
 return {requests,appended,rendered,storage,context};
}
test("browser does not load Google on ordinary, cancelled, preview, forged or unpaid returns",async()=>{
 for(const [search,site,p,status] of [["",origin,proof,200],["?checkout_cancelled=1&order_received=1",origin,proof,200],["?order_received=1","https://preview.invalid",proof,200],["?order_received=1",origin,"invalid",200],["?order_received=1",origin,proof,204],["?order_received=1",origin,proof,403]]){
  const b=await browser(search,site,p,status);assert.equal(b.appended.length,0);
 }
});
test("confirmed return loads official Google script once and removes proof first",async()=>{
 const b=await browser("?order_received=1");
 assert.equal(b.appended.length,1);assert.equal(b.storage.size,0);
 assert.equal(b.appended[0].src,"https://apis.google.com/js/platform.js?onload=copeRenderReviewOptIn");
 b.context.window.copeRenderReviewOptIn();b.context.window.copeRenderReviewOptIn();
 assert.equal(b.rendered.length,1);assert.equal(b.rendered[0].merchant_id,5951008751);assert.equal(b.rendered[0].email,"buyer@example.invalid");
 const html=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");assert.ok(html.startsWith("<!DOCTYPE html>"));
 assert.ok(html.includes("window.copeGoogleReviews?.remember(d.review_proof)"));
});
