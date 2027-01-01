import assert from 'node:assert/strict';
import { productItem,rss,inlineImage,imageKey,storefrontOpen,feedBase } from '../supabase/functions/google-products/feed.mjs';
const id="3e326efe-8a9d-4bf0-a75f-06603f04e7be";
const photo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jm1sAAAAASUVORK5CYII=";
const row={id,sku:"jp-100",name:"Joint Protectors 100 pack",description:"Concrete & tools <sample>",category:"Joint Protectors",price:12.99,image_url:photo,active:true,draft:false,out_of_stock:false,packed_weight_oz:3.2,box_length_in:12,box_width_in:4,box_height_in:2.5};
const available={[id]:true};
const item=await productItem(row,available);
assert.ok(item.includes("<g:price>12.99 USD</g:price>"));
assert.ok(item.includes("Concrete &amp; tools &lt;sample&gt;"));
assert.ok(item.includes("<g:shipping_weight>4 oz</g:shipping_weight>"));
assert.ok(item.includes("<g:shipping_height>2.5 in</g:shipping_height>"));
assert.ok(item.includes("https://shopcopessupply.com/?product=jp-100"));
const img=inlineImage(photo);const imageUrl=feedBase+"/image/"+id+"/"+await imageKey(img)+".png";
assert.ok(item.includes(imageUrl));
for(const patch of [{active:false},{draft:true},{out_of_stock:true},{price:0},{image_url:""},{packed_weight_oz:null},{box_width_in:0},{name:"Quote",sku:"jp-custom"},{image_url:"data:image/png;base64,AAAA"}])assert.equal(await productItem({...row,...patch},available),null);
assert.equal(await productItem(row,{}),null);
assert.ok((await productItem({...row,price:13.25},available)).includes("13.25 USD"));
assert.ok(!rss([]).includes("<item>"));
assert.ok(!storefrontOpen('const LIVE_STOREFRONT_READY=false;<section id="merchant-product">'));
assert.ok(!storefrontOpen('const LIVE_STOREFRONT_READY=true;'));
assert.ok(storefrontOpen('const LIVE_STOREFRONT_READY=true;<section id="merchant-product">'));

// No real database writes or backend calls in tests. Drive only the new endpoint with mocked reads.
let handler,gate=false,frontend=false,stock=true,fail=false;
globalThis.Deno={env:{get:k=>k==="SUPABASE_URL"?"https://qpaygnrzcwtrcbumfhvi.supabase.co":"fixture"},serve:f=>{handler=f}};
const original=globalThis.fetch;
globalThis.fetch=async (url,options)=>{
 const s=String(url);
 if(s==="https://shopcopessupply.com/")return new Response('const LIVE_STOREFRONT_READY='+frontend+';<section id="merchant-product">');
 if(s.includes("live_checkout_gate"))return Response.json([{enabled:gate}]);
 if(s.includes("rpc/storefront_inventory_status"))return fail?new Response(null,{status:500}):Response.json({[id]:stock});
 if(s.includes("select=image_url")){assert.ok(options.headers.apikey.startsWith("sb_publishable_"));assert.ok(!s.includes("draft="));return Response.json([{image_url:photo}]);}
 if(s.includes("products?select=id,sku")){assert.ok(options.headers.apikey.startsWith("sb_publishable_"));return Response.json([{id,row:undefined,sku:row.sku,name:row.name,category:row.category,description:row.description,price:row.price,image_url:row.image_url,active:row.active,out_of_stock:row.out_of_stock}]);}
 if(s.includes("products?select=id,packed_weight_oz")){assert.equal(options.headers.apikey,"fixture");return Response.json([{id,packed_weight_oz:row.packed_weight_oz,box_length_in:row.box_length_in,box_width_in:row.box_width_in,box_height_in:row.box_height_in}]);}
 throw Error("Unexpected request");
};
try{
 await import('../supabase/functions/google-products/index.js');
 const url=feedBase+"/feed.xml";
 let result=await handler(new Request(url));assert.equal(result.status,200);assert.ok(!(await result.text()).includes("<item>"));
 gate=true;result=await handler(new Request(url));assert.ok(!(await result.text()).includes("<item>"));
 frontend=true;result=await handler(new Request(url));assert.ok((await result.text()).includes("12.99 USD"));
 stock=false;result=await handler(new Request(url));assert.ok(!(await result.text()).includes("<item>"));
 fail=true;result=await handler(new Request(url));assert.equal(result.status,503);
 result=await handler(new Request(imageUrl));assert.equal(result.status,200);assert.equal(result.headers.get("Content-Type"),"image/png");
 result=await handler(new Request(feedBase+"/image/"+id+"/"+"0".repeat(64)+".png"));assert.equal(result.status,404);
 result=await handler(new Request(url,{method:"POST"}));assert.equal(result.status,405);
}finally{globalThis.fetch=original;delete globalThis.Deno;}
console.log("Merchant feed tests passed: gates, catalog changes, missing data, XML escaping, images, price, stock, and read-only endpoint.");
