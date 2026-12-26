// Invited test-customer route, staging only. Does not enable public checkout or signup.
import {createMixedQuote,QuoteError} from "./mixed-quote.js";
import {createMixedCheckout,MixedPaymentError} from "./mixed-payment.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co",ORIGIN="https://staging-preview.copes-supply-company.pages.dev",POLICY="2026-12-21.prelaunch-v1";
const headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const out=(d,status=200)=>new Response(JSON.stringify(d),{status,headers});
// The owner-authorized invited test identity is separate from the fixed mail recipient.
// Both verified identities still require the existing staging allowlist.
const TEST_ACTOR="45af2d8f-d5e1-466f-a027-87d266630b38";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validAttempt=id=>typeof id==="string"&&uuid.test(id);
Deno.serve(async req=>{
 if(Deno.env.get("SUPABASE_URL")!==STAGE||req.headers.get("origin")!==ORIGIN)return out({error:"Not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({error:"Not allowed"},403);
 try{
  const token=req.headers.get("authorization")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"";
  const recipient=(Deno.env.get("STAGING_TEST_MAIL_RECIPIENT")||"").trim().toLowerCase();
  if(!token.startsWith("Bearer ")||!service||!anon||!recipient)return out({error:"Invited test account required"},403);
  const u=await fetch(STAGE+"/auth/v1/user",{headers:{apikey:anon,Authorization:token},signal:AbortSignal.timeout(8000)});
  if(!u.ok)return out({error:"Invited test account required"},403);
  const user=await u.json();
  if(!uuid.test(user.id||"")||user.is_anonymous||!user.email_confirmed_at||(String(user.email||"").toLowerCase()!==recipient&&user.id!==TEST_ACTOR))return out({error:"Invited test account required"},403);
  const a=await fetch(STAGE+"/rest/v1/staging_customer_access?user_id=eq."+user.id+"&select=user_id",{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});
  if(!a.ok||(await a.json())?.[0]?.user_id!==user.id)return out({error:"Invited test account required"},403);
  const raw=await req.text();if(raw.length>20000)return out({error:"Request too large"},413);
  const input=JSON.parse(raw);
  if(input.action==="configuration")console.info("staging checkout gate status",JSON.stringify({rollout_present:Deno.env.get("STAGING_CHECKOUT_ROLLOUT_ENABLED")!==undefined,rollout_enabled:Deno.env.get("STAGING_CHECKOUT_ROLLOUT_ENABLED")==="true",mixed_present:Deno.env.get("STAGING_MIXED_CHECKOUT_ENABLED")!==undefined,mixed_enabled:Deno.env.get("STAGING_MIXED_CHECKOUT_ENABLED")==="true"}));
  if(Deno.env.get("STAGING_CHECKOUT_ROLLOUT_ENABLED")!=="true")return out({error:"Staging checkout paused for maintenance"},503);
  if(input.action==="mixed-checkout"){
   try{return out(await createMixedCheckout(input,user.id,k=>Deno.env.get(k)));}
   catch(error){if(error instanceof MixedPaymentError)return out({error:error.message},error.status);return out({error:"Test checkout requires reconciliation. Do not start a new attempt."},503);}
  }
  if(input.action==="mixed-quote"){
   try{return out(await createMixedQuote(input,user.id,k=>Deno.env.get(k)));}
   catch(error){if(error instanceof QuoteError)return out({error:error.message},error.status);return out({error:"Mixed staging quote unavailable"},503);}
  }
  if(input.action==="configuration")return out({test_only:true,public_checkout_enabled:false,public_registration_enabled:false,mixed_checkout_enabled:Deno.env.get("STAGING_MIXED_CHECKOUT_ENABLED")==="true",fixture:"jp-100",quantity:1});
  if(input.action!=="checkout"||!validAttempt(input.attempt_id)||input.confirm_test_only!==true||input.policy_acknowledged!==true||input.policy_version!==POLICY||!["en","es-MX"].includes(input.policy_language)||!["guest","account"].includes(input.mode)||!Array.isArray(input.items)||input.items.length!==1||input.items[0]?.sku!=="jp-100"||input.items[0]?.quantity!==1)return out({error:"Controlled checkout requires one 100-pack, current policy acceptance and test consent"},400);
  const r=await fetch(STAGE+"/functions/v1/staging-provider-probe",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({action:"checkout-create-linked",confirm_test_only:true,policy_acknowledged:true,policy_version:POLICY,policy_language:input.policy_language,mode:input.mode,tester_id:user.id,user_id:input.mode==="account"?user.id:null,order_id:input.attempt_id,automatic_mail_test:true}),signal:AbortSignal.timeout(55000)});
  const d=await r.json();
  if(!r.ok||d.test_only!==true||!validAttempt(d.order_id))return out({error:"Test checkout requires reconciliation. Do not start a new attempt."},409);
  if(d.state==="terminal")return out({test_only:true,attempt_id:d.order_id,state:"terminal"});
  if(d.state==="retryable")return out({test_only:true,attempt_id:d.order_id,state:"retryable"});
  if(d.state!=="ready"||d.mode!==input.mode||typeof d.checkout_url!=="string"||new URL(d.checkout_url).origin!=="https://checkout.stripe.com"||!/^cs_test_[A-Za-z0-9_]+$/.test(d.session_id||""))return out({error:"Test checkout requires reconciliation. Do not start a new attempt."},409);
  return out({test_only:true,attempt_id:d.order_id,state:"ready",url:d.checkout_url,total_cents:d.total_cents,mode:d.mode});
 }catch{return out({error:"Test checkout unavailable. Do not retry an ambiguous hold."},503);}
});
