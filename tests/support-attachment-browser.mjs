import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=process.env.STORE_ROOT||'work/stage3-attachments';
const script=fs.readFileSync(path.join(root,'store-support.mjs'),'utf8');
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
try{
 for(const width of [390,820,1300]){
   const page=await browser.newPage({viewport:{width,height:850}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
   await page.route('https://test.local/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));await page.goto('https://test.local/');
   await page.setContent(`<!doctype html><html lang="${width===820?'es-MX':'en'}"><body><main id="technical-support"></main><button data-owner-tab="product-support">Support inbox</button><section id="owner-support"></section><script>
     let days=7,held=false,submission;const id='22222222-2222-4222-8222-222222222222';
     window.fetch=async(url,options)=>{let out={};if(url.includes('/rest/v1/'))out=[{retention_days:days}];else{const d=JSON.parse(options.body);if(d.action==='list')out={rows:[]};else if(d.action==='inbox')out={rows:[{id,product_id:null,kind:'technical',language:'en',email:'fixture@example.invalid',body:'Synthetic message',created_at:'2026-12-20T00:00:00Z'}]};else if(d.action==='submit'){submission=d;out={ticket:'fixture'};}else throw Error('Unexpected fixture request')};return {ok:true,json:async()=>out};};
     const db={auth:{getSession:async()=>({data:{session:{access_token:'synthetic'}}})},from(name){
       if(name==='store_support_attachment_policy')return {select(){return {eq(){return {single:async()=>({data:{retention_days:days}})}}}},update(obj){days=obj.retention_days;return {eq(){return {select(){return {single:async()=>({data:{retention_days:days}})}}}}}}};
       if(name==='store_support_attachment_holds')return {select(){return {in:async()=>({data:held?[{request_id:id}]:[]})}},insert(){held=true;return {select(){return {single:async()=>({data:{request_id:id}})}}}},delete(){held=false;return {eq(){return {select(){return {single:async()=>({data:{request_id:id}})}}}}}}};throw Error('Unexpected fixture table '+name);}};</script><script type="module">${script}</script></body></html>`);
   await page.getByText(width===820?/después de 7 días/:/after 7 days/).waitFor();
   const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=2000;c.height=1500;const x=c.getContext('2d');x.fillStyle='#145682';x.fillRect(0,0,c.width,c.height);return c.toDataURL('image/png').split(',')[1];});
   const support=page.locator('#technical-support');
   await support.locator('input[type=email]').fill('fixture@example.invalid');await support.locator('textarea').fill('Synthetic test message about equipment.');
   await support.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
   await support.locator('button[type=submit]').click();await support.locator('a[href="/support.html#fixture"]').waitFor();
   const img=await page.evaluate(async()=>{const p=submission.photos[0];const i=new Image();i.src='data:image/jpeg;base64,'+p;await i.decode();return {size:p.length,width:i.width,height:i.height}});assert.ok(img.size<=320000&&Math.max(img.width,img.height)<=1200);
   await page.getByRole('button',{name:'Support inbox'}).click();await page.getByText('Normal photo retention applies.').waitFor();
   await page.getByLabel('Remove unretained customer photos after').selectOption('14');await page.getByRole('button',{name:'Save Attachment Retention'}).click();await page.getByText('Retention period saved.').waitFor();assert.equal(await page.evaluate(()=>days),14);
   await page.getByRole('button',{name:'Keep customer photos'}).click();await page.getByText('Photos retained for this conversation, including follow-ups.').waitFor();assert.equal(await page.evaluate(()=>held),true);
   await page.getByRole('button',{name:'Release retention hold'}).click();await page.getByText('Normal photo retention applies.').waitFor();assert.equal(await page.evaluate(()=>held),false);
   assert.deepEqual(errors,[]);await page.close();console.log(`PASS ${width}px: bilingual notice, compression, settings, hold and release`);
 }
}finally{await browser.close();}
