import { rss, productItem, inlineImage, imageKey, storefrontOpen, site } from "./feed.mjs";

// Deliberately public GET endpoint. Service credentials stay in the edge runtime;
// only a fixed public-sale projection and checkout gate are read, never customer/order data.
const base = Deno.env.get("SUPABASE_URL");
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const expected = "https://qpaygnrzcwtrcbumfhvi.supabase.co";
const headers = { apikey: key, Authorization: "Bearer " + key };
// Same publishable key and RLS-limited catalog access as the storefront.
const publicHeaders = {apikey:"sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9"};
const common = {"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const respond = (body,status,type,head=false) => new Response(head?null:body,{status,headers:{...common,"Content-Type":type}});
const xml = (items,head) => respond(rss(items),200,"application/xml; charset=utf-8",head);
const error = (status,head) => respond(status===404?"Not found":"Feed temporarily unavailable",status,"text/plain; charset=utf-8",head);
async function read(path, publicRead=false) {
  if(base!==expected||!key)throw Error("Incorrect project configuration");
  const r=await fetch(base+"/rest/v1/"+path,{headers:publicRead?publicHeaders:headers,signal:AbortSignal.timeout(10000),cache:"no-store"});
  if(!r.ok)throw Error("Catalog read failed");
  return r.json();
}
async function pages(query,publicRead=false) {
  const result=[];
  for(let offset=0;offset<10000;offset+=100){
    const page=await read(query+"&limit=100&offset="+offset,publicRead);
    if(!Array.isArray(page))throw Error("Invalid catalog");
    result.push(...page);
    if(page.length<100)return result;
  }
  throw Error("Catalog pagination limit");
}
async function products() {
  // product_draft_private CHECK enforces draft => inactive. Public RLS independently permits only active products.
  const filter="&active=eq.true&out_of_stock=eq.false&order=id";
  const [catalog,packaging]=await Promise.all([
    pages("products?select=id,sku,name,category,description,price,image_url,active,out_of_stock"+filter,true),
    pages("products?select=id,packed_weight_oz,box_length_in,box_width_in,box_height_in"+filter)
  ]);
  const measured=new Map(packaging.map(p=>[p.id,p]));
  return catalog.filter(p=>measured.has(p.id)).map(p=>({...p,...measured.get(p.id),draft:false}));
}
Deno.serve(async req=>{
  const head=req.method==="HEAD";
  if(!head&&req.method!=="GET")return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
  try {
    const path=new URL(req.url).pathname.replace(/\/$/,"");
    const image=path.match(/\/google-products\/image\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{64})\.(jpg|png|webp)$/i);
    if(image){
      // The original product image is already public on the storefront; never serve hidden/draft images.
      const rows=await read("products?select=image_url&id=eq."+image[1]+"&active=eq.true",true);
      if(!Array.isArray(rows)||rows.length!==1)return error(404,head);
      const photo=inlineImage(rows[0].image_url);
      if(!photo||photo.ext!==image[3]||await imageKey(photo)!==image[2])return error(404,head);
      return respond(photo.bytes,200,photo.type,head);
    }
    if(!/\/google-products(?:\/feed\.xml)?$/.test(path))return error(404,head);
    const gate=await read("live_checkout_gate?id=eq.true&select=enabled");
    if(!Array.isArray(gate)||gate.length!==1||typeof gate[0].enabled!=="boolean")throw Error("Gate unavailable");
    // No offers while the store is closed: Google must not list products customers cannot buy.
    if(!gate[0].enabled)return xml([],head);
    const storefront=await fetch(site+"/",{signal:AbortSignal.timeout(10000),cache:"no-store"});
    if(!storefront.ok)throw Error("Storefront unavailable");
    if(!storefrontOpen(await storefront.text()))return xml([],head);
    const [rows,available]=await Promise.all([products(),read("rpc/storefront_inventory_status",true)]);
    if(!available||typeof available!=="object"||Array.isArray(available))throw Error("Inventory unavailable");
    const items=(await Promise.all(rows.map(row=>productItem(row,available)))).filter(Boolean);
    return xml(items,head);
  }catch{ return error(503,head); }
});
