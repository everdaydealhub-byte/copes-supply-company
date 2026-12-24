// Explicit Cloudflare Pages artifact; no server source, SQL, docs, private tooling, or fixtures in production.
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd(), target=path.resolve(root,'dist'), mode=process.argv[2]||'staging';
if(!['staging','production'].includes(mode))throw Error('Use staging or production');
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
const stageExtra=["staging-admin-checkout.js","staging-controlled-checkout.js","staging-preview.js","staging-unavailable.html","_headers","_redirects","_routes.json","staging-assets/product-1.jpg","staging-assets/product-2.jpg"];
const productionFiles=[...common,...account.filter(f=>fs.existsSync(path.join(root,f)))];
const files=mode==='production'?productionFiles:[...common,...account,...stageExtra];
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const index=read('index.html');
if(mode==='staging'&&(!index.includes('bclnypsfhfmsgyoapjxt')||index.includes('qpaygnrzcwtrcbumfhvi')))throw Error('Wrong staging database');
if(mode==='production'&&(!index.includes('qpaygnrzcwtrcbumfhvi')||index.includes('bclnypsfhfmsgyoapjxt')||index.includes('staging-preview.invalid')))throw Error('Wrong production database');
if(mode==='production'){
 if(!fs.existsSync(path.join(root,'admin.html'))||!read('admin.html').includes('copes-owner-auth-v1'))throw Error('Owner dashboard missing');
 for(const f of account)if(!fs.existsSync(path.join(root,f)))throw Error('Reviewed customer-account release missing: '+f);
 if(read('customer-account-core.js').includes('bclnypsfhfmsgyoapjxt'))throw Error('Staging account config cannot enter production');
}
if(fs.existsSync(target)){if(fs.lstatSync(target).isSymbolicLink()||!fs.statSync(target).isDirectory()||fs.readdirSync(target).length)throw Error('dist must be absent or empty');}
for(const f of new Set(files)){
 const input=path.resolve(root,f), dest=path.resolve(target,f);
 if(!input.startsWith(root+path.sep)||!dest.startsWith(target+path.sep)||!fs.lstatSync(input).isFile()||fs.lstatSync(input).isSymbolicLink()||!fs.realpathSync(input).startsWith(root+path.sep))throw Error('Unsafe/missing file: '+f);
}
for(const f of new Set(files)){
 const dest=path.join(target,f);fs.mkdirSync(path.dirname(dest),{recursive:true});
 let contents=fs.readFileSync(path.join(root,f));
 if(mode==='staging'&&(/\.(?:html|m?js)$/.test(f))){
  let text=contents.toString('utf8')
   .replaceAll("https://qpaygnrzcwtrcbumfhvi.supabase.co","https://bclnypsfhfmsgyoapjxt.supabase.co")
   .replaceAll("sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9","sb_publishable_kvHjU96LE7FzquLXnT2qeQ_z4-B8HXA");
  if(f==="admin.html")text=text.replace("</body>",'<script src="staging-admin-checkout.js?v=1"></script></body>');
  contents=Buffer.from(text);
 }
 fs.writeFileSync(dest,contents);
}
if(mode==='staging'){
 const redirects=read("_redirects").split(/\r?\n/).filter(line=>!/^\/(?:admin|admin\.html|owner|owner\.html)\s/.test(line)).join("\n");
 fs.writeFileSync(path.join(target,"_redirects"),redirects+"\n");
 const stagedFiles=[...new Set(files)].filter(f=>f!=="_redirects").map(f=>path.join(target,f));
 for(const f of stagedFiles){
  if(!/\.(?:html|m?js)$/.test(f))continue;
  const text=fs.readFileSync(f,"utf8");
  if(text.includes("qpaygnrzcwtrcbumfhvi")||text.includes("sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9"))throw Error("Production backend leaked into staging artifact: "+path.relative(target,f));
 }
}
if(mode==='production'){
 fs.writeFileSync(path.join(target,'_headers'),"/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Content-Security-Policy: object-src 'none'; base-uri 'self'; frame-ancestors 'none'\n/admin*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n/account*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n");
 // No Pages Functions: all payment/auth/fulfillment remains in Supabase.
 fs.writeFileSync(path.join(target,'_routes.json'),JSON.stringify({version:1,include:['/*'],exclude:['/*']}));
}
console.log(`Cloudflare ${mode} static artifact: ${new Set(files).size} allowlisted source files; no SQL, docs or server source.`);
