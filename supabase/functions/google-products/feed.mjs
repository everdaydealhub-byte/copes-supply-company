// Google Merchant Center RSS, using only the public catalog's sale fields.
export const site = "https://shopcopessupply.com";
export const seller = "Cope's Supply Company";
export const feedBase = "https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/google-products";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = v => String(v ?? "").replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,"").trim();
const xml = v => clean(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&apos;");
const tag = (name,v) => "<g:"+name+">"+xml(v)+"</g:"+name+">";
const measured = v => v!==null&&v!==""&&Number.isFinite(Number(v))&&Number(v)>0;

export function inlineImage(value) {
  if(typeof value!=="string" || value.length>350000) return null;
  const match=value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if(!match)return null;
  try {
    const bytes=Uint8Array.from(atob(match[2]), c=>c.charCodeAt(0));
    const prefix=String.fromCharCode(...bytes.slice(0,12));
    const valid=match[1]==="jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:
      match[1]==="png"?bytes[0]===137&&prefix.slice(1,4)==="PNG"&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10:
      prefix.slice(0,4)==="RIFF"&&prefix.slice(8,12)==="WEBP";
    return valid?{bytes,type:"image/"+match[1],ext:match[1]==="jpeg"?"jpg":match[1]}:null;
  }catch{return null;}
}
export async function imageKey(image) {
  const digest=await crypto.subtle.digest("SHA-256",image.bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function imageLink(p) {
  const data=inlineImage(p.image_url);
  if(data)return feedBase+"/image/"+p.id+"/"+await imageKey(data)+"."+data.ext;
  try {
    const url=new URL(p.image_url);
    if(url.protocol==="https:"&&!url.username&&!url.password&&!url.hash)return url.href;
  }catch{}
  return null;
}
export function packInfo(p) {
  const sku=clean(p.sku), name=clean(p.name), description=clean(p.description);
  const joint=/joint.?protect/i.test([sku,name,p.category,description].join(" "))||/^jp[-_ ]/i.test(sku);
  const match=(name+" "+sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const bulk=joint&&(/^jp-500$/i.test(sku)?500:(/^jp[-_ ]*1000$/i.test(sku)||/minimum purchase of 1000/i.test(name))?1000:0);
  return {joint,pack:bulk||(joint&&match?Number(match[1]):0),title:bulk?bulk+"-piece bulk joint protectors":name,description:bulk?"Joint protector package.":description};
}
export async function productItem(p,availability) {
  if(!p || p.active!==true || p.draft!==false || p.out_of_stock!==false || !uuid.test(p.id)||availability?.[p.id]!==true)return null;
  const sku=clean(p.sku);
  if(!sku || sku!==p.sku)return null;
  const {joint,pack,title,description}=packInfo(p);
  if((joint&&!pack)||!title||title.length>150||!description||description.length>5000)return null;
  const cents=Math.round(Number(p.price)*100);
  if(!Number.isSafeInteger(cents)||cents<=0)return null;
  // Exactly the single-unit measurement and rounding used in live-shipping-rates/parcel-plan.js.
  const dims=[p.box_length_in,p.box_width_in,p.box_height_in];
  if(![...dims,p.packed_weight_oz].every(measured))return null;
  const [length,width,height]=dims.map(Number).sort((a,b)=>b-a).map(n=>Math.ceil(n*10)/10);
  const weight=Math.ceil(Number(p.packed_weight_oz));
  if(length>108||weight>2400)return null;
  const image=await imageLink(p);
  if(!image)return null;
  const brand=joint?seller:sku==="sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting"?"Diablo":"";
  // Do not invent GTINs, MPNs or a manufacturer's brand. Unknown identifiers may need review in Merchant Center.
  const link=site+"/?product="+encodeURIComponent(sku);
  return "<item>"+[
    tag("id",p.id),tag("title",title),tag("description",description),tag("link",link),tag("image_link",image),
    tag("availability","in_stock"),tag("condition","new"),tag("price",(cents/100).toFixed(2)+" USD"),
    ...(brand?[tag("brand",brand)]:[]),...(p.category?[tag("product_type",p.category)]:[]),
    tag("shipping_weight",weight+" oz"),tag("shipping_length",length+" in"),tag("shipping_width",width+" in"),tag("shipping_height",height+" in"),
    tag("excluded_destination","Shopping_ads")
  ].join("")+"</item>";
}
export function rss(items) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>'+xml(seller)+'</title><link>'+site+'/</link><description>Public concrete tools and supplies available to buy online.</description>\n'+items.join("\n")+'\n</channel></rss>\n';
}
export function storefrontOpen(html) {
  return /\bconst LIVE_STOREFRONT_READY\s*=\s*true\s*;/.test(html)&&html.includes('id="merchant-product"');
}
