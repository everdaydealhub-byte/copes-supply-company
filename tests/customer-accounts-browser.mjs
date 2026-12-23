import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
const root=process.env.STORE_ROOT||'.';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
const backend={cart:[],favorites:[],addresses:[],orders:[],events:[]};
let opened=true;
const mock=String.raw`
window.supabase={createClient(_url,_key,options){
  const key=options.auth.storageKey;
  const session=()=>JSON.parse(localStorage.getItem(key)||'null');
  const send=async data=>(await fetch('https://fixture.invalid/mock',{method:'POST',body:JSON.stringify(data)})).json();
  const signIn=email=>{const user={id:email==='second@example.invalid'?'customer-b':'customer-a',email,email_confirmed_at:'2026-12-01'};localStorage.setItem(key,JSON.stringify({user}));return user;};
  const auth={
    getSession:async()=>({data:{session:session()}}),
    getUser:async()=>({data:{user:session()?.user||null}}),
    signInWithPassword:async({email})=>({data:{user:signIn(email)}}),
    signUp:async data=>{await send({event:'signup',redirect:data.options.emailRedirectTo});return {data:{session:null}};},
    resetPasswordForEmail:async(email,options)=>{await send({event:'reset',redirect:options.redirectTo});return {data:{}};},
    verifyOtp:async({email,token,type})=>{await send({event:'verify-recovery',email,token,type});if(token!=='123456')return {error:true};const user=signIn(email);return {data:{session:session(),user}};},
    exchangeCodeForSession:async code=>{if(code!=='synthetic-recovery')return {error:true};signIn('first@example.invalid');return {data:{session:session()}};},
    updateUser:async()=>{await send({event:'password-update'});return {data:{}};},
    signOut:async()=>{localStorage.removeItem(key);return {error:null};}
  };
  function from(table){
    let method='select',row,filter={},single=false;
    const b={select(){return b},eq(k,v){filter[k]=v;return b},order(){return b},limit(){return b},upsert(v){method='upsert';row=v;return b},delete(){method='delete';return b},single(){single=true;return b},then(resolve,reject){return send({table,method,row,filter,single,user:session()?.user?.id}).then(resolve,reject)}};
    return b;
  }
  return {auth,from};
}};
`;
async function fixture(width,height,guest=false,{accountGateFailure=false,savedReadsFail=false,signedIn=false}={}){
 const context=await browser.newContext({viewport:{width,height}});
 await context.addInitScript(({guest,signedIn})=>{if(guest&&!localStorage.getItem('fixture-seeded')){localStorage.setItem('fixture-seeded','1');localStorage.setItem('copes-cart-v2','{"fixture-sku":2}');localStorage.setItem('copes-owner-auth-v1','owner-fixture-unchanged');}if(signedIn)localStorage.setItem('copes-customer-auth-v1',JSON.stringify({user:{id:'customer-a',email:'first@example.invalid',email_confirmed_at:'2026-12-01'}}));},{guest,signedIn});
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.pathname==='/mock'){
   const d=JSON.parse(route.request().postData());if(d.event){backend.events.push(d);return route.fulfill({json:{}});}
   if(savedReadsFail&&['customer_cart_items','customer_favorites'].includes(d.table)&&d.method==='select')return route.fulfill({json:{error:true}});
   const map={customer_cart_items:'cart',customer_favorites:'favorites',customer_shipping_addresses:'addresses',customer_order_summaries:'orders'};
   const k=map[d.table];if(!k||!d.user)return route.fulfill({json:{error:true}});
   let rows=backend[k];const matches=r=>r.user_id===d.user&&Object.entries(d.filter).every(([name,value])=>r[name]===value);
   if(d.method==='upsert'){if(d.row.user_id!==d.user)return route.fulfill({json:{error:true}}); const key=d.row.sku!==undefined?'sku':'slot';rows=rows.filter(r=>r.user_id!==d.user||r[key]!==d.row[key]);rows.push(d.row);backend[k]=rows;return route.fulfill({json:{data:d.single?d.row:[d.row]}});}
   const result=rows.filter(matches);if(d.method==='delete')backend[k]=rows.filter(r=>!matches(r));return route.fulfill({json:{data:result}});
  }
  if(u.pathname.includes('/rest/v1/storefront_customer_account_gate'))return accountGateFailure?route.fulfill({status:503,json:{error:'fixture unavailable'}}):route.fulfill({json:[{enabled:opened}]});
  if(u.pathname.endsWith('/rpc/storefront_inventory_status'))return route.fulfill({json:{'fixture-id':true}});
  if(u.pathname.endsWith('/rpc/storefront_cart_available'))return route.fulfill({json:true});
  if(u.pathname.includes('/rest/v1/products'))return route.fulfill({json:[{id:'fixture-id',sku:'fixture-sku',name:'Fixture product',category:'chop saw blades',description:'Fixture',price:12.99,image_url:null,out_of_stock:false}]});
  if(u.pathname.includes('/rest/v1/'))return route.fulfill({json:[]});
  if(u.hostname!=='fixture.invalid')return route.fulfill({status:404,body:''});
  if(u.pathname.includes('vendor/supabase-js'))return route.fulfill({contentType:'text/javascript',body:mock});
  const file=decodeURIComponent(u.pathname).replace(/^\/+/,'');
  if(!/^[a-z0-9_.-]+\.(html|css|js|mjs)$/i.test(file))return route.fulfill({status:404});
  try{return route.fulfill({body:await fs.readFile(path.join(root,file)),contentType:file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript'});}catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();page.on('pageerror',e=>{console.error(e);});return {context,page};
}
const visible=async (p,text)=>p.getByText(text,{exact:true}).first().waitFor({state:'visible',timeout:10000});
async function login(p,email='first@example.invalid'){
 await p.getByLabel('Email address',{exact:true}).fill(email);
 await p.getByLabel('Password',{exact:true}).fill('fixture-password-123');
 await p.getByRole('button',{name:'Sign in',exact:true}).click();
 await visible(p,'Saved cart');
}
try{
 const mobile=await fixture(390,844,true);let p=mobile.page;
 await p.goto('https://fixture.invalid/account.html');await p.getByRole('button',{name:'Create account'}).click();
 await p.getByLabel('Email address',{exact:true}).fill('first@example.invalid');await p.getByLabel('Password',{exact:true}).fill('fixture-password-123');await p.getByRole('button',{name:'Create an account'}).click();await p.getByText(/check your email and open the confirmation/).waitFor();
 assert.match(backend.events.find(e=>e.event==='signup').redirect,/mode=confirm/);
 await p.getByRole('button',{name:'Forgot password?'}).click();await p.getByLabel('Email address').fill('first@example.invalid');await p.getByRole('button',{name:'Send recovery email'}).click();await visible(p,'Enter your recovery code');await visible(p,'If the account exists, we sent a one-time recovery code. Check your email.');
 assert.match(backend.events.find(e=>e.event==='reset').redirect,/mode=recovery/);
 await p.getByLabel('One-time code from your email').fill('000000');await p.getByRole('button',{name:'Verify code'}).click();await visible(p,'The recovery code is invalid or expired. Check the newest email or request a new code.');
 await p.getByLabel('One-time code from your email').fill('123456');await p.getByRole('button',{name:'Verify code'}).click();await visible(p,'Code verified. Choose a new password.');
 await p.getByLabel('New password',{exact:true}).fill('fixture-new-password-123');await p.getByRole('button',{name:'Save new password'}).click();await visible(p,'Password updated. Sign in with your new password.');assert.ok(backend.events.some(e=>e.event==='password-update'));assert.ok(backend.events.some(e=>e.event==='verify-recovery'&&e.type==='recovery'));assert.ok(!p.url().includes('code='));
 await login(p);
 await p.getByRole('button',{name:/Merge this device.s guest cart/}).click();await visible(p,'Fixture product × 2');
 await p.getByRole('button',{name:'Save favorite',exact:true}).click();await visible(p,'Fixture product');
 await p.getByLabel('Full name').fill('Synthetic Customer');await p.getByLabel('Street address').fill('123 Fixture Street');await p.getByLabel('City',{exact:true}).fill('Fixture City');await p.getByLabel('State (two letters)').fill('TN');await p.getByLabel('ZIP code').fill('00000');await Promise.all([p.waitForResponse(r=>r.url().endsWith('/mock')&&r.request().postData()?.includes('"method":"upsert"')&&r.request().postData()?.includes('customer_shipping_addresses')),p.getByRole('button',{name:'Save address'}).click()]);await p.waitForFunction(()=>document.querySelector('input[autocomplete="shipping name"]')?.value==='Synthetic Customer');
 assert.equal(await p.evaluate(()=>localStorage.getItem('copes-owner-auth-v1')),'owner-fixture-unchanged');assert.equal(await p.evaluate(()=>localStorage.getItem('copes-cart-v2')),'{"fixture-sku":2}');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('PASS 390 mobile registration, recovery, login, guest merge, favorites, saved address, owner and guest storage isolation');
 await p.goto('https://fixture.invalid/index.html#cart');await p.locator('#cart-items .cart-row').waitFor();
 await p.waitForFunction(()=>document.querySelector('#customer-cart-mode').textContent.includes('Signed-in cart'));
 assert.equal(await p.locator('#cart-items .cart-input').inputValue(),'2');
 await p.locator('#cart-items .cart-input').fill('3');await p.locator('#cart-items .cart-input').press('Tab');
 await p.waitForFunction(()=>document.querySelector('#cart-items .cart-input')?.value==='3'&&document.querySelector('#cart-count')?.textContent==='3');
 assert.equal(backend.cart.find(r=>r.user_id==='customer-a').quantity,3);
 assert.equal(await p.evaluate(()=>localStorage.getItem('copes-cart-v2')),'{"fixture-sku":2}');
 assert.equal(await p.locator('#live-checkout-button').isEnabled(),false);
 console.log('PASS mobile actual storefront cart quantity updates the saved account without altering guest cart');
 const desktop=await fixture(1300,900);p=desktop.page;await p.goto('https://fixture.invalid/account.html');await login(p);await visible(p,'Fixture product × 3');assert.equal(await p.getByLabel('Full name').inputValue(),'Synthetic Customer');await p.goto('https://fixture.invalid/index.html#cart');await p.locator('#cart-items .cart-row').waitFor();assert.equal(await p.locator('#cart-items .cart-input').inputValue(),'3');await p.locator('#cart-items .cart-remove').click();await p.locator('#cart-items .cart-row').waitFor({state:'detached'});assert.equal(backend.cart.find(r=>r.user_id==='customer-a'),undefined);await p.goto('https://fixture.invalid/account.html');await visible(p,'Saved cart');await p.getByRole('button',{name:'Sign out'}).click();await p.getByRole('button',{name:'Sign in',exact:true}).waitFor();
 await login(p,'second@example.invalid');await visible(p,'Your saved cart is empty.');assert.equal(await p.getByLabel('Full name').inputValue(),'');await p.getByRole('button',{name:'Sign out'}).click();assert.equal(await p.locator('#customer-dashboard').isVisible(),false);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('PASS 1300 desktop cross-device saved cart and address, account separation and logout');
 opened=false;const tablet=await fixture(820,1100);await tablet.page.goto('https://fixture.invalid/account.html?lang=es-MX');await visible(tablet.page,'Las cuentas de clientes aún no están disponibles. Puedes explorar la tienda.');assert.equal(await tablet.page.getByRole('button',{name:'Iniciar sesión'}).count(),0);assert.equal(await tablet.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.match(await fs.readFile(path.join(root,'index.html'),'utf8'),/const LIVE_STOREFRONT_READY=false/);
 console.log('PASS 820 tablet closed account gate and Spanish notice; production checkout source stays closed');
 const gateFailure=await fixture(390,844,false,{accountGateFailure:true});p=gateFailure.page;await p.goto('https://fixture.invalid/index.html#chop-saw-blades');await visible(p,'Fixture product');assert.equal(await p.getByRole('button',{name:'Add to Cart'}).isEnabled(),true);await p.getByRole('button',{name:'Add to Cart'}).click();await p.waitForFunction(()=>JSON.parse(localStorage.getItem('copes-cart-v2')||'{}')['fixture-sku']===1);console.log('PASS product listing and guest cart remain usable when account-gate lookup fails');
 opened=true;const savedReadFailure=await fixture(390,844,false,{savedReadsFail:true,signedIn:true});p=savedReadFailure.page;await p.goto('https://fixture.invalid/index.html#chop-saw-blades');await visible(p,'Fixture product');await p.waitForFunction(()=>document.querySelector('#customer-cart-mode').textContent.includes('Saved cart unavailable.'));assert.equal(await p.locator('#blade-catalog .product').count(),1);console.log('PASS product listings remain visible when signed-in saved-cart reads fail');
}finally{await browser.close();}
