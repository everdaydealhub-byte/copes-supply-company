import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers});
Deno.serve(async req=>{if(req.method==="OPTIONS")return new Response(null,{status:204,headers});if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Not allowed"},403);try{
const base=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,svc=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const u=await fetch(base+"/auth/v1/user",{headers:{apikey:anon,Authorization:req.headers.get("authorization")||""}});if(!u.ok||(await u.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner login required"},403);
const key=(Deno.env.get("STRIPE_LIVE_SECRET_KEY")||"").trim(),wh=(Deno.env.get("STRIPE_LIVE_WEBHOOK_SECRET")||"").trim();
const gate=await fetch(base+"/rest/v1/live_checkout_gate?id=eq.true&select=enabled",{headers:{apikey:svc,Authorization:"Bearer "+svc}});if(!gate.ok)return out({error:"Checkout lock status unavailable"},503);const rows=await gate.json();if(rows.length!==1)return out({error:"Checkout lock missing"},503);
let stripe_status="Live key missing or wrong mode",stripe_http=null,mode_verified=false;
if(/^(rk|sk)_live_/.test(key)){const r=await fetch("https://api.stripe.com/v1/checkout/sessions?limit=1",{headers:{Authorization:"Bearer "+key},signal:AbortSignal.timeout(10000)});stripe_http=r.status;if(r.ok){const d=await r.json();mode_verified=Array.isArray(d.data)&&d.data.every((x:any)=>x.livemode===true);stripe_status=mode_verified?"Live key accepted; Checkout Sessions read succeeded":"Unexpected Stripe response";}else stripe_status="Stripe rejected read request; check key or permissions";}
return out({stripe_status,stripe_http,mode_verified,webhook_secret_saved:wh.startsWith("whsec_"),checkout_enabled:rows[0].enabled,webhook_delivery_verified:false});
}catch{return out({error:"Connection check unavailable"},503);}});
