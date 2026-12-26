import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const script=fileURLToPath(new URL('./build-pages.mjs',import.meta.url));
const productionRef='qpaygnrzcwtrcbumfhvi';
const stagingRef='bclnypsfhfmsgyoapjxt';
const productionUrl=`https://${productionRef}.supabase.co`;
const stagingUrl=`https://${stagingRef}.supabase.co`;
const productionKey='sb_publishable_fixture_production_key_0123456789';
const stagingKey='sb_publishable_fixture_staging_key_0123456789';
const paths=["staging-owner-labels.html","staging-owner-labels.mjs","staging-controlled-checkout.js","ChatGPT Image 5 Nov 2026, 19_20_53.png","Chrome Cope’s Supply Company Gear Badge.png","Industral store back groung Nov 2026 19_20_53.png","admin-bluetooth-labels.mjs","admin-catalog-order.js","admin-category-pictures.js","admin-shopping-feed.mjs","admin-store-operations.js","admin.html","apple-touch-icon-180.png","apple-touch-icon.png","assets/adam-cope-youtube-avatar.jpg","assets/share-chop-saw-blade.jpg","catalog-display-order.js","category-pictures.css","category-pictures.js","desktop-category-layout.css","desktop-category-layout.js","favicon-32.png","favicon.ico","icon-192.png","icon-512.png","index.html","maintenance-videos.mjs","manifest.json","mobile-category-admin.mjs","owner-alerts.mjs","owner-language.js","owner-mfa.js","product-videos.css","product-videos.js","quote.html","reviews.html","screed-chop-saw-blade.svg","screed-trowel-blade.svg","share/chop-saw-blade-es.html","share/chop-saw-blade.html","share/es.html","share/protectors-100-es.html","share/protectors-100.html","share/protectors-1000-es.html","share/protectors-1000.html","share/protectors-150-es.html","share/protectors-150.html","share/protectors-50-es.html","share/protectors-50.html","share/protectors-500-es.html","share/protectors-500.html","shopping-referral.js","store-language.js","store-navigation.css","store-navigation.js","store-share.css","store-share.mjs","store-support.css","store-support.mjs","storefront-appearance.css","storefront-appearance.js","support.html","trowel-assets/arm.webp","trowel-assets/categories/combination-blades.webp","trowel-assets/categories/diamond-blade.webp","trowel-assets/categories/finishing-tools.webp","trowel-assets/categories/jobsite-accessories.webp","trowel-assets/categories/joint-protectors.webp","trowel-assets/categories/replacement-parts.webp","trowel-assets/j36-blade.webp","trowel-assets/j36-body.webp","vendor/PRINTROW-LICENSE","vendor/SUPABASE-LICENSE","vendor/pdfjs/LICENSE","vendor/pdfjs/pdf.min.mjs","vendor/pdfjs/pdf.worker.min.mjs","vendor/supabase-js-2.89.0.js","vendor/tsplib/LICENSE","vendor/tsplib/flow.js","vendor/tsplib/printers.js","vendor/tsplib/raster.js","vendor/tsplib/status.js","vendor/tsplib/transport.js","vendor/tsplib/tspl.js","vendor/tsplib/web-bluetooth.js","staging-preview.js","staging-unavailable.html","_headers","_redirects","_routes.json","staging-assets/product-1.jpg","staging-assets/product-2.jpg","account.html","customer-account-core.js","customer-account.css","customer-account.js"];
const fixture=(production=false)=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'cope-pages-'));
 for(const p of [...paths,'security/private.sql','docs/handoff.md','supabase/functions/index.ts','tests/private.mjs','functions/api.js','.env']){
  const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'fixture');
 }
 fs.writeFileSync(path.join(root,'index.html'),production
  ? `<html><head></head><body>${productionUrl}; const LIVE_STOREFRONT_READY=false; apikey:"${productionKey}"</body></html>`
  : `<html><head><meta name="robots" content="noindex,nofollow"><script src="/staging-preview.js?v=3"></script></head><body>${stagingUrl}; const LIVE_STOREFRONT_READY=false; apikey:"${stagingKey}"; window.copeStagingCheckoutItems=()=>[];<script src="staging-controlled-checkout.js?v=3"></script></body></html>`);
 fs.writeFileSync(path.join(root,'account.html'),production?'account':'<script src="/staging-preview.js?v=3"></script>');
 fs.writeFileSync(path.join(root,'customer-account-core.js'),production
  ? `const url="${productionUrl}",key="${productionKey}"`
  : `const url="${stagingUrl}",key="${stagingKey}",storage="copes-staging-customer-auth-v1",access="staging_customer_access"`);
 for(const p of ['quote.html','reviews.html','shopping-referral.js','store-support.mjs','maintenance-videos.mjs','staging-controlled-checkout.js','staging-preview.js','staging-unavailable.html']){
  fs.writeFileSync(path.join(root,p),`fetch("${productionUrl}/rest/v1/fixture",{headers:{apikey:"${productionKey}"}})`);
 }
 fs.writeFileSync(path.join(root,'staging-controlled-checkout.js'),`const url="${stagingUrl}",apikey:"__COPE_STAGING_SUPABASE_ANON_KEY__"`);
 fs.writeFileSync(path.join(root,'_headers'),`connect-src 'self' ${productionUrl};`);
 fs.writeFileSync(path.join(root,'customer-account.js'),'existing registration gate fixture');
 fs.writeFileSync(path.join(root,'admin.html'),'copes-owner-auth-v1');
 return root;
};
const run=(cwd,mode,options={})=>spawnSync(process.execPath,[script,mode],{
 cwd,encoding:'utf8',
 env:{COPE_PRODUCTION_STATIC_APPROVED:options.approved?'yes':'',
  COPE_STAGING_SUPABASE_PROJECT_REF:options.projectRef||'',
  COPE_STAGING_SUPABASE_ANON_KEY:options.key||'',
  COPE_STAGING_VERIFIED_KEY_PROJECT_REF:options.verifiedRef||'',
  COPE_STAGING_TRUSTED_PUBLIC_KEY_SHA256:options.fingerprint||''}
});
const fingerprint=key=>createHash('sha256').update(key).digest('hex');
const stageOptions={projectRef:stagingRef,key:stagingKey,verifiedRef:stagingRef,fingerprint:fingerprint(stagingKey)};
const jwt=payload=>`eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.fixture_signature`;
const roots=[];
try{
 const s=fixture();roots.push(s);
 assert.notEqual(run(s,'staging').status,0,'staging requires explicit configuration');
 assert.notEqual(run(s,'staging',{...stageOptions,projectRef:productionRef}).status,0,'staging rejects the production reference');
 assert.notEqual(run(s,'staging',{...stageOptions,verifiedRef:''}).status,0,'staging requires explicit project verification');
 assert.notEqual(run(s,'staging',{...stageOptions,verifiedRef:productionRef}).status,0,'staging rejects verification for another project');
 assert.notEqual(run(s,'staging',{...stageOptions,fingerprint:''}).status,0,'staging requires a trusted fingerprint');
 assert.notEqual(run(s,'staging',{...stageOptions,fingerprint:'0'.repeat(64)}).status,0,'staging rejects a mismatched fingerprint');
 const otherKey='sb_publishable_fixture_other_project_0123456789';
 assert.notEqual(run(s,'staging',{...stageOptions,key:otherKey}).status,0,'staging rejects a different publishable key');
 const secretKey='sb_secret_fixture_not_a_public_key_0123456789';
 assert.notEqual(run(s,'staging',{...stageOptions,key:secretKey,fingerprint:fingerprint(secretKey)}).status,0,'staging rejects secret keys even with a matching fingerprint');
 const serviceKey=jwt({role:'service_role',ref:stagingRef});
 assert.notEqual(run(s,'staging',{...stageOptions,key:serviceKey,fingerprint:fingerprint(serviceKey)}).status,0,'staging rejects service-role JWTs');
 const otherProjectJwt=jwt({role:'anon',ref:productionRef});
 assert.notEqual(run(s,'staging',{...stageOptions,key:otherProjectJwt,fingerprint:fingerprint(otherProjectJwt)}).status,0,'staging rejects anon JWTs for another project');
 assert.notEqual(run(s,'staging',{...stageOptions,key:productionKey,fingerprint:fingerprint(productionKey)}).status,0,'staging rejects the production key');
 for(const [file,credential] of [
  ['quote.html',secretKey],
  ['staging-assets/product-2.jpg',serviceKey],
  ['reviews.html',`${Buffer.from(' {"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({role:'service_role'})).toString('base64url')}.fixture_signature`]
 ]){
  const contaminated=fixture();roots.push(contaminated);
  fs.appendFileSync(path.join(contaminated,file),Buffer.from(`\0${credential}\0`));
  const result=run(contaminated,'staging',stageOptions);
  assert.notEqual(result.status,0,`${file} rejects a server credential`);
  assert.match(result.stderr,/Server credential detected in allowlisted source/);
  assert.ok(!result.stderr.includes(credential),'the rejected credential is not logged');
  assert.ok(!fs.existsSync(path.join(contaminated,'dist')),'credentials are rejected before creating the artifact');
 }
 const legacy=fixture();roots.push(legacy);
 const legacyKey=jwt({role:'anon',ref:stagingRef});
 let r=run(legacy,'staging',{...stageOptions,key:legacyKey,fingerprint:fingerprint(legacyKey)});
 assert.equal(r.status,0,r.stderr);
 assert.ok(fs.readFileSync(path.join(legacy,'dist','customer-account-core.js'),'utf8').includes(legacyKey),'trusted staging anon JWT is used');
 r=run(s,'staging',stageOptions);assert.equal(r.status,0,r.stderr);
 for(const f of ['staging-owner-labels.html','staging-owner-labels.mjs','admin-bluetooth-labels.mjs','owner-mfa.js','index.html','account.html','staging-controlled-checkout.js','staging-preview.js','staging-unavailable.html','_headers','_redirects','_routes.json','staging-assets/product-1.jpg','staging-assets/product-2.jpg','vendor/supabase-js-2.89.0.js'])assert.ok(fs.existsSync(path.join(s,'dist',f)),f);
 for(const f of ['admin.html','security','docs','supabase','functions','tests','.env'])assert.ok(!fs.existsSync(path.join(s,'dist',f)),f);
 const stageExcluded=new Set(['admin.html','admin-catalog-order.js','admin-category-pictures.js','admin-shopping-feed.mjs','admin-store-operations.js','mobile-category-admin.mjs','owner-alerts.mjs','owner-language.js']);
 const textFiles=paths.filter(f=>/\.(?:html|js|mjs|json|css|svg|txt)$/i.test(f)||['_headers','_redirects'].includes(f)).filter(f=>!stageExcluded.has(f));
 for(const f of textFiles){
  const content=fs.readFileSync(path.join(s,'dist',f),'utf8');
  assert.ok(!content.includes(productionRef),`${f} excludes production project`);
  assert.ok(!content.includes(productionKey),`${f} excludes production key`);
  if(content.includes('/rest/v1/fixture')){assert.ok(content.includes(stagingUrl),`${f} uses staging URL`);assert.ok(content.includes(stagingKey),`${f} uses staging key`);}
 }
 const stagedCheckout=fs.readFileSync(path.join(s,'dist','staging-controlled-checkout.js'),'utf8');
 assert.ok(stagedCheckout.includes(stagingUrl),'existing staging checkout uses the configured staging URL');
 assert.ok(stagedCheckout.includes(stagingKey),'existing staging checkout uses the configured synthetic key');
 assert.ok(!stagedCheckout.includes('__COPE_STAGING_SUPABASE_ANON_KEY__'),'staging key placeholder is replaced');
 const stagedIndex=fs.readFileSync(path.join(s,'dist','index.html'),'utf8');
 assert.ok(stagedIndex.includes('<meta name="robots" content="noindex,nofollow">'),'staging storefront is noindex');
 assert.ok(stagedIndex.includes('/staging-preview.js?v=3'),'staging request guard is loaded');
 assert.ok(stagedIndex.includes('window.copeStagingCheckoutItems'),'invited checkout receives a read-only cart snapshot');
 assert.ok(stagedIndex.includes('staging-controlled-checkout.js?v=3'),'controlled checkout asset is loaded');
 assert.equal((stagedIndex.match(/staging-preview\.js/g)||[]).length,1,'staging guard is not duplicated');
 assert.ok(fs.readFileSync(path.join(s,'dist','account.html'),'utf8').includes('staging-preview.js'),'account preview remains protected');
 assert.ok(fs.readFileSync(path.join(s,'dist','customer-account-core.js'),'utf8').includes('staging_customer_access'),'staging invitation check remains');
 assert.equal(fs.readFileSync(path.join(s,'dist','customer-account.js'),'utf8'),'existing registration gate fixture');
 assert.ok(stagedIndex.includes('LIVE_STOREFRONT_READY=false'));
 const disabled=fixture();roots.push(disabled);
 fs.writeFileSync(path.join(disabled,'index.html'),`${productionUrl}; const LIVE_STOREFRONT_READY=true; apikey:"${productionKey}"`);
 assert.notEqual(run(disabled,'staging',stageOptions).status,0,'staging rejects enabled checkout');
 const leak=fixture();roots.push(leak);
 const markers=Buffer.from(`synthetic ${productionRef} ${productionKey}`);
 fs.writeFileSync(path.join(leak,'staging-assets/product-2.jpg'),markers);
 r=run(leak,'staging',stageOptions);
 assert.notEqual(r.status,0,'production markers in copied assets fail staging build');
 assert.match(r.stderr,/Production Supabase reference or public key remains/);
 assert.deepEqual(fs.readFileSync(path.join(leak,'dist','staging-assets/product-2.jpg')),markers,'binary assets are not rewritten');

 const p=fixture(true);roots.push(p);
 assert.notEqual(run(p,'production').status,0,'production requires approval');
 const originalCore=fs.readFileSync(path.join(p,'customer-account-core.js'),'utf8');
 fs.writeFileSync(path.join(p,'customer-account-core.js'),originalCore.replaceAll(productionRef,stagingRef));
 assert.notEqual(run(p,'production',{approved:true}).status,0,'production rejects staging account config');
 fs.writeFileSync(path.join(p,'customer-account-core.js'),originalCore);
 r=run(p,'production',{approved:true});assert.equal(r.status,0,r.stderr);
 assert.equal(fs.readFileSync(path.join(p,'dist','index.html'),'utf8'),fs.readFileSync(path.join(p,'index.html'),'utf8'),'production index is unchanged');
 assert.equal(fs.readFileSync(path.join(p,'dist','customer-account-core.js'),'utf8'),originalCore,'production account config is unchanged');
 for(const f of ['index.html','account.html','admin.html','_headers','_routes.json'])assert.ok(fs.existsSync(path.join(p,'dist',f)),f);
 for(const f of ['staging-owner-labels.html','staging-owner-labels.mjs','staging-assets','staging-preview.js','_redirects','security','docs','supabase','functions','tests','.env'])assert.ok(!fs.existsSync(path.join(p,'dist',f)),f);

 const pre=fixture(true);roots.push(pre);
 fs.writeFileSync(path.join(pre,'index.html'),`${productionUrl}; const LIVE_STOREFRONT_READY=true; apikey:"${productionKey}"`);
 assert.notEqual(run(pre,'production-preview').status,0,'production preview requires checkout disabled');
 fs.writeFileSync(path.join(pre,'index.html'),`${productionUrl}; const LIVE_STOREFRONT_READY=false; apikey:"${productionKey}"`);
 r=run(pre,'production-preview');assert.equal(r.status,0,r.stderr);
 assert.ok(fs.readFileSync(path.join(pre,'dist','_headers'),'utf8').split('/admin*')[0].includes('noindex, nofollow'));
 assert.ok(!fs.existsSync(path.join(pre,'dist','security')));
 assert.ok(!fs.existsSync(path.join(pre,'dist','staging-owner-labels.html')));

 const occupied=fixture();roots.push(occupied);
 fs.mkdirSync(path.join(occupied,'dist'));fs.writeFileSync(path.join(occupied,'dist','existing'),'fixture');
 assert.notEqual(run(occupied,'staging',stageOptions).status,0,'non-empty dist is rejected');
 console.log('Static artifact tests passed: staging config and isolation, preserved stage allowlist assets, production behavior, gated checkout, and binary leak rejection.');
}finally{
 for(const root of roots)fs.rmSync(root,{recursive:true,force:true});
}

