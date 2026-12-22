// One-time private production sender and tax-configuration verification. Never processes orders.
import {buildLiveMail} from "./live-transactional-mail.js";
const PROD="https://qpaygnrzcwtrcbumfhvi.supabase.co",deadline=Date.parse("2026-12-22T04:00:00Z");
const APPROVED_SHA256="__APPROVED_RECIPIENT_SHA256__";
const fixtureId="dec21000-0000-4000-8000-000000000001";
const out=(d,status=200)=>new Response(JSON.stringify(d),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const eq=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
export async function handle(req,env,fetcher=fetch,now=Date.now,delay=ms=>new Promise(r=>setTimeout(r,ms))){
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";let modern="";try{modern=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}").default||""}catch{}
 if(req.method!=="POST"||env("SUPABASE_URL")!==PROD||!service||!(eq(req.headers.get("authorization")||"","Bearer "+service)||modern.startsWith("sb_secret_")&&eq(req.headers.get("apikey")||"",modern)))return out({error:"Not allowed"},403);
 if(now()>deadline)return out({error:"One-time diagnostic expired"},410);
 let input;try{const raw=await req.text();if(raw.length>500)throw Error();input=JSON.parse(raw)}catch{return out({error:"Invalid request"},400)}
 const isTax=input.action==="tax_configuration", isMail=input.action==="test_production_sender";
 if(!isTax&&!isMail)return out({error:"Unsupported action"},400);
 if(Object.keys(input).some(k=>!["action","confirm_test_only","recipient"].includes(k))||input.confirm_test_only!==true)return out({error:"Explicit diagnostic confirmation required"},400);
 try{
  const g=await fetcher(PROD+"/rest/v1/live_checkout_gate?id=eq.true&select=enabled",{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(6000)});
  const gate=g.ok?await g.json():[];if(!Array.isArray(gate)||gate.length!==1||gate[0].enabled!==false)return out({error:"Checkout must remain closed"},409);
  if(isTax){
   const key=env("STRIPE_LIVE_SECRET_KEY")||"";if(!/^(sk|rk)_live_/.test(key))return out({error:"Live Stripe key unavailable"},503);
   const read=async path=>{const r=await fetcher("https://api.stripe.com/v1/"+path,{headers:{Authorization:"Bearer "+key},signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("Stripe read rejected");return r.json()};
   const [s,r]=await Promise.all([read("tax/settings"),read("tax/registrations?status=active&limit=100")]);
   if(s.livemode!==true||!Array.isArray(r.data)||r.data.some(x=>x.livemode!==true||x.status!=="active"))return out({error:"Live tax mode not confirmed"},409);
   return out({settings_status:s.status,head_office_country:s.head_office?.address?.country||null,head_office_state:s.head_office?.address?.state||null,preset_tax_code:s.defaults?.tax_code||null,default_tax_behavior:s.defaults?.tax_behavior||null,registrations:r.data.map(x=>({country:x.country,state:x.country_options?.us?.state||null})),more:r.has_more===true,read_only:true,real_tax_calculation:false});
  }
  const email=typeof input.recipient==="string"?input.recipient.trim().toLowerCase():"";
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(email))),x=>x.toString(16).padStart(2,"0")).join("");
  if(!/^[a-f0-9]{64}$/.test(APPROVED_SHA256)||!eq(hash,APPROVED_SHA256))return out({error:"Only the approved test inbox is permitted"},403);
  const key=env("RESEND_API_KEY")||"";if(!key.startsWith("re_"))return out({error:"Production sender key unavailable"},503);
  const snapshot={order_id:fixtureId,email,items:[{name:"TEST ONLY — Joint protectors (synthetic fixture)",unit_cents:1299,quantity:1}],subtotal_cents:1299,shipping_cents:656,tax_cents:191,label_carrier:"USPS",tracking_number:"TEST00000001"};
  const kinds=["customer_confirmation","customer_receipt","customer_shipment","customer_transit"],results=[];
  for(const kind of kinds){
   const m=buildLiveMail(kind,snapshot,fixtureId);
   m.subject="TEST ONLY — production sender check | "+m.subject;
   m.text="TEST ONLY — NO PURCHASE, PAYMENT OR SHIPMENT. All order and tracking details are synthetic.\n\n"+m.text;
   m.html='<p style="padding:12px;font-weight:bold;background:#fff3cd">TEST ONLY — NO PURCHASE, PAYMENT OR SHIPMENT. All order and tracking details are synthetic.</p>'+m.html;
   try{
    const response=await fetcher("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"cope-production-sender-check-20261221-"+kind},body:JSON.stringify(m),signal:AbortSignal.timeout(8000)});
    const data=await response.json();results.push({kind,accepted:response.ok&&/^[a-f0-9-]{36}$/i.test(data.id||""),http_status:response.status});
    // No blind retry. Halt on uncertain provider response, to protect the test recipient and quota.
    if(!results.at(-1).accepted)break;
   }catch{results.push({kind,accepted:false,uncertain:true});break;}
   if(kind!==kinds.at(-1))await delay(650);
  }
  return out({test_only:true,templates:results,no_order_or_payment:true,no_database_write:true,provider_acceptance_only:true});
 }catch{return out({error:"Diagnostic unavailable; no blind retry"},502)}
}
if(typeof Deno!=="undefined")Deno.serve(req=>handle(req,k=>Deno.env.get(k)));
