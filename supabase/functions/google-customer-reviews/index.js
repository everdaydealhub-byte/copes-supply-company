import {configured,verifyReviewProof} from "../_shared/google-reviews-proof.js";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST,OPTIONS","Access-Control-Allow-Headers":"apikey,content-type","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
const empty=(status=204)=>new Response(null,{status,headers});
// Use the store's maximum published handling time (3 business days) plus the
// slowest parcel's quoted transit estimate. Skip weekends and observed US
// federal holidays conservatively (carrier-specific schedules may vary).
function holidays(year){
 const observed=(month,day)=>{
  const d=new Date(Date.UTC(year,month,day));
  if(d.getUTCDay()===6)d.setUTCDate(d.getUTCDate()-1);
  if(d.getUTCDay()===0)d.setUTCDate(d.getUTCDate()+1);
  return d.toISOString().slice(0,10);
 };
 const nth=(month,weekday,n)=>{
  const d=new Date(Date.UTC(year,month,1));
  d.setUTCDate(1+(weekday-d.getUTCDay()+7)%7+7*(n-1));
  return d.toISOString().slice(0,10);
 };
 const last=new Date(Date.UTC(year,5,0));
 last.setUTCDate(last.getUTCDate()-(last.getUTCDay()+6)%7);
 return [observed(0,1),nth(0,1,3),nth(1,1,3),last.toISOString().slice(0,10),observed(5,19),observed(6,4),nth(8,1,1),nth(9,1,2),observed(10,11),nth(10,4,4),observed(11,25)];
}
export function deliveryDate(paidAt,days){
 if(typeof paidAt!=="string"||!Number.isFinite(Date.parse(paidAt))||!Number.isInteger(days)||days<1||days>60)return null;
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(paidAt));
 const get=k=>Number(parts.find(p=>p.type===k).value);
 const date=new Date(Date.UTC(get("year"),get("month")-1,get("day")));
 const closed=new Set([date.getUTCFullYear()-1,date.getUTCFullYear(),date.getUTCFullYear()+1].flatMap(holidays));
 for(let remaining=3+days;remaining>0;){date.setUTCDate(date.getUTCDate()+1);if(date.getUTCDay()!==0&&date.getUTCDay()!==6&&!closed.has(date.toISOString().slice(0,10)))remaining--;}
 return date.toISOString().slice(0,10);
}
export function reviewData(order,quote){
 if(!order||order.fulfillment_state==="needs_review"||order.shipping_details?.address?.country!=="US"||typeof order.customer_email!=="string"||order.customer_email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.customer_email))return null;
 if(!quote||quote.used_order_id!==order.id||!Array.isArray(quote.rates))return null;
 const selected=quote.rates.find(r=>r.rate_id===order.shipping_quote?.rate_id);
 const date=deliveryDate(order.paid_at,selected?.estimated_days);
 if(!date)return null;
 return {merchant_id:5951008751,order_id:order.id,email:order.customer_email,delivery_country:"US",estimated_delivery_date:date};
}
Deno.serve(async req=>{
 if(req.headers.get("origin")!==origin)return empty(403);
 if(req.method==="OPTIONS")return empty();
 if(req.method!=="POST")return empty(405);
 try{
  if(Number(req.headers.get("content-length")||0)>256)return empty(413);
  const raw=await req.text();if(raw.length>256)return empty(413);
  let input;try{input=JSON.parse(raw);}catch{return empty(400);}
  const secret=Deno.env.get("GOOGLE_REVIEWS_RECEIPT_SECRET");
  if(!configured(secret))return empty(503);
  const id=await verifyReviewProof(input?.proof,secret);if(!id)return empty(403);
  const base=Deno.env.get("SUPABASE_URL"),svc=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!base||!svc)return empty(503);
  const read=async(table,params)=>{
   const url=new URL(base+"/rest/v1/"+table);url.search=new URLSearchParams(params).toString();
   const r=await fetch(url,{headers:{apikey:svc,Authorization:"Bearer "+svc},cache:"no-store",signal:AbortSignal.timeout(4000)});
   if(!r.ok)throw Error("Lookup unavailable");return await r.json();
  };
  const orders=await read("live_orders",{select:"id,customer_email,shipping_details,shipping_quote,paid_at,fulfillment_state",id:"eq."+id,status:"eq.paid",stripe_payment_intent_id:"not.is.null",stripe_session_id:"like.cs_live_*",paid_at:"gte."+new Date(Date.now()-7200000).toISOString(),limit:"2"});
  if(!Array.isArray(orders)||orders.length!==1)return empty();
  const order=orders[0],quoteId=order.shipping_quote?.quote_id;
  if(typeof quoteId!=="string"||!/^[0-9a-f-]{36}$/.test(quoteId))return empty(422);
  const quotes=await read("live_shipping_quotes",{select:"used_order_id,rates",id:"eq."+quoteId,used_order_id:"eq."+id,limit:"2"});
  const data=Array.isArray(quotes)&&quotes.length===1?reviewData(order,quotes[0]):null;
  if(!data)return empty(422);
  return new Response(JSON.stringify(data),{status:200,headers});
 }catch{return empty(503);}
});
