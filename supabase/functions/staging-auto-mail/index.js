// PRIVATE STAGING ONLY. This function never sends to any customer address from a row.
// Durable DB claim plus provider idempotency; ambiguous responses require review, no blind retry.
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const kinds={confirmation:"Order confirmation",receipt:"Purchase receipt",label_created:"Shipping label and tracking",in_transit:"Tracking update — in transit",delivered:"Tracking update — delivered"};
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const same=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=c=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(c/100);
const cents=n=>Number.isSafeInteger(n)&&n>=0&&n<=99999999;
export function messageFor(kind,s,order){
 if(!Object.hasOwn(kinds,kind)||!s||s.order_id!==order||!["guest","account"].includes(s.mode)||!Array.isArray(s.items)||s.items.length<1||s.items.length>40||
 ![s.subtotal_cents,s.shipping_cents,s.tax_cents].every(cents))throw Error("Invalid snapshot");
 const items=s.items.map(i=>{if(typeof i.name!=="string"||i.name.length>400||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>100000)throw Error("Invalid order item");return i.quantity+" × "+i.name;});
 const title=kinds[kind],ref=order.slice(0,8).toUpperCase();
 const note={confirmation:"Your simulated payment was verified by the signed Stripe sandbox webhook.",receipt:"This is a receipt for a sandbox payment. No real money was charged.",label_created:"A Shippo test label was created. No parcel has shipped.",in_transit:"The documented Shippo test tracking fixture reports IN TRANSIT. No real parcel is moving.",delivered:"The documented Shippo test tracking fixture reports DELIVERED. No real parcel was delivered."}[kind];
 const lines=["TEST ONLY — no purchase or shipment",title,note,"Order: "+ref,...items,"Subtotal: "+money(s.subtotal_cents),"Shipping: "+money(s.shipping_cents),"Tax: "+money(s.tax_cents),"Total paid (test): "+money(s.subtotal_cents+s.shipping_cents+s.tax_cents)];
 if(!["confirmation","receipt"].includes(kind)){
  if(!["UPS","USPS"].includes(s.carrier)||typeof s.tracking_number!=="string"||s.tracking_number.length<1||s.tracking_number.length>120)throw Error("Invalid test tracking snapshot");
  lines.push("Carrier: "+s.carrier,"Test tracking number: "+s.tracking_number,"Status: "+s.tracking_status,"Test tracking only; this is not a real carrier shipment.");
 }
 lines.push(s.mode==="guest"?"Guest checkout — no account required. Keep this email for your records.":"Staging customer account — view order information in My Account.","Cope’s Supply Company · Smithville, Tennessee");
 const html='<html><body style="font-family:Arial,sans-serif;color:#182731"><div style="background:#102b45;color:white;padding:18px;font-size:22px;font-weight:bold">COPE’S SUPPLY COMPANY</div><p style="background:#fff0c4;padding:12px;font-weight:bold">TEST ONLY — NO ACTUAL PURCHASE OR SHIPMENT</p><h2>'+esc(title)+'</h2>'+lines.slice(2).map(l=>'<p>'+esc(l)+'</p>').join("")+'</body></html>';
 return {subject:"TEST ONLY — Cope’s Supply | "+title+" | "+ref,text:lines.join("\n"),html};
}
export async function handle(req,env,fetcher=fetch){
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";let modern="";try{modern=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}").default||""}catch{}
 const authorized=(service&&same(req.headers.get("authorization")||"","Bearer "+service))||(modern.startsWith("sb_secret_")&&same(req.headers.get("apikey")||"",modern));
 if(req.method!=="POST"||env("SUPABASE_URL")!==STAGE||!authorized||!service)return out({error:"Not allowed"},403);
 const key=env("STAGING_RESEND_API_KEY")||"",recipient=(env("STAGING_TEST_MAIL_RECIPIENT")||"").trim(),configured=key.startsWith("re_")&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)&&recipient.length<=254;
 let input;try{const raw=await req.text();if(raw.length>1000)return out({error:"Invalid request"},400);input=JSON.parse(raw)}catch{return out({error:"Invalid request"},400)}
 if(input?.action==="configuration")return out({test_only:true,configured,recipient_fixed:true,checkout_enabled:false,registration_enabled:false});
 if(input?.action!=="dispatch"||!uuid(input.order_id)||Object.keys(input).some(k=>!["action","order_id"].includes(k)))return out({error:"Exact staging order required"},400);
 if(!configured)return out({error:"Staging mail settings unavailable; no claim taken"},503);
 const id=input.order_id,h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
 const rpc=async(name,body)=>{
  const r=await fetcher(STAGE+"/rest/v1/rpc/"+name,{method:"POST",headers:h,body:JSON.stringify(body),signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error("RPC failure");return r.json();
 };
 let sent=0,review=0,claimed=0;
 try{
  for(let i=0;i<5;i++){
   const c=await rpc("staging_auto_mail_claim",{p_order:id});if(c===null)break;
   if(!uuid(c.claim_token)||!Object.hasOwn(kinds,c.kind))throw Error("Invalid claim");
   claimed++;let provider=null,error=null,body;
   try{body=messageFor(c.kind,c.snapshot,id)}catch{error="invalid_snapshot"}
   if(body){
    try{
     const r=await fetcher("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"cope-stage-auto-v1-"+id+"-"+c.kind},body:JSON.stringify({from:"Cope’s Supply Company <quotes@notify.shopcopessupply.com>",to:[recipient],...body}),signal:AbortSignal.timeout(8000)});
     if(!r.ok)error="provider_rejected";else{const d=await r.json();if(uuid(d.id))provider=d.id;else error="uncertain"}
    }catch{error="uncertain"}
   }
   const saved=await rpc("staging_auto_mail_finish",{p_order:id,p_kind:c.kind,p_claim:c.claim_token,p_provider_id:provider,p_error:error});
   if(saved!==true)throw Error("Finish failed; do not resend");
   if(provider)sent++;else review++;
  }
  return out({test_only:true,claimed,provider_accepted:sent,review,delivery_confirmed:false});
 }catch{return out({error:"Mail dispatch requires review; do not blindly retry",test_only:true,claimed,provider_accepted:sent,review},503)}
}
if(typeof Deno!=="undefined")Deno.serve(req=>handle(req,k=>Deno.env.get(k)));
