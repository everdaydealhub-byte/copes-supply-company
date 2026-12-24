import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || "playwright");
const root=path.resolve(process.env.STORE_ROOT || "work/stage1");
const assetRoots=[root,...JSON.parse(process.env.STORE_ASSET_ROOTS || "[]")];
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
const rows=[
 ["jp- 50","joint protectors 50 pack","joint protectors",7.99],
 ["jp-100","Joint Protectors 100 pack","joint protectors",12.99],
 ["jp-150","joint protectors 150 pack","joint protectors",17.99],
 ["jp-200","Joint Protectors 200 Pack","Joint Protectors",22.93],
 ["jp-300","Joint Protectors 300 Pack","Joint Protectors",29.99],
 ["jp-500","Bulk concrete joint protectors","joint protectors",52.13],
 ["jp- Bulk - $0.9 each. Minimum 1000 pieces ($89.99","joint protectors - Minimum purchase of 1000 pieces","joint protectors",87.62],
 ["blade-test","chop saw blade","chop saw blade",9.99]
].map(([sku,name,category,price],i)=>({id:"product-"+i,sku,name,category,price,description:"Fixture description",image_url:"",active:true,out_of_stock:false}));
const availability=Object.fromEntries(rows.map(r=>[r.id,true]));
const loc="http://store.test/";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try {
 for(const width of [390,820,1300]){
  const page=await browser.newPage({viewport:{width,height:900}});
  const errors=[],calls=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.hostname==="store.test"){
    const rel=decodeURIComponent(u.pathname.slice(1)||"index.html");
    const p=assetRoots.map(r=>path.join(r,rel)).find(x=>fs.existsSync(x)&&fs.statSync(x).isFile());
    if(p)return route.fulfill({path:p,contentType:/\.m?js$/.test(p)?"text/javascript":undefined});
    return route.fulfill({status:404});
   }
   const endpoint=u.pathname.split("/").at(-1);let json=[];
   if(endpoint==="products"){
    const id=u.searchParams.get("id");
    json=id?rows.filter(row=>id==="eq."+row.id):rows;
   }
   if(endpoint==="storefront_inventory_status")json=availability;
   if(endpoint==="storefront_cart_available"){calls.push(route.request().postDataJSON());json=true;}
   if(endpoint==="storefront_category_appearance")json=[{mobile_trowel:true}];
   if(endpoint==="homepage_maintenance")json=[{channel_url:"https://www.youtube.com/@adamcope8877",videos:[]}];
   return route.fulfill({headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET, POST, OPTIONS"},json});
  });
  await page.goto(loc+"#categories");
  await page.locator("#joint-catalog .joint-shared").waitFor({state:"attached"});
  assert.equal(await page.locator("#store-back").isVisible(),false);
  if(width===390){
   await page.locator(".trowel[data-art=ready]").waitFor();
   const next=page.getByRole("button",{name:"Next category"});
   for(let n=0;n<7;n++){
    if(await page.locator('.trowel a[aria-current="true"]').getAttribute("href")==="http://store.test/#joint-protectors")break;
    await next.click();await sleep(350);
   }
   const blade=page.locator('.trowel a[aria-current="true"]');
   assert.match(await blade.getAttribute("href"),/#joint-protectors$/);
   await blade.scrollIntoViewIfNeeded();
   const y=await page.evaluate(()=>scrollY);
   await blade.click();
   await page.locator("#joint-protectors").waitFor();
   await page.locator("#store-back").click();
   await page.locator("#categories").waitFor();
   await sleep(250);
   assert.ok(Math.abs((await page.evaluate(()=>scrollY))-y)<15,"selector scroll restored");
   assert.match(await blade.getAttribute("href"),/#joint-protectors$/);
   await blade.click();
  } else {
   await page.evaluate(()=>{document.querySelector('#category-grid a[href="#joint-protectors"]').click()});
  }
  await page.locator("#joint-protectors").waitFor();
  assert.equal(await page.locator("#categories").isVisible(),false);
  assert.equal(await page.locator("#home").isVisible(),false);
  assert.equal(await page.locator("#store-back").isVisible(),true);
  assert.equal(await page.locator("#joint-catalog .joint-shared").count(),1);
  const select=page.locator("#joint-catalog select");
  assert.deepEqual(await select.locator("option").allTextContents(),["50","100","150","200","300","500","1,000"]);
  for(const product of rows.slice(0,7)){
   await select.selectOption(product.sku);
   assert.equal(await page.locator("#joint-catalog .cart-price").innerText(),new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(product.price));
  }
  await select.selectOption("jp-500");
  await page.locator("#joint-catalog").getByRole("button",{name:"Add to Cart",exact:true}).click();
  await page.waitForFunction(()=>document.getElementById("cart-count").textContent==="1");
  await select.selectOption(rows[6].sku);
  await page.locator("#joint-catalog").getByRole("button",{name:"Add to Cart",exact:true}).click();
  await page.waitForFunction(()=>document.getElementById("cart-count").textContent==="2");
  assert.ok(calls.some(c=>c.p_items.some(p=>p.sku===rows[6].sku&&p.quantity===1)));
  await page.locator("#store-nav-cart").click();
  await page.locator("#cart").waitFor();
  assert.equal(await page.locator("#cart-pieces").innerText(),"1,500");
  assert.equal(await page.locator("#cart-subtotal").innerText(),"$139.75");
  assert.equal(await page.locator("#live-checkout-button").isDisabled(),true);
  await page.locator("#store-back").click();
  await page.locator("#joint-protectors").waitFor();
  await page.locator("#joint-catalog a[data-store-product-link]").click();
  await page.locator("#productDetail").waitFor();
  assert.equal(await page.locator("#pageTitle").innerText(),rows[6].name);
  await page.locator("#store-back").click();
  await page.locator("#joint-protectors").waitFor();
  await page.locator("#store-back").click();
  await page.locator("#categories").waitFor();
  assert.equal(await page.locator("#store-back").isVisible(),false);
  await page.locator('footer a[href="#returns"]').click();
  await page.locator("#returns").waitFor();
  assert.equal(await page.locator("#categories").isVisible(),false);
  await page.locator("#store-back").click();
  await page.locator("#categories").waitFor();
  await page.goto(loc+"reviews.html?sku=jp-100");
  await page.locator("#productDetail").waitFor();
  assert.equal(await page.locator("#pageTitle").innerText(),rows[1].name);
  await page.locator("#store-back").click();
  await page.waitForURL("**/index.html#joint-protectors");
  await page.locator("#joint-protectors").waitFor();
  await page.locator("#store-back").click();
  await page.locator("#categories").waitFor();
  await page.goto(loc+"?lang=es-MX#joint-protectors");
  await page.locator("#joint-protectors").waitFor();
  assert.equal(await page.locator("#store-back [data-back-label]").innerText(),"Atrás");
  assert.equal(await page.locator("#joint-catalog select").getAttribute("aria-label"),"Tamaño del paquete");
  assert.equal(await page.locator("#store-nav").evaluate(n=>n.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
  console.log("PASS fixture",width,"navigation, direct product link, cart, policies, pack pricing, checkout lock and Spanish");
  await page.close();
 }
} finally {await browser.close();}
