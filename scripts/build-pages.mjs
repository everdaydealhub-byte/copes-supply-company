// Explicit Cloudflare Pages artifact; no server source, SQL, docs, private tooling, or fixtures in production.
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd(), target=path.resolve(root,'dist'), mode=process.argv[2]||'staging';
if(!['staging','production-preview','production'].includes(mode))throw Error('Use staging, production-preview or production');
const productionLike=mode!=='staging';
const productionProjectRef='qpaygnrzcwtrcbumfhvi';
const stagingProjectRef='bclnypsfhfmsgyoapjxt';
const productionSupabaseUrl=`https://${productionProjectRef}.supabase.co`;
const stagingSupabaseUrl=`https://${stagingProjectRef}.supabase.co`;
const stagingKeyPlaceholder='__COPE_STAGING_SUPABASE_ANON_KEY__';
if(mode==='production'&&process.env.COPE_PRODUCTION_STATIC_APPROVED!=='yes')throw Error('Production artifact requires explicit release approval');
const common=[
  "ChatGPT Image 5 Nov 2026, 19_20_53.png",
  "Chrome Cope’s Supply Company Gear Badge.png",
  "Industral store back groung Nov 2026 19_20_53.png",
  "admin-bluetooth-labels.mjs",
  "admin-catalog-order.js",
  "admin-category-pictures.js",
  "admin-shopping-feed.mjs",
  "admin-store-operations.js",
  "admin.html",
  "apple-touch-icon-180.png",
  "apple-touch-icon.png",
  "assets/adam-cope-youtube-avatar.jpg",
  "assets/share-chop-saw-blade.jpg",
  "catalog-display-order.js",
  "category-pictures.css",
  "category-pictures.js",
  "desktop-category-layout.css",
  "desktop-category-layout.js",
  "favicon-32.png",
  "favicon.ico",
  "icon-192.png",
  "icon-512.png",
  "index.html",
  "maintenance-videos.mjs",
  "manifest.json",
  "mobile-category-admin.mjs",
  "owner-alerts.mjs",
  "owner-language.js",
  "owner-mfa.js",
  "product-videos.css",
  "product-videos.js",
  "quote.html",
  "reviews.html",
  "screed-chop-saw-blade.svg",
  "screed-trowel-blade.svg",
  "share/chop-saw-blade-es.html",
  "share/chop-saw-blade.html",
  "share/es.html",
  "share/protectors-100-es.html",
  "share/protectors-100.html",
  "share/protectors-1000-es.html",
  "share/protectors-1000.html",
  "share/protectors-150-es.html",
  "share/protectors-150.html",
  "share/protectors-50-es.html",
  "share/protectors-50.html",
  "share/protectors-500-es.html",
  "share/protectors-500.html",
  "shopping-referral.js",
  "store-language.js",
  "store-navigation.css",
  "store-navigation.js",
  "store-share.css",
  "store-share.mjs",
  "store-support.css",
  "store-support.mjs",
  "storefront-appearance.css",
  "storefront-appearance.js",
  "support.html",
  "trowel-assets/arm.webp",
  "trowel-assets/categories/combination-blades.webp",
  "trowel-assets/categories/diamond-blade.webp",
  "trowel-assets/categories/finishing-tools.webp",
  "trowel-assets/categories/jobsite-accessories.webp",
  "trowel-assets/categories/joint-protectors.webp",
  "trowel-assets/categories/replacement-parts.webp",
  "trowel-assets/j36-blade.webp",
  "trowel-assets/j36-body.webp",
  "vendor/PRINTROW-LICENSE",
  "vendor/SUPABASE-LICENSE",
  "vendor/pdfjs/LICENSE",
  "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.min.mjs",
  "vendor/supabase-js-2.89.0.js",
  "vendor/tsplib/LICENSE",
  "vendor/tsplib/flow.js",
  "vendor/tsplib/printers.js",
  "vendor/tsplib/raster.js",
  "vendor/tsplib/status.js",
  "vendor/tsplib/transport.js",
  "vendor/tsplib/tspl.js",
  "vendor/tsplib/web-bluetooth.js"
];
const account=["account.html","customer-account-core.js","customer-account.css","customer-account.js"];
const stageExclude=new Set(["admin.html","admin-bluetooth-labels.mjs","admin-catalog-order.js","admin-category-pictures.js","admin-shopping-feed.mjs","admin-store-operations.js","mobile-category-admin.mjs","owner-alerts.mjs","owner-language.js","owner-mfa.js"]);
const stageExtra=["staging-controlled-checkout.js","staging-preview.js","staging-unavailable.html","_headers","_redirects","_routes.json","staging-assets/product-1.jpg","staging-assets/product-2.jpg"];
const productionFiles=[...common,...account.filter(f=>fs.existsSync(path.join(root,f)))];
const files=productionLike?productionFiles:[...common.filter(f=>!stageExclude.has(f)),...account,...stageExtra];
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const index=read('index.html');
const textFiles=[...new Set(files)].filter(f=>/\.(?:html|js|mjs|json|css|svg|txt)$/i.test(f)||['_headers','_redirects'].includes(f));
let stagingConfig;
if(mode==='staging'){
 if(process.env.COPE_STAGING_SUPABASE_PROJECT_REF!==stagingProjectRef)throw Error('Staging Supabase project reference is missing or incorrect');
 const stagingKey=process.env.COPE_STAGING_SUPABASE_ANON_KEY?.trim()||'';
 if(stagingKey.length<20||stagingKey.length>4096||!/^[A-Za-z0-9._-]+$/.test(stagingKey))throw Error('Staging Supabase anon key is missing or invalid');
 if(!index.includes(productionSupabaseUrl)||!index.includes('const LIVE_STOREFRONT_READY=false;'))throw Error('Staging source must use the reviewed production config and keep checkout disabled');
 const sourceWithProductionUrl=textFiles.map(read).filter(source=>source.includes(productionSupabaseUrl));
 const productionKeys=new Set(sourceWithProductionUrl.flatMap(source=>
  [...source.matchAll(/(?:sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g)].map(match=>match[0])));
 if(productionKeys.size!==1)throw Error('Could not identify the existing Supabase public key for staging replacement');
 const [productionKey]=productionKeys;
 const sourceKeys=new Set(textFiles.map(read)
  .filter(source=>source.includes(productionSupabaseUrl)||source.includes(stagingSupabaseUrl))
  .flatMap(source=>[...source.matchAll(/(?:sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g)].map(match=>match[0])));
 if(!sourceKeys.has(productionKey))throw Error('Could not identify the Supabase public key for staging replacement');
 if(stagingKey===productionKey)throw Error('Staging Supabase key must differ from the production key');
 stagingConfig={key:stagingKey,productionKey,sourceKeys:[...sourceKeys]};
}
if(productionLike&&(!index.includes(productionProjectRef)||index.includes(stagingProjectRef)||index.includes('staging-preview.invalid')))throw Error('Wrong production database');
if(productionLike){
 if(mode==='production-preview'&&!/const LIVE_STOREFRONT_READY\s*=\s*false\s*;/.test(index))throw Error('Production preview requires checkout disabled');
 if(!fs.existsSync(path.join(root,'admin.html'))||!read('admin.html').includes('copes-owner-auth-v1'))throw Error('Owner dashboard missing');
 for(const f of account)if(!fs.existsSync(path.join(root,f)))throw Error('Reviewed customer-account release missing: '+f);
 if(read('customer-account-core.js').includes('bclnypsfhfmsgyoapjxt'))throw Error('Staging account config cannot enter production');
}
if(fs.existsSync(target)){if(fs.lstatSync(target).isSymbolicLink()||!fs.statSync(target).isDirectory()||fs.readdirSync(target).length)throw Error('dist must be absent or empty');}
for(const f of new Set(files)){
 const input=path.resolve(root,f), dest=path.resolve(target,f);
 if(!input.startsWith(root+path.sep)||!dest.startsWith(target+path.sep)||!fs.lstatSync(input).isFile()||fs.lstatSync(input).isSymbolicLink()||!fs.realpathSync(input).startsWith(root+path.sep))throw Error('Unsafe/missing file: '+f);
}
for(const f of new Set(files)){const dest=path.join(target,f);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,f),dest);}
if(mode==='staging'){
 for(const f of textFiles){
  const dest=path.join(target,f);
  let content=read(f).replaceAll(productionSupabaseUrl,stagingSupabaseUrl);
  for(const sourceKey of stagingConfig.sourceKeys)content=content.replaceAll(sourceKey,stagingConfig.key);
  content=content.replaceAll(stagingKeyPlaceholder,stagingConfig.key);
  if(f==='index.html'){
   if(content.includes('staging-preview.js')||content.includes('staging-controlled-checkout.js'))throw Error('Staging scripts must not be loaded by the source storefront');
   const head=content.match(/<head\b[^>]*>/i);
   const cartItems='function checkoutItems(){return Array.from(cart,([sku,quantity])=>({sku,quantity}));}';
   const body=content.match(/<\/body>/i);
   if(!head||!body||content.split(cartItems).length!==2)throw Error('Staging storefront integration points are missing or ambiguous');
   content=content.replace(head[0],`${head[0]}<meta name="robots" content="noindex,nofollow"><script src="/staging-preview.js?v=3"></script>`);
   content=content.replace(cartItems,`${cartItems}\nif(new URLSearchParams(location.search).has("controlled_checkout"))window.copeStagingCheckoutItems=()=>customerSaved&&customerReady?checkoutItems():[];`);
   content=content.replace(/<\/body>/i,'<script src="staging-controlled-checkout.js?v=3"></script></body>');
  }
  fs.writeFileSync(dest,content);
 }
 const stagingHost=`${stagingProjectRef}.supabase.co`;
 for(const f of new Set(files)){
  const content=fs.readFileSync(path.join(target,f));
  if(content.includes(Buffer.from(productionProjectRef))||content.includes(Buffer.from(productionSupabaseUrl))||content.includes(Buffer.from(stagingConfig.productionKey))||content.includes(Buffer.from(stagingKeyPlaceholder)))throw Error('Production Supabase reference or public key remains in staging artifact');
  if(textFiles.includes(f)&&[...content.toString('utf8').matchAll(/https:\/\/([a-z0-9-]+\.supabase\.co)/gi)].some(match=>match[1]!==stagingHost))throw Error('Unexpected Supabase project in staging artifact');
 }
}
if(productionLike){
 fs.writeFileSync(path.join(target,'_headers'),"/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Content-Security-Policy: object-src 'none'; base-uri 'self'; frame-ancestors 'none'\n"+(mode==='production-preview'?"  X-Robots-Tag: noindex, nofollow\n":"")+"/admin*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n/account*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n");
 // No Pages Functions: all payment/auth/fulfillment remains in Supabase.
 fs.writeFileSync(path.join(target,'_routes.json'),JSON.stringify({version:1,include:['/*'],exclude:['/*']}));
}
console.log(`Cloudflare ${mode} static artifact: ${new Set(files).size} allowlisted source files; no SQL, docs or server source.`);
