import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
import {planParcels,combineParcelRates,carrierParcel} from "./parcel-plan.js";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status,headers});
Deno.serve(async req=>{
if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Not allowed"},403);
try{
const base=Deno.env.get("SUPABASE_URL")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
const read=async(path:string)=>{const r=await fetch(base+"/rest/v1/"+path,{headers:h});if(!r.ok)throw Error("Database read failed");return await r.json();};
const raw=await req.text();if(raw.length>20000)return out({error:"Cart too large"},413);
const input=JSON.parse(raw),test=input.test===true;
if(test){
 const a=await fetch(base+"/auth/v1/user",{headers:{apikey:Deno.env.get("SUPABASE_ANON_KEY")!,Authorization:req.headers.get("authorization")||""}});
 if(!a.ok||(await a.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner sign-in required"},403);
}else{
 const gate=await read("live_checkout_gate?id=eq.true&select=enabled");
 if(gate.length!==1||gate[0].enabled!==true)return out({error:"Store checkout is not open yet."},503);
 if(Deno.env.get("LIVE_CHECKOUT_RELEASE")!=="approved")return out({error:"Live shipping and checkout approval required."},503);
 const stripe=(Deno.env.get("STRIPE_LIVE_SECRET_KEY")||"").trim();
 if(!/^(sk|rk)_live_/.test(stripe)||!Deno.env.get("STRIPE_LIVE_WEBHOOK_SECRET")?.startsWith("whsec_"))return out({error:"Payment configuration unavailable."},503);
}
const token=(Deno.env.get(test?"SHIPPO_TEST_API_KEY":"SHIPPO_LIVE_API_KEY")||"").trim();
if(!token.startsWith(test?"shippo_test_":"shippo_live_"))return out({error:"Shippo key is not configured."},503);
 const requested=input.items;
 if(!Array.isArray(requested)||requested.length<1||requested.length>40)return out({error:"Add items to cart first"},400);
 const products=await read("products?active=eq.true&out_of_stock=eq.false&select=sku,name,category,description,price,stock_quantity,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz");
 const inventory=await read("shared_inventory?sku=eq.joint-protectors&select=stock_quantity");const stock=inventory[0]?.stock_quantity;
 if(!Number.isSafeInteger(stock))return out({error:"Inventory unavailable"},503);
 const items:any[]=[];const seen=new Set();let pieces=0,jointSubtotal=0,otherSubtotal=0;
 for(const item of requested){
  if(typeof item?.sku!=="string"||seen.has(item.sku)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>100000)return out({error:"Invalid cart quantity"},400);
  seen.add(item.sku);const p=products.find((x:any)=>x.sku===item.sku);if(!p)return out({error:"Product unavailable"},409);
  const joint=/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
  const match=(p.name+" "+p.sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||p.sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const bulk=joint&&(/^jp-500$/i.test(p.sku)?500:/minimum purchase of 1000/i.test(p.name)?1000:0);
  const pack=bulk||(joint&&match?Number(match[1]):0);
  if(joint&&!pack)return out({error:"Custom quote item cannot be checked out"},400);
  const cents=bulk?bulk*(bulk===1000?9:10):Math.round(Number(p.price)*100);
  if(!Number.isSafeInteger(cents)||cents<=0||(!pack&&item.quantity>p.stock_quantity))return out({error:"Invalid price or insufficient stock"},409);
  const q=item.quantity;pieces+=pack*q;if(pack)jointSubtotal+=cents*q;else otherSubtotal+=cents*q;
  items.push({sku:p.sku,name:bulk?bulk+"-piece bulk joint protectors":p.name,quantity:q,pieces_per_pack:pack,unit_cents:cents});
 }
 if(pieces>stock)return out({error:"Not enough protectors in shared stock"},409);
 const rate=pieces>=1000?9:pieces>=500?10:0;
 const savings=rate?Math.max(0,jointSubtotal-pieces*rate):0;
 const subtotal=jointSubtotal+otherSubtotal-savings;
 if(!Number.isSafeInteger(subtotal)||subtotal<50||subtotal>99999999)return out({error:"Cart total outside limits"},400);

const fingerprint=JSON.stringify(items.map(i=>[i.sku,i.quantity,i.pieces_per_pack,i.unit_cents]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));

const a=input.address;
if(!a||a.country!=="US")return out({error:"US shipping only"},400);
const address:any={country:"US"};for(const k of ["name","line1","line2","city","state","postal_code"]){const v=a[k];if(typeof v!=="string"||v.length>150||(!v.trim()&&k!=="line2"))return out({error:"Complete shipping address required"},400);address[k]=v.trim();}
address.state=address.state.toUpperCase();if(!/^(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)$/.test(address.state)||!/^\d{5}(-\d{4})?$/.test(address.postal_code))return out({error:"Invalid US state or ZIP"},400);
let parcels;
try{parcels=planParcels(items,products,await read("shipping_boxes?select=*"));}
catch(error){return out({error:String((error as Error).message)},409);}
const senderRaw=Deno.env.get("LIVE_SHIPPING_SENDER_JSON");
const sender=senderRaw?JSON.parse(senderRaw):test?{name:"Cope's Supply Company",city:"Smithville",state:"TN",zip:"37166",country:"US"}:null;
if(!sender||sender.country!=="US"||sender.zip!=="37166"||(!test&&!sender.street1)||!sender.name||!sender.city||!sender.state)return out({error:"Shipping origin not verified"},503);
if(!test){
const budget=await fetch(base+"/rest/v1/rpc/claim_checkout_budget",{method:"POST",headers:h,body:JSON.stringify({p_lane:"shipping",p_units:parcels.length}),signal:AbortSignal.timeout(5000)});
if(!budget.ok)return out({error:"Checkout is temporarily unavailable. Please try again shortly."},503);
if(await budget.json()!==true)return out({error:"The store is busy. Please try again shortly."},429);
}
const list=await Promise.all(parcels.map(async parcel=>{
 const response=await fetch("https://api.goshippo.com/shipments/",{method:"POST",headers:{Authorization:"ShippoToken "+token,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({address_from:sender,address_to:{name:address.name,street1:address.line1,street2:address.line2,city:address.city,state:address.state,zip:address.postal_code,country:"US"},parcels:[carrierParcel(parcel)],async:false}),signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error("Carrier quote unavailable");
 const shipment=await response.json();
 if(shipment.test!==test||!Array.isArray(shipment.rates))throw Error("Carrier mode mismatch");
 return shipment.rates;
}));
const rates=combineParcelRates(list,test);
if(!rates.length)return out({error:"No UPS or USPS service returned a rate for every parcel. Please request a shipping quote."},409);
const publicRates=rates.map(({carrier,service,cents,rate_id})=>({carrier,service,cents,rate_id}));
if(test)return out({test:true,parcels,rates:publicRates});
const parcel={parcels};
const id=crypto.randomUUID();const save=await fetch(base+"/rest/v1/live_shipping_quotes",{method:"POST",headers:h,body:JSON.stringify({id,cart_fingerprint:fingerprint,address,package:parcel,rates})});if(!save.ok)return out({error:"Could not save shipping quote"},503);
return out({quote_id:id,rates:publicRates,parcel_count:parcels.length});
}catch{console.error("Live shipping rate request failed");return out({error:"Shipping rates unavailable"},503);}
});
