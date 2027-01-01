import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync('store-analytics.js','utf8');
const origin='https://shopcopessupply.com';
function mock(url,initial=null,gpc=false,fetchFn=()=>{throw Error('unexpected request')}){
 const handlers={},nodes=[],messages=[],ls=new Map(),ss=new Map();
 if(initial)ls.set('copes-analytics-consent-v1',initial);
 let observerCb;
 function node(tag){
  const handlers={};let children=[];
  const e={tag,children,dataset:{},isConnected:true,hidden:false,append(...items){children.push(...items);},addEventListener(t,f){handlers[t]=f;},click(){handlers.click?.();},setAttribute(){},closest(){return null;},remove(){e.removed=true;},contentWindow:{postMessage(x,o){assert.equal(o,origin);messages.push(x);}}};nodes.push(e);return e;
 }
 const footer=node('footer'),body=node('body');
 const storage=m=>({getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)});
 const document={body,documentElement:{lang:'en'},referrer:'https://www.facebook.com/private?email=secret',createElement:node,querySelector:()=>footer,getElementById:id=>id==='catalog-concrete%20finishing%20tools'?{}:null,cookie:''};
 const w={location:new URL(url),document,navigator:{globalPrivacyControl:gpc},localStorage:storage(ls),sessionStorage:storage(ss),addEventListener:(t,f)=>(handlers[t]??=[]).push(f),IntersectionObserver:class{constructor(cb){observerCb=cb;}observe(){}disconnect(){}},URL,URLSearchParams,Date,AbortSignal,setTimeout,fetch:fetchFn};w.window=w;w.parent=w;
 const ctx=vm.createContext(w);new vm.Script(src).runInContext(ctx);
 const emit=(t,event)=>handlers[t]?.forEach(fn=>fn(event));
 return {w,nodes,messages,ls,ss,emit,observe:(card)=>observerCb?.([{isIntersecting:true,target:card}]),ready(){const f=nodes.find(n=>n.tag==='iframe'&&!n.removed);assert.ok(f);emit('message',{origin,source:f.contentWindow,data:{type:'copes-analytics-ready'}});},choose(label){nodes.find(n=>n.tag==='button'&&n.textContent===label).click();}};
}
const p={sku:'JP-100',analyticsName:'Joint protectors',price:1299};
let b=mock(origin+'/?product=JP-100&email=private%40example.com#cart');
assert.equal(b.nodes.some(n=>n.tag==='iframe'),false);b.w.copeAnalytics.add(p,1);assert.equal(b.messages.length,0);
b.choose('Allow analytics');b.ready();assert.equal(b.messages[0].event,'page_view');assert.equal(b.messages[0].context.page_location,origin+'/?view=cart');assert.equal(b.messages[0].context.page_referrer,'https://facebook.com/');
b.w.copeAnalytics.add(p,2);b.w.copeAnalytics.begin([[p,2]]);assert.equal(b.messages[1].params.value,25.98);assert.equal(b.messages[2].event,'begin_checkout');
let card={isConnected:true,closest:()=>null};b.w.copeAnalytics.observe(card,()=>p,true);b.observe(card);b.observe(card);assert.equal(b.messages.filter(x=>x.event==='view_item').length,1);
const session='cs_live_'+'A'.repeat(48);
b.w.copeAnalytics.rememberCheckout('https://checkout.stripe.com/c/pay/'+session+'#opaque');assert.ok(b.ss.get('copes-analytics-checkout-v1').includes(session));
assert.ok(!JSON.stringify(b.messages).includes(session));assert.ok(!JSON.stringify(b.messages).includes('private'));
b.choose('Decline');assert.equal(b.ss.size,0);assert.ok(b.nodes.find(n=>n.tag==='iframe').removed);b.w.copeAnalytics.add(p,1);assert.equal(b.messages.filter(x=>x.event==='add_to_cart').length,1);
b=mock(origin+'/', 'yes',true);assert.equal(b.nodes.some(n=>n.tag==='iframe'),false);
b=mock(origin+'/reviews.html?sku=JP-100#purchase=secret','yes');assert.equal(b.nodes.some(n=>n.tag==='iframe'),false);
console.log('Consent, privacy, cart, checkout and product event tests passed');
let handler;globalThis.Deno={serve:f=>{handler=f;},env:{get:k=>k==='SUPABASE_URL'?'https://example.supabase.co':'mock-secret'}};
const edge=fs.readFileSync('supabase/functions/analytics-confirmed-purchase/index.js','utf8');
const {receipt}=await import('data:text/javascript;base64,'+Buffer.from(edge).toString('base64'));
let dbCalls=0;
const row={items:[{sku:p.sku,name:p.analyticsName,unit_cents:1299,quantity:2}],subtotal_cents:2598,shipping_cents:700,tax_cents:215,customer_email:'private@example.com'};
let paid=false;globalThis.fetch=async (url,opt)=>{dbCalls++;const q=new URL(url).searchParams;assert.equal(q.get('status'),'eq.paid');assert.equal(q.get('stripe_session_id'),'eq.'+session);assert.equal(q.get('select'),'items,subtotal_cents,shipping_cents,tax_cents');return Response.json(paid?[row]:[]);};
const req=(s,from=origin)=>new Request('https://example.supabase.co/functions/v1/analytics-confirmed-purchase',{method:'POST',headers:{origin:from,'content-type':'application/json'},body:JSON.stringify({session:s})});
assert.equal((await handler(req('invalid'))).status,400);assert.equal((await handler(req(session,'https://other.example'))).status,403);assert.equal(dbCalls,0);assert.equal((await handler(req(session))).status,204);paid=true;
const result=await (await handler(req(session))).json();assert.equal(result.value,25.98);assert.equal(result.shipping,7);assert.equal(result.tax,2.15);assert.equal(result.transaction_id,(await receipt(row,session)).transaction_id);assert.ok(!JSON.stringify(result).includes('private'));assert.ok(!JSON.stringify(result).includes(session));assert.equal(await receipt({...row,subtotal_cents:100},session),null);
console.log('Receipt rejects invalid/foreign/unpaid orders and returns only verified totals and opaque deduplication ID');
