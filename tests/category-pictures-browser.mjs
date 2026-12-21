import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const root=path.resolve(process.env.STORE_ROOT||".");
const admin=fs.readFileSync(path.join(root,"admin.html"),"utf8");
const form=admin.match(/<form id="category-picture-form">[\s\S]*?<\/form>/)?.[0];
assert.ok(form);
const catScript=fs.readFileSync(path.join(root,"category-pictures.js"),"utf8");
const editor=fs.readFileSync(path.join(root,"admin-category-pictures.js"),"utf8");
const helper=fs.readFileSync(process.env.CATEGORY_HELPER||path.join(root,"catalog-display-order.js"),"utf8");
const css=fs.readFileSync(path.join(root,"category-pictures.css"),"utf8");
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==","base64");
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
try{
 for(const width of [390,820,1300]){
  const page=await browser.newPage({viewport:{width,height:850}});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.accept());
  await page.route("https://test.local/**",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><html><head><meta name=viewport content='width=device-width,initial-scale=1'></head><body></body></html>"}));
  await page.goto("https://test.local/");
  await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><button data-owner-tab="appearance">Storefront Appearance</button>${form}<script>${helper}</script><script>
   const products=[{category:"special tools",sku:"fixture"}];
   const rows=new Map();
   const db={from(name){if(name!=="storefront_category_pictures")throw Error("Wrong table");return {select(){return {eq(_,key){return {maybeSingle:async()=>({data:rows.get(key)??null})}}}},upsert(row){rows.set(row.category_key,row);return {select(){return {single:async()=>({data:{category_key:row.category_key}})}}}},delete(){return {eq(_,key){return {select:async()=>{let exists=rows.delete(key);return {data:exists?[{category_key:key}]:[]}}}}}}}}};
   </script><script>${catScript}</script><script>${editor}</script></body></html>`);
  await page.getByRole("button",{name:"Storefront Appearance"}).click();
  await page.getByText("No picture published for this category.").waitFor();
  const sel=page.getByLabel("Product category");
  assert.equal(await sel.locator("option").count(),8);
  await sel.selectOption("joint protectors");
  await page.getByText("No picture published for this category.").waitFor();
  const input=page.locator("#category-picture-file");
  // Generate a known valid raster in the fixture browser, not from customer data.
  const content=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=1200;c.height=600;const ctx=c.getContext("2d");ctx.fillStyle="#2466aa";ctx.fillRect(0,0,c.width,c.height);return c.toDataURL("image/png").split(",")[1];});
  await input.setInputFiles({name:"category.png",mimeType:"image/png",buffer:Buffer.from(content,"base64")});
  await page.getByText("Picture ready. Click Save Category Picture to publish.").waitFor();
  assert.equal(await page.locator("#category-picture-form img").evaluate(e=>e.naturalWidth<=1000),true);
  await page.getByRole("button",{name:"Save Category Picture"}).click();
  await page.getByText("Category picture published.").waitFor();
  assert.equal(await page.evaluate(()=>rows.has("joint protectors")),true);
  assert.equal(await page.evaluate(()=>rows.get("joint protectors").image_data.length<175000),true);
  await sel.selectOption("chop saw blades");
  await page.getByText("No picture published for this category.").waitFor();
  await sel.selectOption("joint protectors");
  await page.getByText("Current published picture.").waitFor();
  const second=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=640;c.height=320;const x=c.getContext("2d");x.fillStyle="#165010";x.fillRect(0,0,c.width,c.height);return c.toDataURL("image/png").split(",")[1];});
  await input.setInputFiles({name:"updated.png",mimeType:"image/png",buffer:Buffer.from(second,"base64")});
  await page.getByText("Picture ready. Click Save Category Picture to publish.").waitFor();
  await page.getByRole("button",{name:"Save Category Picture"}).click();
  await page.getByText("Category picture published.").waitFor();
  assert.equal(await page.evaluate(()=>rows.size),1);
  const saved=await page.evaluate(()=>rows.get("joint protectors").image_data);
  await page.getByRole("button",{name:"Remove Picture"}).click();
  await page.getByText("Category picture removed.").waitFor();
  assert.equal(await page.evaluate(()=>rows.has("joint protectors")),false);
  // Render the same saved image into a category section using the real storefront module.
  await page.evaluate(()=>{document.body.innerHTML='<section id="joint-protectors"><h2>Joint protectors</h2><div id="joint-grid">Products</div></section><section id="chop-saw-blades"><div id="blade-grid">Products</div></section>'});
  const fetched=[];
  await page.route("https://fixture.test/**",route=>{const u=new URL(route.request().url());fetched.push(u.searchParams.get("category_key"));return route.fulfill({headers:{"access-control-allow-origin":"*"},json:u.searchParams.get("category_key")==="eq.joint protectors"?[{image_data:saved}]:[]})});
  await page.evaluate(()=>categoryPictures.mountStore("https://fixture.test/",{},new Map([["joint protectors","joint-grid"],["chop saw blades","blade-grid"]])));
  await page.evaluate(()=>location.hash="#joint-protectors");
  await page.locator("#joint-protectors .category-picture").waitFor();
  assert.equal(await page.locator("#joint-protectors .category-picture").evaluate(e=>e.nextElementSibling.id),"joint-grid");
  assert.deepEqual(fetched,["eq.joint protectors"]);
  const response=page.waitForResponse(r=>r.url().includes("chop%20saw%20blades"));
  await page.evaluate(()=>location.hash="#chop-saw-blades");await response;
  assert.equal(await page.locator("#chop-saw-blades .category-picture").count(),0);
  assert.deepEqual(errors,[]);
  console.log("PASS category upload, resize, publish, reload, replace and lazy storefront placement",width);
  await page.close();
 }
}finally{await browser.close();}
