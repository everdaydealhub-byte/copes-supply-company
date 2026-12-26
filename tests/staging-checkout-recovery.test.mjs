import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {createMixedQuote,QuoteError} from '../supabase/functions/staging-controlled-checkout/mixed-quote.js';
import {createMixedCheckout,MixedPaymentError} from '../supabase/functions/staging-controlled-checkout/mixed-payment.js';

const stage='https://bclnypsfhfmsgyoapjxt.supabase.co';
const origin='https://staging-preview.copes-supply-company.pages.dev';
const tester='12345678-1234-4234-8234-123456789abc';
const ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003'];
const policy='2026-12-21.prelaunch-v1';

function harness({authActor=tester,authEmail="fixture@example.invalid",invited=true,confirmed=true}={}){
 const attempts=new Map(),sessions=new Map();
 const calls={reserve:0,quote:0,create:0,bind:0};
 let failBind=false,failCreateAfter=false,failProduct=false,failQuote=false,emptyQuote=false,failReserveAfter=false,failPreflightRetry=false,losePreflightResponse=false,claimCount=0,productWait,provider,controller;
 const token=()=>`20000000-0000-4000-8000-${String(++claimCount).padStart(12,'0')}`;
 const env={SUPABASE_URL:stage,SUPABASE_SERVICE_ROLE_KEY:'fixture-service',SUPABASE_ANON_KEY:'fixture-anon',
  STAGING_CHECKOUT_ROLLOUT_ENABLED:'true',STAGING_TEST_MAIL_RECIPIENT:'fixture@example.invalid',STRIPE_TEST_SECRET_KEY:'sk_test_fixture',SHIPPO_TEST_API_KEY:'shippo_test_fixture'};
 const ok=data=>Response.json(data);
 const api=async(url,options={})=>{
  url=String(url);
  if(url===stage+'/auth/v1/user')return ok({id:authActor,email:authEmail,email_confirmed_at:confirmed?"yes":null});
  if(url.includes('/rest/v1/staging_customer_access?'))return ok(invited?[{user_id:authActor}]:[]);
  if(url===stage+'/functions/v1/staging-provider-probe')return provider(new Request(url,options));
  if(url.includes('/rest/v1/products?')){
   if(productWait)await productWait;
   return failProduct?new Response('',{status:503}):ok([{name:'100 pack',price:'12.99'}]);
  }
  if(url==='https://api.goshippo.com/shipments/'){
   calls.quote++;
   if(failQuote)return new Response('',{status:503});
   if(emptyQuote)return ok({test:true,rates:[]});
   return ok({test:true,rates:[{test:true,currency:'USD',provider:'UPS',amount:'6.56',object_id:'a'.repeat(32),servicelevel:{name:'Ground'}}]});
  }
  if(url.startsWith(stage+'/rest/v1/rpc/')){
   const name=url.split('/').at(-1),d=JSON.parse(options.body);
   if(name==='staging_checkout_attempt_begin'){
    let a=[...attempts.values()].find(x=>x.actor===d.p_actor&&x.state!=='terminal');
    a??=attempts.get(d.p_id);
    if(a&&(a.actor!==d.p_actor||a.mode!==d.p_mode||a.language!==d.p_language))return new Response('',{status:409});
    if(a){
     if((a.state==='retryable'||(a.state==='creating'&&a.expired))&&!a.params&&!a.session&&!a.orderStatus&&!a.holdState){
      a.state='creating';a.expired=false;a.preflightToken=token();return ok({id:a.id,created:true,state:a.state,preflight_token:a.preflightToken});
     }
     return ok({id:a.id,created:false,state:a.state,session_id:a.session,checkout_params:a.params,
      order_status:a.orderStatus,hold_state:a.holdState,bound_session:a.session,hold_session:a.session});
    }
    assert.equal(d.p_policy,policy);
    a={id:d.p_id,actor:d.p_actor,mode:d.p_mode,language:d.p_language,state:'creating',preflightToken:token()};
    attempts.set(a.id,a);return ok({id:a.id,created:true,state:a.state,preflight_token:a.preflightToken});
   }
   if(name==='staging_checkout_attempt_preflight_retry'){
    if(failPreflightRetry)return new Response('',{status:503});
    const a=attempts.get(d.p_id);
    if(!a||a.state!=='creating'||a.preflightToken!==d.p_token||a.params||a.session||a.orderStatus||a.holdState)return ok(false);
    a.state='retryable';
    return losePreflightResponse?new Response('',{status:503}):ok(true);
   }
   if(name==='staging_checkout_attempt_reserve'){
    const a=attempts.get(d.p_order);
    if(!a||a.state!=='creating'||a.preflightToken!==d.p_token||a.params||a.session||a.orderStatus||a.holdState||
       a.language!==d.p_language||d.p_policy!==policy||(a.mode==='guest'?d.p_user!==null:d.p_user!==a.actor))return new Response('',{status:409});
    calls.reserve++;
    a.orderStatus='pending';a.holdState='reserved';
    if(failReserveAfter)return new Response('',{status:503});
    return ok({order_id:a.id,subtotal_cents:1299,shipping_cents:d.p_shipping,total_cents:1299+d.p_shipping});
   }
   if(name==='staging_auto_mail_enable')return ok(true);
   if(name==='staging_checkout_attempt_snapshot'){
    const a=attempts.get(d.p_id);
    if(!a||a.state!=='creating'||!d.p_token||a.preflightToken!==d.p_token||a.params)return ok(false);
    a.params=d.p_params;a.rate=d.p_rate;a.shipping=d.p_cents;return ok(true);
   }
   if(name==='staging_checkout_attempt_bind'){
    calls.bind++;if(failBind)return new Response('',{status:500});
    const a=attempts.get(d.p_id);a.state='ready';a.session=d.p_session;return ok(true);
   }
   if(name==='staging_checkout_attempt_lookup'){
    const a=attempts.get(d.p_id);
    return ok(a?{id:a.id,state:a.state,checkout_params:a.params,order_status:a.orderStatus,
     hold_state:a.holdState,bound_session:a.session,hold_session:a.session}:null);
   }
   if(name==='staging_checkout_attempt_terminal'){
    const a=attempts.get(d.p_id);
    if(a.session!==d.p_session||!((['paid','refunded'].includes(a.orderStatus)&&a.holdState==='deducted')||(a.orderStatus==='expired'&&a.holdState==='released')))return ok(false);
    a.state='terminal';return ok(true);
   }
   throw Error('Unexpected mocked RPC: '+name);
  }
  if(url==='https://api.stripe.com/v1/checkout/sessions'){
   calls.create++;
   const body=options.body,order=body.get('client_reference_id');
   assert.equal(options.headers['Idempotency-Key'],'staging-linked-v2-'+order);
   const id='cs_test_fixture_'+calls.create,metadata={};
   for(const [key,value] of body)if(key.startsWith('metadata['))metadata[key.slice(9,-1)]=value;
   const session={id,livemode:false,status:'open',payment_status:'unpaid',client_reference_id:order,
    currency:'usd',metadata,amount_subtotal:1299,amount_total:1955,url:'https://checkout.stripe.com/c/pay/'+id};
   sessions.set(id,session);if(failCreateAfter)throw Error('Synthetic lost Stripe response');return ok(session);
  }
  if(url.startsWith('https://api.stripe.com/v1/checkout/sessions/')){
   const session=sessions.get(url.split('/').at(-1));if(!session)throw Error('Unknown fixture session');
   return ok(session);
  }
  throw Error('Unexpected network request: '+url);
 };
 const common={fetch:api,Request,Response,URL,URLSearchParams,AbortSignal,console};
 const load=(file,set)=>vm.runInNewContext(fs.readFileSync(file,'utf8').replace(/^import \{(?:createMixedQuote,QuoteError|createMixedCheckout,MixedPaymentError)\} from "\.\/mixed-(?:quote|payment)\.js";\n/gm,''),{
  ...common,createMixedQuote,QuoteError,createMixedCheckout,MixedPaymentError,Deno:{env:{get:key=>env[key]},serve:handler=>set(handler)}
 },{filename:file});
 load('supabase/functions/staging-provider-probe/index.js',h=>provider=h);
 load('supabase/functions/staging-controlled-checkout/index.js',h=>controller=h);
 const send=(id,mode='guest')=>controller(new Request(stage+'/functions/v1/staging-controlled-checkout',{
  method:'POST',headers:{origin,authorization:'Bearer fixture-user','Content-Type':'application/json'},
  body:JSON.stringify({action:'checkout',attempt_id:id,mode,items:[{sku:'jp-100',quantity:1}],
   confirm_test_only:true,policy_acknowledged:true,policy_version:policy,policy_language:'en'})
 }));
 const reconcile=(order,session,authorized=true)=>provider(new Request(stage+'/functions/v1/staging-provider-probe',{
  method:'POST',headers:{authorization:authorized?'Bearer fixture-service':'Bearer fixture-user','Content-Type':'application/json'},
  body:JSON.stringify({action:'checkout-reconcile-linked',confirm_test_only:true,order_id:order,session_id:session})
 }));
 const legacyCheckout=()=>provider(new Request(stage+'/functions/v1/staging-provider-probe',{
  method:'POST',headers:{authorization:'Bearer fixture-service','Content-Type':'application/json'},
  body:JSON.stringify({action:'checkout-create',policy_acknowledged:true,policy_version:policy,policy_language:'en',mode:'guest'})
 }));
 const preflightRetry=(id,t)=>api(stage+'/rest/v1/rpc/staging_checkout_attempt_preflight_retry',{body:JSON.stringify({p_id:id,p_token:t})});
 const snapshot=(id,t)=>api(stage+'/rest/v1/rpc/staging_checkout_attempt_snapshot',{body:JSON.stringify({p_id:id,p_token:t,p_rate:'a'.repeat(32),p_cents:656,p_params:'fixture'})});
 return {send,reconcile,legacyCheckout,preflightRetry,snapshot,attempts,sessions,calls,
  configuration:()=>controller(new Request(stage+"/functions/v1/staging-controlled-checkout",{method:"POST",headers:{origin,authorization:"Bearer fixture-user","Content-Type":"application/json"},body:JSON.stringify({action:"configuration"})})),
  disableRollout:()=>{delete env.STAGING_CHECKOUT_ROLLOUT_ENABLED;},
  directCreate:()=>provider(new Request(stage+'/functions/v1/staging-provider-probe',{method:'POST',headers:{authorization:'Bearer fixture-service','Content-Type':'application/json'},body:JSON.stringify({action:'checkout-create-linked'})})),
  setFailBind:value=>{failBind=value;},setFailCreateAfter:value=>{failCreateAfter=value;},
  setFailProduct:value=>{failProduct=value;},setFailQuote:value=>{failQuote=value;},
  setEmptyQuote:value=>{emptyQuote=value;},setFailReserveAfter:value=>{failReserveAfter=value;},
  setFailPreflightRetry:value=>{failPreflightRetry=value;},
  setLosePreflightResponse:value=>{losePreflightResponse=value;},
  expireClaim:id=>{attempts.get(id).expired=true;},
  pauseProduct(){let release;productWait=new Promise(resolve=>{release=resolve;});return ()=>{productWait=null;release();};}};
}

