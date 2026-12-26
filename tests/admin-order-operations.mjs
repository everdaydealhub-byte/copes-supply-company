import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto} from 'node:crypto';
import {carrierParcel,combineParcelRates,MAX_PARCELS,orderDelivery} from '../supabase/functions/store-order-operations/parcel-plan.js';

const source=await fs.readFile(new URL('../supabase/functions/store-order-operations/index.ts',import.meta.url),'utf8');
const admin=await fs.readFile(new URL('../admin-store-operations.js',import.meta.url),'utf8');
const tracking=await fs.readFile(new URL('../supabase/functions/live-shipment-tracking/index.ts',import.meta.url),'utf8');
const base='https://fixture.supabase.invalid';
const orderId='11111111-1111-4111-8111-111111111111';
const ownerId='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4';
const env={
 SUPABASE_URL:base,
 SUPABASE_SERVICE_ROLE_KEY:'synthetic-service-role',
 SUPABASE_ANON_KEY:'synthetic-publishable',
 SHIPPO_LIVE_API_KEY:'shippo_live_synthetic',
 LIVE_CHECKOUT_RELEASE:'approved',
 LIVE_SHIPPING_SENDER_JSON:JSON.stringify({country:'US',street1:'1 Fixture Way',city:'Fixture',state:'TN',zip:'00000'})
};
let order={
 id:orderId,status:'paid',inventory_state:'deducted',fulfillment_state:'awaiting_shipment',
 packing_stage:'ready',label_state:'not_created',delivered_at:null,
 stripe_session_id:'cs_live_fixture',stripe_payment_intent_id:'pi_fixture',
 shipping_cents:900,shipping_details:{name:'Synthetic Customer',address:{
  country:'US',line1:'2 Fixture Way',line2:'',city:'Fixture',state:'TN',postal_code:'00000'
 }},customer_email:'fixture@example.invalid',label_offer:null,label_transaction_id:null,
 tracking_number:null,parcel_labels:[]
};
let shippoTransactions=0,mailDispatches=0,rateRequests=0;
const calls=[];

const fetcher=async(url,options={})=>{
 calls.push({url,method:options.method||'GET'});
 if(url.endsWith('/auth/v1/user'))return Response.json({id:ownerId});
 if(url.includes('/rest/v1/live_orders?id=eq.'+orderId)){
  if(options.method==='PATCH'){
   const patch=JSON.parse(options.body);
   if(url.includes('label_state=eq.not_created')){
    if(order.label_state!=='not_created')return Response.json([]);
   }else if(url.includes('label_state=in.(creating,review)')){
    if(!['creating','review'].includes(order.label_state))return Response.json([]);
   }
   order={...order,...patch};
   return Response.json([structuredClone(order)]);
  }
  return Response.json([structuredClone(order)]);
 }
 if(url.startsWith('https://api.goshippo.com/shipments/')){
  rateRequests++;
  return Response.json({test:false,rates:[{
   test:false,provider:'UPS',currency:'USD',object_id:'a'.repeat(32),amount:'5.00',
   servicelevel:{name:'Ground',token:'ground'}
  }]});
 }
 if(url.startsWith('https://api.goshippo.com/transactions/')){
  shippoTransactions++;
  return Response.json({test:false,status:'SUCCESS',object_id:'b'.repeat(32),
   tracking_number:'1ZFIXTURE12345678',label_url:'https://labels.fixture.invalid/label.pdf'});
 }
 throw Error('Unexpected mocked request: '+url);
};

let handler;
const compatibleSource=source.replace(
 'constructor(message: string, public status = 409) { super(message); }',
 'constructor(message: string, status = 409) { super(message); this.status = status; }'
);
const transformed=stripTypeScriptTypes(compatibleSource).replace(/^import .*;\r?$/gm,'');
new Function(
 'Deno','fetch','crypto','dispatchLiveMail','hasOwnerAal2Claim','combineParcelRates',
 'carrierParcel','MAX_PARCELS','orderDelivery','PDFDocument',transformed
)(
 {env:{get:key=>env[key]},serve:value=>handler=value},
 fetcher,webcrypto,
 async()=>{mailDispatches++;},
 token=>token==='synthetic-aal2-token',
 combineParcelRates,carrierParcel,MAX_PARCELS,orderDelivery,
 class PDFDocument{}
);

async function request(body,token='synthetic-aal2-token'){
 return handler(new Request('https://fixture.supabase.invalid/functions/v1/store-order-operations',{
  method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
  body:JSON.stringify(body)
 }));
}

const denied=await request({action:'rates',id:orderId,packages:[{length:10,width:8,height:4,weight_oz:8}]},'not-aal2');
assert.equal(denied.status,403);
assert.equal(rateRequests,0);

const badOrder=await request({action:'rates',id:'not-a-uuid',packages:[]});
assert.equal(badOrder.status,400);

const ratesResponse=await request({action:'rates',id:orderId,packages:[{length:10,width:8,height:4,weight_oz:8}]});
const rates=await ratesResponse.json();
assert.equal(ratesResponse.status,200);
assert.equal(rates.rates.length,1);
assert.equal(rates.rates[0].service,'UPS Ground');
assert.equal(rates.rates[0].cents,500);
assert.equal(rateRequests,1);
assert.equal(order.label_offer.rates[0].parcel_rates[0].cents,500);

const buyRequest={action:'buy',id:orderId,offer:rates.id,rate_id:rates.rates[0].id};
const bought=await request(buyRequest);
assert.equal(bought.status,200);
assert.deepEqual(await bought.json(),{tracking_number:'1ZFIXTURE12345678'});
assert.equal(order.label_state,'created');
assert.equal(shippoTransactions,1);
assert.equal(mailDispatches,1);

const retried=await request(buyRequest);
assert.equal(retried.status,200);
assert.deepEqual(await retried.json(),{tracking_number:'1ZFIXTURE12345678'});
assert.equal(shippoTransactions,1);
assert.equal(mailDispatches,1);

const frontendContracts=[
 ['store-order-operations','batch'],
 ['store-order-operations','rates'],
 ['store-order-operations','buy'],
 ['store-order-operations','recover'],
 ['store-order-operations','refund_label'],
 ['store-order-operations','sync'],
 ['live-shipment-tracking','shipped'],
 ['live-shipment-tracking','email']
];
for(const [endpoint,action] of frontendContracts){
 assert.ok(admin.includes(`ownerAction("${endpoint}"`),`admin must call ${endpoint}`);
 assert.ok(admin.includes(`action:"${action}"`),`admin must retain ${action} action`);
}
assert.match(source,/!\["rates","buy","recover","refund_label"\]\.includes\(input\.action\)/);
assert.match(tracking,/!\["shipped","email"\]\.includes\(d\.action\)/);
assert.equal(calls.filter(call=>call.url.includes('/auth/v1/user')).length,5);
console.log('PASS admin owner/AAL2 guard, rates and label purchase response contracts, retry safety, and frontend action compatibility');
