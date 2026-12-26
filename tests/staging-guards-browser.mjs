import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const root=process.env.STORE_ROOT||'.';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
const mock=String.raw`
window.supabase={createClient(_url,_key,options){
 const storage=options.auth.storageKey;
 window.fixtureStorageKey=storage;
 const user={id:'fixture-user',email:'invited@example.invalid',email_confirmed_at:'2026-01-01'};
 const session=()=>localStorage.getItem(storage)?{user}:null;
 return {
  auth:{
   getSession:async()=>({data:{session:session()}}),
   getUser:async()=>({data:{user:session()?.user||null}}),
   signInWithPassword:async()=>{localStorage.setItem(storage,'signed-in');return {data:{user}};},
   signOut:async()=>{localStorage.removeItem(storage);return {};},
  },
  from(table){
   const query={
    select(){return query;},eq(){return query;},order(){return query;},limit(){return query;},
    maybeSingle:async()=>({data:window.fixtureInvited?{user_id:user.id}:null}),
    then(resolve,reject){
     const data=table==='customer_cart_items'?[{sku:'fixture-sku',quantity:2}]:
      table==='customer_order_summaries'?[{order_id:'fixture-order',created_at:'2026-01-01',status:'paid',paid_at:'2026-01-01',items:[{sku:'fixture-sku',name:'Fixture product',quantity:2,unit_cents:500}],subtotal_cents:900,total_cents:900}]:[];
     return Promise.resolve({data}).then(resolve,reject);
    }
   };
   return query;
  }
 };
}};`;

async function fixture(invited){
 const context=await browser.newContext();
 await context.addInitScript(value=>{window.fixtureInvited=value;},invited);
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.hostname==='bclnypsfhfmsgyoapjxt.supabase.co'){
   if(u.pathname.includes('storefront_customer_account_gate'))return route.fulfill({json:[{enabled:true}]});
   if(u.pathname.endsWith('/rest/v1/products'))return route.fulfill({json:[{sku:'fixture-sku',name:'Fixture product',active:true,price:5}]});
   if(u.pathname.endsWith('/rpc/storefront_inventory_status'))return route.fulfill({json:{}});
   if(u.pathname.endsWith('/rpc/storefront_cart_available'))return route.fulfill({json:true});
   return route.fulfill({status:404,body:''});
  }
  if(u.hostname!=='fixture.invalid')return route.fulfill({status:404,body:''});
  if(u.pathname.includes('vendor/supabase-js'))return route.fulfill({contentType:'text/javascript',body:mock});
  const file=decodeURIComponent(u.pathname).replace(/^\/+/,'');
  if(!/^[a-z0-9_.-]+\.(html|css|js|mjs)$/i.test(file))return route.fulfill({status:404});
  try{return route.fulfill({body:await fs.readFile(path.join(root,file)),contentType:file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript'});}
  catch{return route.fulfill({status:404});}
 });
 return {context,page:await context.newPage()};
}

try{
 const invited=await fixture(true),p=invited.page;
 await p.goto('https://fixture.invalid/account.html');
 await p.getByRole('button',{name:'Sign in',exact:true}).waitFor();
 assert.equal(await p.getByRole('button',{name:'Create account'}).count(),0);
 assert.match(await p.locator('#customer-auth').innerText(),/invitation only/i);
 assert.equal(await p.evaluate(()=>window.fixtureStorageKey),'copes-staging-customer-auth-v1');
 const denied=await p.evaluate(async()=>[
  (await fetch('https://bclnypsfhfmsgyoapjxt.supabase.co/auth/v1/signup',{method:'POST'})).status,
  (await fetch('https://qpaygnrzcwtrcbumfhvi.supabase.co/rest/v1/products')).status
 ]);
 assert.deepEqual(denied,[403,403]);
 await p.getByLabel('Email address',{exact:true}).fill('invited@example.invalid');
 await p.getByLabel('Password',{exact:true}).fill('fixture-password');
 await p.getByRole('button',{name:'Sign in',exact:true}).click();
 await p.getByText('Saved cart',{exact:true}).waitFor();
 await p.getByText('Fixture product × 2',{exact:true}).first().waitFor();
 await p.getByText('View TEST receipt — no real charge',{exact:true}).waitFor();
 assert.equal(await p.locator('#staging-preview-banner').count(),1);
 await p.goto('https://fixture.invalid/index.html#cart');
 await p.locator('#staging-preview-banner').waitFor();
 assert.equal(await p.locator('#live-checkout-button').isDisabled(),true);
 assert.equal(await p.locator('#checkout-policy-ack').isDisabled(),true);
 await invited.context.close();

 const rejected=await fixture(false),q=rejected.page;
 await q.goto('https://fixture.invalid/account.html');
 await q.getByLabel('Email address',{exact:true}).fill('not-invited@example.invalid');
 await q.getByLabel('Password',{exact:true}).fill('fixture-password');
 await q.getByRole('button',{name:'Sign in',exact:true}).click();
 await q.getByText('Unable to complete this request. Check your information and try again.',{exact:true}).waitFor();
 assert.equal(await q.locator('#customer-dashboard').isHidden(),true);
 assert.equal(await q.evaluate(()=>localStorage.getItem('copes-staging-customer-auth-v1')),null);
 await rejected.context.close();
 console.log('PASS staging invitation checks, isolated auth, blocked signup/production requests, TEST receipt, and closed public checkout');
}finally{await browser.close();}
