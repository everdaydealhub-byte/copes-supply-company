// Live transactional notifications. Only server-side, exact production endpoint.
// Uses the existing queue; one durable claim per (order,kind), no automatic retransmission of uncertain sends.
const PROD="https://qpaygnrzcwtrcbumfhvi.supabase.co";
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const email=v=>typeof v==="string"&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const money=c=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(c/100);
const cents=v=>Number.isSafeInteger(v)&&v>=0&&v<=999999999;
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const names={customer_confirmation:"Order confirmation",customer_receipt:"Purchase receipt",customer_label:"Shipping label prepared",customer_shipment:"Your order has shipped",customer_transit:"Order tracking update",customer_delivery:"Your order was delivered"};
const descriptions={customer_confirmation:"Thank you for your order. Your payment has been confirmed and we are preparing your order.",customer_receipt:"Your payment has been confirmed. Retain this receipt for your records.",customer_label:"We prepared a shipping label. This does not mean the carrier has received your package yet.",customer_shipment:"Your order has been handed off for shipping. Tracking information is below.",customer_transit:"The carrier has reported movement or partial delivery. Check each parcel for the latest status.",customer_delivery:"The carrier confirmed delivery of all parcels in your order."};
export function buildLiveMail(kind,s,id){
 if(!Object.hasOwn(names,kind)||!uuid(id)||s?.order_id!==id||!email(s.email)||!Array.isArray(s.items)||s.items.length<1||s.items.length>100||![s.subtotal_cents,s.shipping_cents,s.tax_cents].every(cents))throw Error("Invalid order snapshot");
 const lines=s.items.map(i=>{
  if(typeof i?.name!=="string"||i.name.length<1||i.name.length>400||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>100000)throw Error("Invalid order item");
  return i.quantity+" × "+i.name;
 });
 const total=s.subtotal_cents+s.shipping_cents+s.tax_cents;
 if(!cents(total))throw Error("Invalid total");
 const original=s.items.every(i=>cents(i.unit_cents))?s.items.reduce((sum,i)=>sum+i.unit_cents*i.quantity,0):null;
 const pricing=[...(cents(original)&&original>s.subtotal_cents?["Original product subtotal: "+money(original),"Bulk purchase savings: "+money(original-s.subtotal_cents)]:[]),"Product subtotal: "+money(s.subtotal_cents),"Shipping: "+money(s.shipping_cents),"Sales tax: "+money(s.tax_cents),"Total paid: "+money(total)];
 const track=[];
 if(!["customer_confirmation","customer_receipt"].includes(kind)){
  const parcels=Array.isArray(s.parcel_labels)&&s.parcel_labels.length?s.parcel_labels:[s];
  if(parcels.length>8)throw Error("Invalid parcel count");
  for(const [i,p] of parcels.entries()){
   const carrier=p.label_carrier||s.label_carrier||String(s.label_service||s.shipping_service||"").split(" ")[0];
   const n=p.tracking_number;
   if(!["UPS","USPS"].includes(carrier)||!/^[A-Za-z0-9]{8,40}$/.test(n||""))throw Error("Invalid tracking");
   const url=carrier==="UPS"?"https://www.ups.com/track?tracknum="+encodeURIComponent(n):"https://tools.usps.com/go/TrackConfirmAction?tLabels="+encodeURIComponent(n);
   track.push({title:"Parcel "+(i+1)+": "+carrier+" "+n,url});
  }
 }
 const title=names[kind], intro=descriptions[kind], order="Order: "+id;
 const text=[title,intro,order,...lines,...pricing,...track.map(t=>t.title+" — "+t.url),"Guest or registered customer: keep this email for your records. If you created an account, you can also check My Account.","¿Necesita ayuda con su pedido? Visite Soporte al cliente.","Cope’s Supply Company · Smithville, Tennessee · https://shopcopessupply.com/"].join("\n");
 const html='<main style="font:15px Arial,sans-serif;color:#192a39;max-width:640px;margin:auto;padding:16px"><h1 style="background:#102b45;color:white;padding:16px">COPE’S SUPPLY COMPANY</h1><h2>'+esc(title)+'</h2><p>'+esc(intro)+'</p><p>'+esc(order)+'</p><ul>'+lines.map(l=>'<li>'+esc(l)+'</li>').join("")+'</ul>'+pricing.map(l=>'<p>'+esc(l)+'</p>').join("")+track.map(t=>'<p><a href="'+esc(t.url)+'">'+esc(t.title)+'</a></p>').join("")+'<p>Keep this email for your records. ¿Necesita ayuda? <a href="https://shopcopessupply.com/#support">Customer Support</a>.</p></main>';
 return {from:"Cope’s Supply Company <quotes@notify.shopcopessupply.com>",to:[s.email],subject:"Cope’s Supply | "+title,text,html};
}
export async function dispatchLiveMail(base,h,id,options={}){
 if(base!==PROD||!uuid(id)||!h?.apikey||!h?.Authorization)throw Error("Live mail is not configured");
 const key=(options.resendKey??(typeof Deno!=="undefined"?Deno.env.get("RESEND_API_KEY"):""))||"";
 if(!key.startsWith("re_"))return {sent:0,review:0,configured:false};
 const fetcher=options.fetcher??fetch;
 const rpc=async(name,data)=>{
  const r=await fetcher(base+"/rest/v1/rpc/"+name,{method:"POST",headers:{...h,"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error("Notification RPC unavailable");
  return r.json();
 };
 let sent=0,review=0;
 for(let n=0;n<6;n++){
  const claim=await rpc("live_transactional_mail_claim",{p_order:id});if(claim===null)break;
  if(!uuid(claim.claim_token)||!Object.hasOwn(names,claim.kind))throw Error("Invalid notification claim");
  let payload,error=null,provider=null;
  try{payload=buildLiveMail(claim.kind,claim.snapshot,id)}catch{error="invalid_snapshot";}
  if(payload){
   try{
    const response=await fetcher("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"copes-live-mail-v1-"+id+"-"+claim.kind},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
    if(!response.ok)error="provider_rejected";else{const result=await response.json();if(uuid(result.id))provider=result.id;else error="uncertain";}
   }catch{error="uncertain";}
  }
  const saved=await rpc("live_transactional_mail_finish",{p_order:id,p_kind:claim.kind,p_claim:claim.claim_token,p_provider:provider,p_error:error});
  if(saved!==true)throw Error("Notification reconciliation required");
  if(provider)sent++;else review++;
 }
 return {sent,review,configured:true};
}
