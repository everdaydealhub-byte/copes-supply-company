// Invited test-customer route, staging only. Does not enable public checkout or signup.
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co",ORIGIN="https://staging-preview.copes-supply-company.pages.dev",POLICY="2026-12-21.prelaunch-v1";
const headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const out=(d,status=200)=>new Response(JSON.stringify(d),{status,headers});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function controlledId(userId,mode){
 const b=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("cope-ui-controlled-v1:"+userId+":"+mode)));
 b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=Array.from(b.slice(0,16),v=>v.toString(16).padStart(2,"0")).join("");
 return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}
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
  if(!uuid.test(user.id||"")||user.is_anonymous||!user.email_confirmed_at||String(user.email||"").toLowerCase()!==recipient)return out({error:"Invited test account required"},403);
  const a=await fetch(STAGE+"/rest/v1/staging_customer_access?user_id=eq."+user.id+"&select=user_id",{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});
  if(!a.ok||(await a.json())?.[0]?.user_id!==user.id)return out({error:"Invited test account required"},403);
  const raw=await req.text();if(raw.length>3000)return out({error:"Request too large"},413);
  const input=JSON.parse(raw);
  if(input.action==="configuration")return out({test_only:true,public_checkout_enabled:false,public_registration_enabled:false,fixture:"jp-100",quantity:1});
  if(input.action!=="checkout"||input.confirm_test_only!==true||input.policy_acknowledged!==true||input.policy_version!==POLICY||!["en","es-MX"].includes(input.policy_language)||!["guest","account"].includes(input.mode)||!Array.isArray(input.items)||input.items.length!==1||input.items[0]?.sku!=="jp-100"||input.items[0]?.quantity!==1)return out({error:"Controlled checkout requires one 100-pack, current policy acceptance and test consent"},400);
  const orderId=await controlledId(user.id,input.mode);
  const r=await fetch(STAGE+"/functions/v1/staging-provider-probe",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({action:"checkout-create-linked",confirm_test_only:true,policy_acknowledged:true,policy_version:POLICY,policy_language:input.policy_language,mode:input.mode,user_id:input.mode==="account"?user.id:null,order_id:orderId,automatic_mail_test:true}),signal:AbortSignal.timeout(55000)});
  const d=await r.json();if(!r.ok||d.test_only!==true||d.order_id!==orderId||typeof d.checkout_url!=="string"||new URL(d.checkout_url).origin!=="https://checkout.stripe.com"||!String(d.session_id||"").startsWith("cs_test_"))return out({error:"Test checkout unavailable or already created. Do not retry an ambiguous hold."},409);
  return out({test_only:true,url:d.checkout_url,total_cents:d.total_cents,mode:d.mode});
 }catch{return out({error:"Test checkout unavailable. Do not retry an ambiguous hold."},503);}
});