import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../supabase/functions/staging-owner-label-read/index.js',import.meta.url),'utf8');
const {handler,STAGE,ORIGIN,safeLabel}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const id='2800bad5-69cc-46ee-81e1-80b5893c51bc';
const url='https://deliver.goshippo.com/0123456789abcdef0123456789abcdef.pdf?Expires=123&Signature=abc~xyz&Key-Pair-Id=foo';
const row={order_id:id,parcel_index:0,label_url:url,tracking_number:'TEST',created_at:'2026-12-26'};
const env=k=>({SUPABASE_URL:STAGE,SUPABASE_ANON_KEY:'anon-fixture'})[k];
const request=(body,origin=ORIGIN,auth='Bearer owner-token')=>new Request(STAGE+'/functions/v1/staging-owner-label-read',{method:'POST',headers:{origin,authorization:auth},body:JSON.stringify(body)});
function fixture({deny=false,rows=[row],pdf='%PDF-1.4 sample',type='application/pdf'}={}){
 const calls=[];const run=handler(env,async(u,opts)=>{calls.push([u,opts]);if(u.includes('/rpc/'))return new Response(JSON.stringify(rows),{status:deny?403:200});return new Response(pdf,{headers:{'content-type':type}});});return {run,calls};
}
test('owner list does not disclose signed URLs',async()=>{const {run,calls}=fixture();const r=await run(request({action:'list'}));assert.equal(r.status,200);assert.equal((await r.json()).labels[0].label_url,undefined);assert.equal(calls.length,1);assert.equal(calls[0][1].headers.authorization,'Bearer owner-token');});
test('AAL/owner denial does not contact Shippo',async()=>{const {run,calls}=fixture({deny:true});assert.equal((await run(request({action:'pdf',order_id:id,parcel_index:0}))).status,403);assert.equal(calls.length,1);});
test('existing PDF is fetched byte-for-byte via GET, without redirects',async()=>{const {run,calls}=fixture();const r=await run(request({action:'pdf',order_id:id,parcel_index:0}));assert.equal(r.status,200);assert.equal(await r.text(),'%PDF-1.4 sample');assert.equal(calls[1][0],url);assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][1].redirect,'error');});
test('no creation action or wrong origin',async()=>{const {run,calls}=fixture();assert.equal((await run(request({action:'buy'}))).status,400);assert.equal((await run(request({action:'list'},'https://shopcopessupply.com'))).status,403);assert.equal(calls.length,0);});
test('reject unknown parcel and unsafe URL',async()=>{const f=fixture({rows:[{...row,label_url:'https://attacker.invalid/file.pdf'}]});assert.equal((await f.run(request({action:'pdf',order_id:id,parcel_index:0}))).status,404);assert.equal((await f.run(request({action:'pdf',order_id:id,parcel_index:1}))).status,404);assert.equal(f.calls.length,2);assert.equal(safeLabel(url),true);});
test('reject XML access error and non-PDF body',async()=>{for(const opts of [{type:'application/xml'},{pdf:'Access denied'}]){const {run}=fixture(opts);assert.equal((await run(request({action:'pdf',order_id:id,parcel_index:0}))).status,502);}});
