import test from "node:test";
import assert from "node:assert/strict";
import {createMixedQuote,priceMixedCart} from "../supabase/functions/staging-controlled-checkout/mixed-quote.js";
const actor="11111111-1111-4111-8111-111111111111";
const stage="https://bclnypsfhfmsgyoapjxt.supabase.co";
const product=(sku,name,price,stock_quantity)=>({sku,name,price,stock_quantity,category:"",description:"",packed_weight_oz:12,box_length_in:12,box_width_in:4,box_height_in:2});
const products=[product("jp-100","100-pack joint protectors",12.99,0),product("tool","Margin trowel",21.95,2),product("jp-1000","Minimum purchase of 1000",99.99,0)];
const cart=[{sku:"tool",quantity:1},{sku:"jp-100",quantity:2}];
const env=(k)=>({SUPABASE_URL:stage,STAGING_MIXED_CHECKOUT_ENABLED:"true",SUPABASE_SERVICE_ROLE_KEY:"mock-service",SHIPPO_TEST_API_KEY:"shippo_test_fixture"}[k]);
const input={action:"mixed-quote",destination:"tn",confirm_test_only:true,items:cart};
function mock({mode=true,save=true,rateMode=true}={}){
 const calls=[],rows=[];
 const fetcher=async(url,options)=>{
  calls.push(url);
  if(url.includes("/products?"))return Response.json(products);
  if(url.includes("/shipping_boxes?"))return Response.json([]);
  if(url==="https://api.goshippo.com/shipments/"){
   assert.equal(options.headers.Authorization,"ShippoToken shippo_test_fixture");
   const request=JSON.parse(options.body);assert.equal(request.address_to.state,"TN");assert.equal(request.parcels.length,1);
   const id=String(calls.length).padStart(32,"0");
   return Response.json({test:mode,rates:[{test:rateMode,currency:"USD",provider:"USPS",object_id:id,amount:"4.25",servicelevel:{name:"Ground Advantage",token:"usps_ground_advantage"}}]});
  }
  if(url===stage+"/rest/v1/rpc/staging_mixed_save_quote"){rows.push(JSON.parse(options.body));return new Response(null,{status:save?204:500});}
  throw Error("Unexpected URL");
 };
 return {fetcher,calls,rows};
}
test("mixed prices are server-derived and fingerprint independent of client order",()=>{
 const r=priceMixedCart(cart,products);
 assert.equal(r.subtotal,4793);assert.equal(r.pieces,200);
 assert.equal(r.fingerprint,priceMixedCart([...cart].reverse(),products).fingerprint);
 assert.equal(priceMixedCart([{sku:"jp-1000",quantity:1}],products).pieces,1000);
});
test("rejects duplicate SKU, fractional quantity, quote-only product, oversold individual stock",()=>{
 for(const c of [[...cart,cart[0]],[{sku:"tool",quantity:1.5}],[{sku:"tool",quantity:3}],[{sku:"jp-custom",quantity:1}]])assert.throws(()=>priceMixedCart(c,[...products,product("jp-custom","Joint protector custom quote",20,100)]));
});
test("saves actor-bound quote with each parcel's original test rate, not client amounts",async()=>{
 const {fetcher,rows}=mock();const q=await createMixedQuote(input,actor,env,fetcher);
 assert.equal(q.test_only,true);assert.equal(q.subtotal_cents,4793);assert.equal(q.parcel_count,3);
 assert.equal(q.rates[0].cents,1275);assert.equal(rows.length,1);assert.equal(rows[0].p_actor,actor);
 assert.equal(rows[0].p_rates[0].parcel_rates.length,3);assert.equal(rows[0].p_fingerprint,q.cart_fingerprint);assert.equal(rows[0].p_id,q.quote_id);
 assert.equal(q.rates[0].parcel_rates,undefined);
});
test("explicit closed gate or invalid actor rejects before provider requests",async()=>{
 const {fetcher,calls}=mock();
 await assert.rejects(createMixedQuote(input,actor,k=>k==="STAGING_MIXED_CHECKOUT_ENABLED"?"false":env(k),fetcher));
 await assert.rejects(createMixedQuote(input,"invalid",env,fetcher));assert.equal(calls.length,0);
});
test("client cannot submit real address, rate override or omit test consent",async()=>{
 const {fetcher,calls}=mock();for(const i of [{...input,address:{}},{...input,rates:[]},{...input,destination:"real"},{...input,confirm_test_only:false}])await assert.rejects(createMixedQuote(i,actor,env,fetcher));
 assert.equal(calls.length,0);
});
test("no quote returned or saved for non-test shipment or non-test rates",async()=>{
 for(const opts of [{mode:false},{rateMode:false}]){const {fetcher,rows}=mock(opts);await assert.rejects(createMixedQuote(input,actor,env,fetcher));assert.equal(rows.length,0);}
});
test("database save failure does not return a quote",async()=>{
 const {fetcher,rows}=mock({save:false});await assert.rejects(createMixedQuote(input,actor,env,fetcher));assert.equal(rows.length,1);
});
