import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
const root=process.env.STORE_ROOT||'.',source=await fs.readFile(path.join(root,'index.html'),'utf8');
assert.match(source,/const LIVE_STOREFRONT_READY=false/);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
const sku='jp-50',id='55555555-5555-4555-8555-555555555555';
let submitted=[];
async function fixture(width,height,enabled,locale='en'){
 const context=await browser.newContext({viewport:{width,height}});
 await context.addInitScript(()=>{localStorage.setItem('copes-cart-v2','{"jp-50":2}');});
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(p.endsWith('/rpc/storefront_inventory_status'))return route.fulfill({json:{[id]:true}});
  if(p.endsWith('/rpc/storefront_cart_available'))return route.fulfill({json:true});
  if(p.endsWith('/rest/v1/products'))return route.fulfill({json:[{id,sku,name:'Joint Protectors 50 Pack',category:'joint protectors',description:'Fixture',price:7.99,image_url:null,out_of_stock:false}]});
  if(p.endsWith('/live-shipping-rates'))return route.fulfill({json:{quote_id:'fixture-quote',rates:[{carrier:'UPS',service:'Ground',cents:800,rate_id:'fixture-rate'}],parcel_count:1}});
  if(p.endsWith('/live-cart-checkout')){submitted.push(route.request().postDataJSON());return route.fulfill({status:409,json:{error:'Synthetic checkout stopped; no payment'}});}
  if(p.includes('/rest/v1/'))return route.fulfill({json:[]});
  if(url.hostname!=='fixture.invalid')return route.fulfill({status:404});
  if(p==='/index.html')return route.fulfill({body:enabled?source.replace('const LIVE_STOREFRONT_READY=false','const LIVE_STOREFRONT_READY=true'):source,contentType:'text/html'});
  const file=decodeURIComponent(p).replace(/^\/+/,'');if(!/^[a-z0-9_.-]+\.(css|js|mjs)$/i.test(file))return route.fulfill({status:404});
  try{return route.fulfill({body:await fs.readFile(path.join(root,file)),contentType:file.endsWith('.css')?'text/css':'text/javascript'});}catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();page.on('pageerror',err=>console.error(err.message));await page.goto('https://fixture.invalid/index.html?lang='+locale+'#cart');
 await page.waitForFunction(()=>document.querySelector('#cart-items .cart-row')!==null,{},{timeout:15000});return {page,context};
}
async function selectShipping(p){
 await p.locator('#live-calculate-rates').click();await p.locator('input[name="live-shipping-rate"]').check();assert.equal(await p.locator('#checkout-policy-ack').isEnabled(),true);assert.equal(await p.locator('#live-checkout-button').isEnabled(),false);
}
try{
 const closed=await fixture(820,1100,false,'es-MX'),p=closed.page;
 assert.equal(await p.locator('#checkout-policy-ack').isEnabled(),false);
 assert.equal(await p.locator('#live-checkout-button').isEnabled(),false);
 assert.equal(await p.locator('#live-address-form [name="name"]').isDisabled(),true);
 assert.match(await p.locator('#checkout-policy-notice').textContent(),/aceptación de políticas/);
 assert.equal(await p.locator('#checkout-policy-disclosure a').count(),5);
 assert.equal(submitted.length,0);console.log('PASS tablet Spanish closed checkout, disabled policy checkbox and 5 disclosure links');
 for(const [width,height,locale] of [[390,844,'en'],[1300,900,'es-MX']]){
  const {page:q}=await fixture(width,height,true,locale);
  const ack=q.locator('#checkout-policy-ack'),button=q.locator('#live-checkout-button');
  assert.equal(await ack.isEnabled(),false);assert.equal(await button.isEnabled(),false);
  for(const [name,value] of Object.entries({name:'Synthetic Fixture',line1:'123 Fixture Street',city:'Fixture City',postal_code:'00000'}))await q.locator('#live-address-form [name="'+name+'"]').fill(value);
  await q.locator('#live-address-form [name="state"]').selectOption('TN');
  await selectShipping(q);await ack.check();assert.equal(await button.isEnabled(),true);
  await ack.uncheck();assert.equal(await button.isEnabled(),false);await ack.check();assert.equal(await button.isEnabled(),true);
  await q.locator('#live-address-form [name="postal_code"]').fill('00001');
  assert.equal(await ack.isChecked(),false);assert.equal(await ack.isEnabled(),false);assert.equal(await button.isEnabled(),false);
  await selectShipping(q);await ack.check();assert.equal(await button.isEnabled(),true);
  await button.click();await q.waitForFunction(()=>document.querySelector('#live-checkout-status').textContent.includes('Synthetic checkout stopped'));
  const request=submitted.at(-1);assert.deepEqual(request.items,[{sku,quantity:2}]);assert.equal(request.checkout_mode,'guest');assert.equal(request.policy_acknowledged,true);assert.equal(request.policy_version,'2026-12-21.prelaunch-v1');assert.equal(request.policy_language,locale);assert.equal(await button.isEnabled(),false);assert.equal(await ack.isChecked(),false);
  assert.equal(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  console.log('PASS '+width+' px: shipping required, explicit acknowledgment, reset on address change, exact version and language posted, payment blocked by mock');
 }
}finally{await browser.close();}
