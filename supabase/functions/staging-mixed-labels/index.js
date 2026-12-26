// Operator-only sandbox label verification. Never deploy to live project.
// A claimed parcel cannot be purchased again, including after a timeout.
import {mixedServices,verifyMixedSession} from "../staging-controlled-checkout/mixed-payment.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const UUID=/^[a-f0-9-]{36}$/i, RATE=/^[a-f0-9]{32}$/i;
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const same=(a,b)=>{if(!b||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
const safeLabel=label=>{try{return new URL(label).protocol==="https:"&&!new URL(label).username&&!new URL(label).password;}catch{return false;}};
Deno.serve(async req=>{
 const env=k=>Deno.env.get(k);
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";
 let secret="";try{secret=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}").default||"";}catch{}
 if(env("SUPABASE_URL")!==STAGE||req.method!=="POST"||!service||!(same(req.headers.get("authorization")||"","Bearer "+service)||(secret.startsWith("sb_secret_")&&same(req.headers.get("apikey")||"",secret))))return response({error:"Operator only"},403);
 try{
  const raw=await req.text();if(raw.length>512)return response({error:"Invalid request"},400);
  const input=JSON.parse(raw);
  if(input.confirm_test_only!==true||!UUID.test(input.order_id||"")||Object.keys(input).some(k=>!["order_id","confirm_test_only"].includes(k)))return response({error:"Explicit sandbox confirmation and paid order required"},400);
  const shippo=(env("SHIPPO_TEST_API_KEY")||"").trim();if(!/^shippo_test_[A-Za-z0-9_-]+$/.test(shippo))return response({error:"Shippo sandbox not configured"},503);
  const {rpc,stripe}=mixedServices(env);
  const c=await rpc("staging_mixed_payment_context",{p_id:input.order_id});
  if(!c||c.order_status!=="paid"||c.hold_state!=="deducted"||c.state!=="terminal"||!/^cs_test_[A-Za-z0-9_]+$/.test(c.session_id||"")||c.bound_session!==c.session_id||c.hold_session!==c.session_id)return response({error:"Settled test order required"},409);
  const session=await stripe("checkout/sessions/"+encodeURIComponent(c.session_id));
  if(session.status!=="complete"||session.payment_status!=="paid"||!await verifyMixedSession(session,c,stripe))return response({error:"Payment verification failed"},409);
  const parts=c.rate?.parcel_rates;
  if(!Array.isArray(parts)||parts.length<1||parts.length>8||new Set(parts.map(p=>p.id)).size!==parts.length||parts.some(p=>!RATE.test(p.id)||!Number.isSafeInteger(p.cents)||p.cents<1)||parts.reduce((a,p)=>a+p.cents,0)!==c.shipping_cents||!["UPS","USPS"].includes(c.rate.carrier))return response({error:"Original paid parcel rates invalid"},409);
  const headers={Authorization:"ShippoToken "+shippo,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"};
  const labels=[];
  for(let i=0;i<parts.length;i++){
   const part=parts[i],metadata="COPE STAGING MIXED "+input.order_id+" PARCEL "+(i+1)+" DO NOT MAIL";
   const rateResp=await fetch("https://api.goshippo.com/rates/"+part.id+"/",{headers,signal:AbortSignal.timeout(10000)});
   if(!rateResp.ok)return response({test_only:true,labels,error:"Original rate unavailable; no replacement postage requested"},409);
   const rate=await rateResp.json();
   if(rate.test!==true||rate.object_id!==part.id||rate.currency!=="USD"||rate.provider!==c.rate.carrier||rate.servicelevel?.name!==c.rate.service||Math.round(Number(rate.amount)*100)!==part.cents)return response({error:"Original rate could not be verified",test_only:true,labels},409);
   const claim=await rpc("staging_mixed_label_claim",{p_order:input.order_id,p_index:i,p_rate:part.id});
   if(claim.state==="success"&&safeLabel(claim.label_url)){labels.push({parcel:i+1,tracking_number:claim.tracking_number,label_url:claim.label_url});continue;}
   if(claim.new_claim!==true)return response({test_only:true,labels,error:"Previous parcel request needs reconciliation; do not retry"},409);
   const r=await fetch("https://api.goshippo.com/transactions/",{method:"POST",headers,body:JSON.stringify({rate:part.id,label_file_type:"PDF_4x6",async:false,metadata}),signal:AbortSignal.timeout(25000)});
   const label=await r.json();
   if(!r.ok||label.test!==true||label.status!=="SUCCESS"||label.metadata!==metadata||!RATE.test(label.object_id||"")||typeof label.tracking_number!=="string"||!label.tracking_number||!safeLabel(label.label_url))return response({test_only:true,labels,error:"Test parcel label requires reconciliation; do not retry",provider_status:String(label.status||"unknown").slice(0,30)},502);
   if(await rpc("staging_mixed_label_finish",{p_order:input.order_id,p_index:i,p_rate:part.id,p_transaction:label.object_id,p_tracking:label.tracking_number,p_url:label.label_url})!==true)return response({test_only:true,labels,error:"Label generated; recording requires reconciliation"},409);
   labels.push({parcel:i+1,tracking_number:label.tracking_number,label_url:label.label_url});
  }
  return response({test_only:true,order_id:input.order_id,carrier:c.rate.carrier,service:c.rate.service,format:"PDF_4x6",labels,notice:"SAMPLE — DO NOT MAIL; no real postage"});
 }catch{return response({error:"Sandbox label request failed or requires reconciliation; do not retry blindly"},503);}
});
