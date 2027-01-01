// Read-only analytics receipt. A live Stripe Checkout session is a high-entropy
// capability already issued to that buyer, not a public order ID. Never return it,
// customer details, Stripe identifiers, or any unconfirmed order information.
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST,OPTIONS","Access-Control-Allow-Headers":"apikey,content-type","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
const empty=(status=204)=>new Response(null,{status,headers});
const validToken=s=>typeof s==="string"&&/^cs_live_[A-Za-z0-9]{32,200}$/.test(s);
const nonnegative=n=>Number.isSafeInteger(n)&&n>=0;
export async function receipt(row,session){
 if(!row||!validToken(session)||!nonnegative(row.subtotal_cents)||row.subtotal_cents===0||!nonnegative(row.shipping_cents)||!nonnegative(row.tax_cents)||!Array.isArray(row.items)||!row.items.length||row.items.length>40)return null;
 const items=[];
 for(const i of row.items){
  if(typeof i.sku!=="string"||!i.sku||i.sku.length>150||typeof i.name!=="string"||!i.name||!Number.isSafeInteger(i.unit_cents)||i.unit_cents<=0||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>100000)return null;
  items.push({item_id:i.sku,item_name:i.name.slice(0,150),quantity:i.quantity,price:i.unit_cents/100});
 }
 const sum=row.items.reduce((n,i)=>n+i.unit_cents*i.quantity,0);
 if(!Number.isSafeInteger(sum)||sum!==row.subtotal_cents)return null;
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("copes-ga4-purchase-v1:"+session));
 const transaction_id="ga_"+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
 return {transaction_id,value:sum/100,shipping:row.shipping_cents/100,tax:row.tax_cents/100,items};
}
Deno.serve(async req=>{
 if(req.headers.get("origin")!==origin)return empty(403);
 if(req.method==="OPTIONS")return empty();
 if(req.method!=="POST")return empty(405);
 try{
  if(Number(req.headers.get("content-length")||0)>512)return empty(413);
  const raw=await req.text();if(raw.length>512)return empty(413);
  let input;try{input=JSON.parse(raw);}catch{return empty(400);}
  const token=input?.session;if(!validToken(token))return empty(400);
  const base=Deno.env.get("SUPABASE_URL"),svc=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!base||!svc)return empty(503);
  // Only a reconciled, paid live order can be counted, and only for a recent return.
  const url=new URL(base+"/rest/v1/live_orders");
  url.search=new URLSearchParams({select:"items,subtotal_cents,shipping_cents,tax_cents",stripe_session_id:"eq."+token,status:"eq.paid",stripe_payment_intent_id:"not.is.null",paid_at:"gte."+new Date(Date.now()-86400000).toISOString(),limit:"2"}).toString();
  const r=await fetch(url,{headers:{apikey:svc,Authorization:"Bearer "+svc},cache:"no-store",signal:AbortSignal.timeout(4000)});
  if(!r.ok)return empty(503);
  const rows=await r.json();if(!Array.isArray(rows)||rows.length!==1)return empty();
  const data=await receipt(rows[0],token);if(!data)return empty();
  return new Response(JSON.stringify(data),{status:200,headers});
 }catch{return empty(503);}
});