test('legacy guest-test-v1 checkout is rejected without creating a Stripe session',async()=>{
 const h=harness(),response=await h.legacyCheckout();
 assert.equal(response.status,410);
 assert.match((await response.json()).error,/guest-test-v1 checkout is disabled/);
 assert.deepEqual(h.calls,{reserve:0,quote:0,create:0,bind:0});
 assert.equal(h.sessions.size,0);
});

test('retry resumes the same open session; a paid attempt permits a new order',async()=>{
 const h=harness();
 let r=await h.send(ids[0]);assert.equal(r.status,200);const first=await r.json();
 assert.equal(first.state,'ready');assert.equal(first.attempt_id,ids[0]);
 r=await h.send(ids[0]);assert.equal(r.status,200);assert.equal((await r.json()).url,first.url);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
 const a=h.attempts.get(ids[0]),session=h.sessions.get(a.session);
 assert.equal(a.rate,'a'.repeat(32));assert.equal(a.shipping,656);
 assert.match(a.params,/metadata%5Bstaging_paid_rate_id%5D=/);
 session.status='complete';session.payment_status='paid';a.orderStatus='paid';a.holdState='deducted';
 r=await h.send(ids[0]);assert.equal((await r.json()).state,'terminal');
 r=await h.send(ids[1]);assert.equal((await r.json()).state,'ready');
 assert.equal(h.calls.create,2);assert.equal(h.calls.reserve,2);
 assert.equal(a.orderStatus,'paid');assert.equal(a.holdState,'deducted');
});

