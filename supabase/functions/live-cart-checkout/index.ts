import {issueReviewProof} from "../_shared/google-reviews-proof.js";
import {buildQuotedCustomer,buildLockedSession,sameQuoteAddress} from "./locked-checkout.js";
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
const gate=await read("live_checkout_gate?id=eq.true&select=enabled");
if(gate.length!==1||gate[0].enabled!==true)return out({error:"Store checkout is not open yet."},503);
if(!Deno.env.get("SHIPPO_LIVE_API_KEY")?.startsWith("shippo_live_")||Deno.env.get("LIVE_CHECKOUT_RELEASE")!=="approved")return out({error:"Live shipping and checkout approval required."},503);
const stripe=(Deno.env.get("STRIPE_LIVE_SECRET_KEY")||"").trim();
if(!/^(sk|rk)_live_/.test(stripe)||!Deno.env.get("STRIPE_LIVE_WEBHOOK_SECRET")?.startsWith("whsec_"))return out({error:"Payment configuration unavailable."},503);
const raw=await req.text();if(raw.length>20000)return out({error:"Cart too large"},413);const input=JSON.parse(raw);
 if(input.policy_acknowledged!==true||typeof input.policy_version!=="string"||input.policy_version.length>80||!["en","es-MX"].includes(input.policy_language))return out({error:"Review and accept the current store policies first."},400);
 let customerId:string|null=null,customerEmail:string|null=null;
 if(input.checkout_mode==="account"){
  const authorization=req.headers.get("authorization")||"";
  if(!authorization.startsWith("Bearer "))return out({error:"Sign in again, or choose guest checkout."},401);
  const userResponse=await fetch(base+"/auth/v1/user",{headers:{apikey:Deno.env.get("SUPABASE_ANON_KEY")!,Authorization:authorization},signal:AbortSignal.timeout(8000)});
  if(!userResponse.ok)return out({error:"Sign in again, or choose guest checkout."},401);
  const user=await userResponse.json();
  if(typeof user.id!=="string"||user.id==="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4"||user.is_anonymous||!user.email_confirmed_at||typeof user.email!=="string")return out({error:"Verified customer account required."},403);
  customerId=user.id;customerEmail=user.email;
 }else if(input.checkout_mode!=="guest")return out({error:"Choose guest or account checkout."},400);
 const requested=input.items;
 if(!Array.isArray(requested)||requested.length<1||requested.length>40)return out({error:"Add items to cart first"},400);
 const products=await read("products?active=eq.true&out_of_stock=eq.false&select=sku,name,category,description,price,stock_quantity");
 const inventory=await read("shared_inventory?sku=eq.joint-protectors&select=stock_quantity");const stock=inventory[0]?.stock_quantity;
 if(!Number.isSafeInteger(stock))return out({error:"Inventory unavailable"},503);
 const items:any[]=[];const seen=new Set();let pieces=0,subtotal=0;
 for(const item of requested){
  if(typeof item?.sku!=="string"||seen.has(item.sku)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>100000)return out({error:"Invalid cart quantity"},400);
  seen.add(item.sku);const p=products.find((x:any)=>x.sku===item.sku);if(!p)return out({error:"Product unavailable"},409);
  const joint=/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
  const match=(p.name+" "+p.sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||p.sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const bulk=joint&&(/^jp-500$/i.test(p.sku)?500:(/^jp[-_ ]*1000$/i.test(p.sku)||/minimum purchase of 1000/i.test(p.name))?1000:0);
  const pack=bulk||(joint&&match?Number(match[1]):0);
  if(joint&&!pack)return out({error:"Custom quote item cannot be checked out"},400);
  const cents=Math.round(Number(p.price)*100);
  if(!Number.isSafeInteger(cents)||cents<=0||(!pack&&item.quantity>p.stock_quantity))return out({error:"Invalid price or insufficient stock"},409);
  const q=item.quantity;pieces+=pack*q;subtotal+=cents*q;
  items.push({sku:p.sku,name:bulk?bulk+"-piece bulk joint protectors":p.name,quantity:q,pieces_per_pack:pack,unit_cents:cents});
 }
 if(pieces>stock)return out({error:"Not enough protectors in shared stock"},409);
 if(!Number.isSafeInteger(subtotal)||subtotal<50||subtotal>99999999)return out({error:"Cart total outside limits"},400);

const fingerprint=JSON.stringify(items.map(i=>[i.sku,i.quantity,i.pieces_per_pack,i.unit_cents]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
const quote=input.shipping?.quote_id,rateId=input.shipping?.rate_id;
if(typeof quote!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(quote)||typeof rateId!=="string"||rateId.length>100)return out({error:"Choose a valid live shipping quote."},400);
const budget=await fetch(base+"/rest/v1/rpc/claim_checkout_budget",{method:"POST",headers:h,body:JSON.stringify({p_lane:"checkout",p_units:1}),signal:AbortSignal.timeout(5000)});
if(!budget.ok)return out({error:"Checkout is temporarily unavailable. Please try again shortly."},503);
if(await budget.json()!==true)return out({error:"The store is busy. Please try again shortly."},429);
const id=crypto.randomUUID(),expiry=Math.floor(Date.now()/1000)+35*60;
const reserve=await fetch(base+"/rest/v1/rpc/start_live_customer_order",{method:"POST",headers:h,body:JSON.stringify({p_id:id,p_quote:quote,p_fingerprint:fingerprint,p_rate:rateId,p_items:items,p_subtotal:subtotal,p_pieces:pieces,p_expiry:new Date(expiry*1000).toISOString(),p_policy_version:input.policy_version,p_policy_acknowledged:true,p_policy_language:input.policy_language,p_customer_id:customerId})});
if(!reserve.ok)return out({error:"Cart or shipping quote no longer available. Refresh shipping rates."},409);
const order=(await read("live_orders?id=eq."+id+"&select=shipping_cents,shipping_service,shipping_quote"))[0];
const address=order?.shipping_quote?.address;
if(!order||!address)throw Error("Missing reserved quote address");
const customerResponse=await fetch("https://api.stripe.com/v1/customers",{method:"POST",headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"live-customer-"+id},body:buildQuotedCustomer(address,id,customerEmail).toString(),signal:AbortSignal.timeout(12000)});
const customer=await customerResponse.json();
if(!customerResponse.ok||customer.livemode!==true||typeof customer.id!=="string"||!customer.id.startsWith("cus_")||customer.metadata?.cope_order_id!==id||!sameQuoteAddress(customer.shipping?.address,address))return out({error:"Quoted delivery address could not be confirmed. No payment link issued."},502);
const form=buildLockedSession({origin,orderId:id,customer:customer.id,items,shippingCents:order.shipping_cents,shippingService:order.shipping_service,expiry,locale:input.policy_language});
const sr=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"live-checkout-"+id},body:form.toString(),signal:AbortSignal.timeout(15000)});
const session=await sr.json();
if(!sr.ok||session.livemode!==true||typeof session.id!=="string"||!session.id.startsWith("cs_live_")||session.customer!==customer.id||session.metadata?.cope_address_locked!=="true"||session.shipping_address_collection!==null||session.amount_subtotal!==subtotal||session.total_details?.amount_shipping!==order.shipping_cents||session.automatic_tax?.enabled!==true||session.automatic_tax?.status!=="complete"||!Number.isSafeInteger(session.total_details?.amount_tax)||session.total_details.amount_tax<0||session.amount_total!==subtotal+order.shipping_cents+session.total_details.amount_tax||typeof session.url!=="string"||!session.url.startsWith("https://checkout.stripe.com/"))return out({error:"Checkout session requires review. No payment link issued."},502);
const patch=await fetch(base+"/rest/v1/live_orders?id=eq."+id+"&status=eq.pending&stripe_session_id=is.null",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({stripe_session_id:session.id})});
if(!patch.ok||(await patch.json()).length!==1)return out({error:"Checkout session could not be recorded. No payment link issued."},502);
const visit=input.chatgpt_referral;
if(typeof visit==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(visit)){
 try { await fetch(base+"/rest/v1/shopping_referral_orders",{method:"POST",headers:h,
  body:JSON.stringify({order_id:id,visit_id:visit}),signal:AbortSignal.timeout(750)}); }
 catch { /* Analytics must never interrupt checkout. */ }
}
// Optional review capability; failures must never prevent an already-created checkout.
let review_proof=null;
try{review_proof=await issueReviewProof(id,Deno.env.get("GOOGLE_REVIEWS_RECEIPT_SECRET"));}catch{}
return out({url:session.url,...(review_proof?{review_proof}:{})});
}catch{console.error("Live checkout failed; unresolved stock holds require reconciliation");return out({error:"Checkout unavailable."},503);}
});
