import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {createHmac,webcrypto} from 'node:crypto';
import {buildQuotedCustomer,buildLockedSession,sameQuoteAddress} from './live-cart-checkout/locked-checkout.js';
const base='https://qpaygnrzcwtrcbumfhvi.supabase.co',origin='https://shopcopessupply.com',q='00000000-0000-4000-8000-000000000001',user='00000000-0000-4000-8000-000000000003';
const addr={name:'Synthetic customer',line1:'10 Main St',line2:'',city:'Nashville',state:'TN',postal_code:'37219',country:'US'},items=[{sku:'jp-100',quantity:2},{sku:'blade-fixture',quantity:1}];
function load(path,fetcher,env,mail=()=>{}){let handler;const source=stripTypeScriptTypes(fs.readFileSync(new URL(path,import.meta.url),'utf8')).replace(/^import .*;\r?$/gm,'');new Function('Deno','fetch','crypto','buildQuotedCustomer','buildLockedSession','sameQuoteAddress','dispatchLiveMail',source)({env:{get:k=>env[k]},serve:h=>handler=h},fetcher,webcrypto,buildQuotedCustomer,buildLockedSession,sameQuoteAddress,mail);return handler;}
const env={SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:'synthetic-service',SUPABASE_ANON_KEY:'fixture-publishable',STRIPE_LIVE_SECRET_KEY:'sk_live_synthetic',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_synthetic',SHIPPO_LIVE_API_KEY:'shippo_live_synthetic',LIVE_CHECKOUT_RELEASE:'approved'};
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++};const ok=a=>{assert.ok(a);checks++};
const input={items,shipping:{quote_id:q,rate_id:'fixture-rate'},checkout_mode:'guest',policy_acknowledged:true,policy_version:'2026-12-21.prelaunch-v1',policy_language:'en'};
async function checkout({gate=true,mode='guest',over={},fault=null,sharedStock=10000,productStock=4,state={}}={}){
 let trace=[],reserve,customerForm,sessionForm;
 const fetcher=async(url,o={})=>{trace.push(url);const body=o.body?String(o.body):null;
  if(url.includes('live_checkout_gate'))return Response.json([{enabled:gate}]);
  if(url.endsWith('/auth/v1/user'))return Response.json({id:user,email:'fixture@example.invalid',email_confirmed_at:'2026-01-01',is_anonymous:false});
 if(url.includes('/products?'))return Response.json([{sku:'jp-100',name:'Joint Protectors 100 pack',category:'joint protectors',description:'fixture',price:12.99,stock_quantity:100},{sku:'blade-fixture',name:'saw blade',category:'blade',description:'fixture',price:9.99,stock_quantity:productStock}]);
 if(url.includes('/shared_inventory?'))return Response.json([{stock_quantity:sharedStock}]);
  if(url.endsWith('claim_checkout_budget'))return Response.json(true);
 if(url.endsWith('start_live_customer_order')){reserve=JSON.parse(body);state.reservations=(state.reservations||0)+1;if(reserve.p_policy_version!==input.policy_version)return new Response('stale policy',{status:409});if(state.quoteUsed)return new Response('quote already reserved',{status:409});state.quoteUsed=true;return Response.json(null);}
  if(url.includes('/live_orders?')&&o.method!=='PATCH')return Response.json([{shipping_cents:1786,shipping_service:'USPS Ground',shipping_quote:{address:addr}}]);
 if(url.endsWith('/customers')){state.customerCreates=(state.customerCreates||0)+1;customerForm=new URLSearchParams(body);return Response.json({id:'cus_fixture',livemode:true,shipping:{name:addr.name,address:fault==='address'?{...addr,postal_code:'99999'}:addr},metadata:{cope_order_id:reserve.p_id}});}
 if(url.endsWith('/checkout/sessions')){state.sessionCreates=(state.sessionCreates||0)+1;sessionForm=new URLSearchParams(body);return Response.json({id:'cs_live_fixture',livemode:true,customer:'cus_fixture',metadata:{cope_address_locked:'true'},shipping_address_collection:fault==='collect'?{allowed_countries:['US']}:null,amount_subtotal:3597,total_details:{amount_shipping:1786,amount_tax:525},amount_total:fault==='total'?5909:5908,automatic_tax:{enabled:true,status:fault==='tax'?'failed':'complete'},url:'https://checkout.stripe.com/c/pay/fixture'});}
  if(url.includes('/live_orders?')&&o.method==='PATCH')return Response.json([{id:reserve.p_id}]);throw Error('Unexpected fake endpoint');};
 const handler=load('./live-cart-checkout/index.ts',fetcher,env);
 const r=await handler(new Request(origin+'/api',{method:'POST',headers:{origin,authorization:'Bearer synthetic-customer'},body:JSON.stringify({...input,checkout_mode:mode,...over})}));
 return {status:r.status,body:await r.json(),trace,reserve,customerForm,sessionForm,state};
}
let r=await checkout({gate:false});eq(r.status,503);eq(r.trace.length,1);
r=await checkout({over:{policy_acknowledged:false}});eq(r.status,400);ok(!r.reserve);
r=await checkout({mode:'invalid'});eq(r.status,400);ok(!r.reserve);
r=await checkout({over:{policy_language:'fr'}});eq(r.status,400);ok(!r.reserve);
r=await checkout({over:{policy_version:'stale-version'}});eq(r.status,409);eq(r.reserve.p_policy_version,'stale-version');eq(r.state.sessionCreates,undefined);
r=await checkout({over:{items:[{sku:'blade-fixture',quantity:5}]}});eq(r.status,409);ok(!r.reserve);eq(r.state.customerCreates,undefined);
r=await checkout({sharedStock:199});eq(r.status,409);ok(!r.reserve);eq(r.state.sessionCreates,undefined);
r=await checkout({over:{items:[{sku:'blade-fixture',quantity:1},{sku:'blade-fixture',quantity:1}]}});eq(r.status,400);ok(!r.reserve);
r=await checkout({mode:'guest',over:{customer_id:'spoofed'}});eq(r.status,200);eq(r.reserve.p_customer_id,null);eq(r.reserve.p_subtotal,3597);eq(r.reserve.p_pieces,200);eq(r.reserve.p_policy_version,input.policy_version);eq(r.reserve.p_policy_acknowledged,true);ok(!r.trace.some(x=>x.includes('/auth/v1/user')));eq(r.customerForm.get('shipping[address][postal_code]'),'37219');ok(!r.customerForm.has('email'));ok(!r.sessionForm.has('shipping_address_collection[allowed_countries][0]'));eq(r.sessionForm.get('metadata[live_order_id]'),r.reserve.p_id);eq(r.sessionForm.get('automatic_tax[enabled]'),'true');
r=await checkout({mode:'account',over:{customer_id:'malicious'}});eq(r.status,200);eq(r.reserve.p_customer_id,user);eq(r.customerForm.get('email'),'fixture@example.invalid');ok(r.trace.some(x=>x.includes('/auth/v1/user')));
for(const fault of ['address','collect','tax','total']){r=await checkout({fault});eq(r.status,502);ok(!r.body.url);ok(!r.trace.some(x=>x.includes('stripe_session_id=is.null')));}
const duplicateQuote={};const firstCheckout=await checkout({state:duplicateQuote});const retryCheckout=await checkout({state:duplicateQuote});eq(firstCheckout.status,200);eq(retryCheckout.status,409);eq(duplicateQuote.sessionCreates,1);console.log('PASS repeated checkout quote is rejected before creating a second Stripe session');
async function webhook({fault=null,legacy=false,state={}}={}){
 const id=q,sid='cs_live_fixture',event={livemode:true,type:'checkout.session.completed',data:{object:{id:sid,livemode:true,metadata:{live_order_id:id}}}};
 const raw=JSON.stringify(event),stamp=Math.floor(Date.now()/1000),sig=createHmac('sha256',env.STRIPE_LIVE_WEBHOOK_SECRET).update(stamp+'.'+raw).digest('hex');let finish=null,dispatch=0,calls=0;
 const fetcher=async(url,o={})=>{calls++;if(url.includes('/live_orders?'))return Response.json([{stripe_session_id:sid,subtotal_cents:3597,shipping_cents:1786,shipping_service:'USPS Ground',shipping_quote:{address:addr}}]);
 if(url.includes('/checkout/sessions/'))return Response.json({id:sid,livemode:true,currency:'usd',customer:'cus_fixture',metadata:{live_order_id:id,...(!legacy?{cope_address_locked:'true'}:{})},shipping_address_collection:null,payment_status:'paid',status:'complete',payment_intent:'pi_fixture',amount_subtotal:3597,total_details:{amount_shipping:1786,amount_tax:525},amount_total:fault==='wrong-total'?9999:5908,automatic_tax:{enabled:true,status:'complete'},customer_details:{email:'fixture@example.invalid'},...(legacy?{shipping_details:{name:addr.name,address:addr}}:{})});
 if(url.includes('/customers/'))return Response.json({id:'cus_fixture',livemode:true,metadata:{cope_order_id:fault==='wrong-customer'?'different':id},shipping:{name:addr.name,address:fault==='wrong-address'?{...addr,postal_code:'99999'}:addr}});
 if(url.endsWith('/finish_live_order')){finish=JSON.parse(o.body);state.finishes??=[];state.finishes.push(finish);state.finishedOrders??=new Set();state.mailSent??=new Set();state.stock??=500;const inventoryUpdated=!state.finishedOrders.has(finish.p_id);if(inventoryUpdated){state.finishedOrders.add(finish.p_id);state.stock-=200;}return Response.json({inventory_updated:inventoryUpdated});}throw Error('unexpected fake path');};
 const handler=load('./stripe-live-webhook/index.ts',fetcher,env,async(_base,_headers,order)=>{dispatch++;state.dispatches=(state.dispatches||0)+1;state.mailSent??=new Set();state.mailSent.add(order);});
 const res=await handler(new Request(origin,{method:'POST',headers:{'stripe-signature':'t='+stamp+',v1='+(fault==='bad-sig'?'0'.repeat(64):sig)},body:raw}));return {status:res.status,body:await res.json(),finish,dispatch,calls,state};
}
let z=await webhook();eq(z.status,200);eq(z.finish.p_review,false);eq(z.finish.p_tax,525);eq(z.finish.p_shipping.address.postal_code,'37219');eq(z.dispatch,1);
z=await webhook({fault:'wrong-address'});eq(z.status,200);eq(z.finish.p_review,true);
z=await webhook({fault:'wrong-customer'});eq(z.status,409);eq(z.finish,null);eq(z.dispatch,0);
z=await webhook({fault:'wrong-total'});eq(z.status,409);eq(z.finish,null);
z=await webhook({fault:'bad-sig'});eq(z.status,400);eq(z.calls,0);
z=await webhook({legacy:true});eq(z.status,200);eq(z.finish.p_review,false);
const duplicateWebhook={};const firstWebhook=await webhook({state:duplicateWebhook});const retryWebhook=await webhook({state:duplicateWebhook});eq(firstWebhook.status,200);eq(retryWebhook.status,200);eq(firstWebhook.body.inventory_updated.inventory_updated,true);eq(retryWebhook.body.inventory_updated.inventory_updated,false);eq(duplicateWebhook.finishes.length,2);eq(duplicateWebhook.stock,300);eq(duplicateWebhook.mailSent.size,1);eq(duplicateWebhook.dispatches,2);eq(duplicateWebhook.finishes[0].p_id,duplicateWebhook.finishes[1].p_id);eq(duplicateWebhook.finishes[0].p_session,duplicateWebhook.finishes[1].p_session);eq(duplicateWebhook.finishes[0].p_intent,duplicateWebhook.finishes[1].p_intent);console.log('PASS duplicate signed webhook preserves the idempotent finish/mail RPC contract in the isolated mock');
console.log(checks+' production locked-checkout and signed webhook fixture assertions passed; no real network');