test('a lost local attempt ID resolves to the existing server-side attempt',async()=>{
 const h=harness();const first=await (await h.send(ids[0])).json();
 const recovered=await (await h.send(ids[1])).json();
 assert.equal(recovered.attempt_id,ids[0]);assert.equal(recovered.url,first.url);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('recovery verifies every saved cart line and quantity',async()=>{
 const h=harness();assert.equal((await h.send(ids[0])).status,200);
 const a=h.attempts.get(ids[0]),session=h.sessions.get(a.session),params=new URLSearchParams(a.params);
 params.set('line_items[0][quantity]','2');
 params.set('line_items[1][price_data][currency]','usd');
 params.set('line_items[1][price_data][unit_amount]','400');
 params.set('line_items[1][price_data][product_data][name]','Second item');
 params.set('line_items[1][quantity]','3');
 a.params=params.toString();session.amount_subtotal=3798;session.amount_total=4454;
 assert.equal((await h.send(ids[0])).status,200);
 session.amount_subtotal=2598;session.amount_total=3254;
 assert.equal((await h.send(ids[0])).status,409);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('recovery rejects malformed saved cart amounts and line indexes',async()=>{
 const h=harness();assert.equal((await h.send(ids[0])).status,200);
 const a=h.attempts.get(ids[0]),original=a.params;
 for(const [key,value] of [
  ['line_items[0][quantity]','0'],
  ['line_items[0][price_data][unit_amount]','1e3'],
  ['line_items[2][quantity]','1'],
  ['line_items[0][price]','price_unverified'],
  ['line_items[0][price_data][unit_amount]','9007199254740992']
 ]){
  const params=new URLSearchParams(original);params.set(key,value);a.params=params.toString();
  assert.equal((await h.send(ids[0])).status,409,key);
 }
 const duplicate=new URLSearchParams(original);duplicate.append('line_items[0][quantity]','1');a.params=duplicate.toString();
 assert.equal((await h.send(ids[0])).status,409);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('product lookup failure is retryable without an order, hold, or Stripe session',async()=>{
 const h=harness();h.setFailProduct(true);
 const failed=await h.send(ids[0]);assert.equal(failed.status,200);
 assert.deepEqual(await failed.json(),{test_only:true,attempt_id:ids[0],state:'retryable'});
 const attempt=h.attempts.get(ids[0]),firstToken=attempt.preflightToken;
 assert.equal(attempt.state,'retryable');assert.deepEqual(h.calls,{reserve:0,quote:0,create:0,bind:0});
 h.setFailProduct(false);
 const retry=await h.send(ids[0]);assert.equal(retry.status,200);
 assert.equal((await retry.json()).attempt_id,ids[0]);assert.notEqual(attempt.preflightToken,firstToken);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('Shippo quote failure is retryable without an order, hold, or Stripe session',async()=>{
 const h=harness();h.setFailQuote(true);
 const failed=await h.send(ids[0]);assert.equal(failed.status,200);
 assert.equal((await failed.json()).state,'retryable');
 assert.deepEqual(h.calls,{reserve:0,quote:1,create:0,bind:0});
 h.setFailQuote(false);
 assert.equal((await (await h.send(ids[0])).json()).state,'ready');
 assert.deepEqual(h.calls,{reserve:1,quote:2,create:1,bind:1});
});

test('a successful Shippo response without an eligible rate is retryable',async()=>{
 const h=harness();h.setEmptyQuote(true);
 assert.equal((await (await h.send(ids[0])).json()).state,'retryable');
 assert.deepEqual(h.calls,{reserve:0,quote:1,create:0,bind:0});
 h.setEmptyQuote(false);
 assert.equal((await (await h.send(ids[0])).json()).state,'ready');
 assert.deepEqual(h.calls,{reserve:1,quote:2,create:1,bind:1});
});

test('retryable attempts with any payment or reservation artifact remain blocked',async()=>{
 for(const [field,value] of [['orderStatus','pending'],['holdState','reserved'],['params','fixture'],['session','cs_test_fixture']]){
  const h=harness();h.setFailProduct(true);
  assert.equal((await (await h.send(ids[0])).json()).state,'retryable');
  const attempt=h.attempts.get(ids[0]),token=attempt.preflightToken;
  attempt[field]=value;h.setFailProduct(false);
  assert.equal((await h.send(ids[0])).status,409,field);
  assert.equal(attempt.state,'retryable',field);
  assert.equal(attempt.preflightToken,token,field);
  assert.deepEqual(h.calls,{reserve:0,quote:0,create:0,bind:0},field);
 }
});

test('an ambiguous reservation failure stays blocked and does not create another hold',async()=>{
 const h=harness();h.setFailReserveAfter(true);
 assert.equal((await h.send(ids[0])).status,409);
 h.setFailReserveAfter(false);h.expireClaim(ids[0]);
 assert.equal((await h.send(ids[0])).status,409);
 assert.equal(h.attempts.get(ids[0]).state,'creating');
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:0,bind:0});
});

test('a stale worker cannot reserve after crash recovery rotates its claim',async()=>{
 const h=harness(),release=h.pauseProduct(),first=h.send(ids[0]);
 await new Promise(resolve=>setImmediate(resolve));
 const oldToken=h.attempts.get(ids[0]).preflightToken;
 h.expireClaim(ids[0]);
 const recovered=h.send(ids[0]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.notEqual(h.attempts.get(ids[0]).preflightToken,oldToken);
 assert.equal(await (await h.snapshot(ids[0],oldToken)).json(),false);
 assert.equal(h.attempts.get(ids[0]).params,undefined);
 assert.equal((await h.send(ids[1])).status,409);
 release();
 assert.equal((await first).status,409);
 assert.equal((await (await recovered).json()).state,'ready');
 assert.deepEqual(h.calls,{reserve:1,quote:2,create:1,bind:1});
});

test('a second crash before reservation can be recovered after another claim expires',async()=>{
 const h=harness();h.setFailProduct(true);h.setFailPreflightRetry(true);
 assert.equal((await h.send(ids[0])).status,409);
 const first=h.attempts.get(ids[0]).preflightToken;
 h.expireClaim(ids[0]);
 assert.equal((await h.send(ids[0])).status,409);
 const second=h.attempts.get(ids[0]).preflightToken;
 assert.notEqual(second,first);
 h.setFailProduct(false);h.setFailPreflightRetry(false);h.expireClaim(ids[0]);
 assert.equal((await (await h.send(ids[0])).json()).state,'ready');
 assert.notEqual(h.attempts.get(ids[0]).preflightToken,second);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('failed preflight reset stays blocked instead of guessing that a retry is safe',async()=>{
 const h=harness();h.setFailProduct(true);h.setFailPreflightRetry(true);
 assert.equal((await h.send(ids[0])).status,409);
 h.setFailProduct(false);h.setFailPreflightRetry(false);
 assert.equal((await h.send(ids[0])).status,409);
 assert.deepEqual(h.calls,{reserve:0,quote:0,create:0,bind:0});
});

test('a lost preflight reset response safely retries the same attempt',async()=>{
 const h=harness();h.setFailProduct(true);h.setLosePreflightResponse(true);
 assert.equal((await h.send(ids[0])).status,409);
 assert.equal(h.attempts.get(ids[0]).state,'retryable');
 h.setFailProduct(false);h.setLosePreflightResponse(false);
 const recovered=await (await h.send(ids[0])).json();
 assert.equal(recovered.state,'ready');assert.equal(recovered.attempt_id,ids[0]);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('concurrent retries and stale preflight resets cannot start duplicate checkouts',async()=>{
 const h=harness();h.setFailProduct(true);
 let release=h.pauseProduct(),first=h.send(ids[0]);
 await new Promise(resolve=>setImmediate(resolve));
 const oldToken=h.attempts.get(ids[0]).preflightToken;
 assert.equal((await h.send(ids[1])).status,409);
 release();assert.equal((await (await first).json()).state,'retryable');
 h.setFailProduct(false);release=h.pauseProduct();first=h.send(ids[0]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.notEqual(h.attempts.get(ids[0]).preflightToken,oldToken);
 assert.equal(await (await h.preflightRetry(ids[0],oldToken)).json(),false);
 assert.equal((await h.send(ids[1])).status,409);
 release();assert.equal((await (await first).json()).state,'ready');
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('ambiguous bind failure blocks retries and new IDs in the same mode',async()=>{
 const h=harness();h.setFailBind(true);
 assert.equal((await h.send(ids[0])).status,409);
 h.setFailBind(false);h.expireClaim(ids[0]);
 assert.equal((await h.send(ids[0])).status,409);
 assert.equal((await h.send(ids[1])).status,409);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('a lost Stripe creation response blocks retries without creating another session',async()=>{
 const h=harness();h.setFailCreateAfter(true);
 assert.equal((await h.send(ids[0])).status,409);
 h.setFailCreateAfter(false);h.expireClaim(ids[0]);
 assert.equal((await h.send(ids[0])).status,409);
 assert.equal((await h.send(ids[1])).status,409);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:0});
});

test('service reconciliation binds only the matching open unpaid session',async()=>{
 const h=harness();h.setFailBind(true);
 assert.equal((await h.send(ids[0])).status,409);
 h.setFailBind(false);
 const session=[...h.sessions.values()][0];
 assert.equal((await h.reconcile(ids[0],session.id,false)).status,403);
 session.status='complete';session.payment_status='paid';
 assert.equal((await h.reconcile(ids[0],session.id)).status,409);
 session.status='open';session.payment_status='unpaid';
 const reconciled=await h.reconcile(ids[0],session.id);
 assert.equal(reconciled.status,200);assert.equal((await reconciled.json()).state,'ready');
 const retry=await h.send(ids[0]);assert.equal(retry.status,200);
 assert.equal((await retry.json()).url,session.url);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:2});
});

test('mismatched recovered session parameters are blocked',async()=>{
 const h=harness();assert.equal((await h.send(ids[0])).status,200);
 const session=h.sessions.get(h.attempts.get(ids[0]).session);
 session.metadata.staging_paid_rate_id='b'.repeat(32);
 assert.equal((await h.send(ids[0])).status,409);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('guest and account modes are isolated; expired or refunded sessions are not resumed',async()=>{
 const h=harness();
 assert.equal((await h.send(ids[0],'guest')).status,200);
 assert.equal((await h.send(ids[1],'account')).status,409);
 const guest=h.attempts.get(ids[0]);
 const gs=h.sessions.get(guest.session);gs.status='expired';gs.payment_status='unpaid';guest.orderStatus='expired';guest.holdState='released';
 assert.equal((await (await h.send(ids[0],'guest')).json()).state,'terminal');
 assert.equal((await h.send(ids[1],'account')).status,200);
 const account=h.attempts.get(ids[1]);assert.notEqual(guest.session,account.session);
 const as=h.sessions.get(account.session);as.status='complete';as.payment_status='paid';account.orderStatus='refunded';account.holdState='deducted';
 assert.equal((await (await h.send(ids[1],'account')).json()).state,'terminal');
 assert.equal(h.calls.create,2);
});

test('parallel requests create at most one reservation and session',async()=>{
 const h=harness();
 const results=await Promise.all([h.send(ids[0]),h.send(ids[0]),h.send(ids[1])]);
 assert.equal(results.filter(r=>r.status===200).length,1);
 assert.deepEqual(h.calls,{reserve:1,quote:1,create:1,bind:1});
});

test('frontend preserves retryable attempts over refresh and clears only after terminal confirmation',async()=>{
 const values=new Map(),requests=[],redirects=[];
 let generated=0,terminal=false,retryable=true;
 const storage={
  getItem:key=>values.get(key)??null,
  setItem:(key,value)=>values.set(key,value),
  removeItem:key=>values.delete(key)
 };
 async function openPage(){
  const root={children:[],append(node){this.children.push(node);}};
  const element=tag=>({tag,children:[],style:{},checked:false,hidden:false,disabled:false,
   append(...nodes){this.children.push(...nodes);},setAttribute(){},remove(){}});
  const document={documentElement:{lang:'en'},createElement:element,createTextNode:text=>({textContent:text}),
   getElementById:id=>id==='checkout-preparation'?root:null};
  const account={user:{id:tester},db:{auth:{getSession:async()=>({data:{session:{access_token:'fixture-user'}}})}}};
  const window={copeCustomer:{open:async()=>account},copeStagingCheckoutItems:()=>[{sku:'jp-100',quantity:1}]};
  const fetch=async(_url,options)=>{
   const body=JSON.parse(options.body);if(body.action==='configuration')return Response.json({test_only:true});
   requests.push(body);
   return Response.json(retryable?{test_only:true,attempt_id:body.attempt_id,state:'retryable'}:terminal?{test_only:true,attempt_id:body.attempt_id,state:'terminal'}:
    {test_only:true,attempt_id:body.attempt_id,state:'ready',url:'https://checkout.stripe.com/c/pay/cs_test_fixture'});
  };
  vm.runInNewContext(fs.readFileSync('staging-controlled-checkout.js','utf8'),{
   window,document,localStorage:storage,crypto:{randomUUID:()=>ids[generated++]},fetch,
   location:{search:'?controlled_checkout=1',assign:url=>redirects.push(url)},URL,URLSearchParams
  });
  await new Promise(resolve=>setImmediate(resolve));
  const panel=root.children[0],ack=panel.children[3].children[0],consent=panel.children[4].children[0],button=panel.children[5];
  ack.checked=true;consent.checked=true;ack.onchange();
  return button;
 }
 let button=await openPage();await button.onclick();
 assert.equal(redirects.length,0);assert.equal(requests[0].attempt_id,ids[0]);
 retryable=false;
 button=await openPage();await button.onclick();
 button=await openPage();await button.onclick();
 assert.equal(requests[1].attempt_id,ids[0]);assert.equal(requests[2].attempt_id,ids[0]);assert.equal(generated,1);
 assert.equal(redirects.length,2);
 terminal=true;button=await openPage();await button.onclick();
 terminal=false;button=await openPage();await button.onclick();
 assert.equal(requests[4].attempt_id,ids[1]);assert.equal(generated,2);
});

test("mixed browser quote and selected rate persist across ambiguous retry without a new order",async()=>{
 const values=new Map(),requests=[],redirects=[];let generated=0,fail=true;
 const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const quote_id=ids[1],rate_id=ids[2];
 async function open(){
  const element=tag=>({tag,children:[],style:{},checked:false,hidden:false,disabled:false,value:"",
   append(...nodes){this.children.push(...nodes);},setAttribute(){},remove(){},
   insertBefore(node,before){this.children.splice(this.children.indexOf(before),0,node);},replaceChildren(){this.children=[];}});
  const root=element("root");
  const document={documentElement:{lang:"en"},createElement:element,createTextNode:text=>({textContent:text}),getElementById:id=>id==="checkout-preparation"?root:null};
  const account={user:{id:tester},db:{auth:{getSession:async()=>({data:{session:{access_token:"fixture-user"}}})}}};
  const window={copeCustomer:{open:async()=>account},copeStagingCheckoutItems:()=>[{sku:"jp-100",quantity:2},{sku:"tool",quantity:1}]};
  const fetch=async(_url,o)=>{
   const b=JSON.parse(o.body);if(b.action==="configuration")return Response.json({test_only:true,mixed_checkout_enabled:true});
   requests.push(b);
   if(b.action==="mixed-quote")return Response.json({test_only:true,quote_id,cart_fingerprint:"fixture",rates:[{carrier:"USPS",service:"Ground",cents:500,rate_id}]});
   return fail?Response.json({error:"Ambiguous session"}, {status:503}):Response.json({test_only:true,state:"ready",attempt_id:b.attempt_id,url:"https://checkout.stripe.com/c/pay/cs_test_fixture"});
  };
  vm.runInNewContext(fs.readFileSync("staging-controlled-checkout.js","utf8"),{window,document,localStorage:storage,crypto:{randomUUID:()=>ids[generated++]},fetch,location:{search:"?controlled_checkout=1",assign:url=>redirects.push(url)},URL,URLSearchParams});
  await new Promise(r=>setImmediate(r));
  const p=root.children[0],ack=p.children[3].children[0],consent=p.children[4].children[0],quoteButton=p.children.find(x=>x.textContent==="Get TEST shipping rates"),button=p.children.find(x=>x.textContent==="Proceed to TEST checkout");
  p.children[2].value="guest";ack.checked=true;consent.checked=true;ack.onchange();
  return {ack,quoteButton,button};
 }
 let p=await open();await p.quoteButton.onclick();p.ack.checked=true;p.ack.onchange();await p.button.onclick();
 assert.equal(requests[0].action,"mixed-quote");assert.equal(requests[1].attempt_id,ids[0]);assert.equal(redirects.length,0);assert.equal(generated,1);
 fail=false;p=await open();assert.equal(p.quoteButton.disabled,true);await p.button.onclick();
 assert.equal(requests[2].attempt_id,ids[0]);assert.equal(requests[2].quote_id,quote_id);assert.equal(requests[2].rate_id,rate_id);assert.equal(generated,1);assert.equal(redirects.length,1);
});

test('maintenance gate blocks browser and direct provider creation without any reservations',async()=>{
 const h=harness();h.disableRollout();assert.equal((await h.send(ids[0])).status,503);assert.equal((await h.directCreate()).status,503);assert.deepEqual(h.calls,{reserve:0,quote:0,create:0,bind:0});
});


test("explicit invited checkout identity is separate from fixed test-mail recipient without expanding to arbitrary invitees",async()=>{
 const authActor="45af2d8f-d5e1-466f-a027-87d266630b38",authEmail="different@example.invalid";
 assert.equal((await harness({authActor,authEmail}).configuration()).status,200);
 assert.equal((await harness({authActor,authEmail,invited:false}).configuration()).status,403);
 assert.equal((await harness({authActor,authEmail,confirmed:false}).configuration()).status,403);
 assert.equal((await harness({authEmail}).configuration()).status,403);
});
