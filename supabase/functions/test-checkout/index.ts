import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Not allowed"},403);
 try{
 const auth=req.headers.get("authorization")||"";
 const base=Deno.env.get("SUPABASE_URL")!;
 const key=Deno.env.get("SUPABASE_ANON_KEY")!;
 const user=await fetch(base+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});
 if(!user.ok||(await user.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner login required"},403);
 const stripe=(Deno.env.get("STRIPE_TEST_SECRET_KEY")||"").trim();
 if(!stripe)return out({error:"V3: STRIPE_TEST_SECRET_KEY is absent or empty in Supabase"},503);
 if(stripe.startsWith("pk_"))return out({error:"V3: Publishable key saved instead of secret key"},503);
 if(/^(sk|rk)_live_/.test(stripe))return out({error:"V3: Live key saved; blocked for safety"},503);
 if(!/^(sk|rk)_test_/.test(stripe))return out({error:"V3: Saved value does not have a Stripe test secret prefix"},503);
 const form=new URLSearchParams({"mode":"payment","success_url":origin+"/admin.html?stripe_test=completed","cancel_url":origin+"/admin.html?stripe_test=cancelled","line_items[0][price_data][currency]":"usd","line_items[0][price_data][unit_amount]":"5000","line_items[0][price_data][product_data][name]":"TEST ONLY - 500 joint protectors","line_items[0][quantity]":"1","allowed_payment_method_types[0]":"card","shipping_address_collection[allowed_countries][0]":"US","metadata[test_only]":"true"});
 const res=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded"},body:form.toString()});
 const data=await res.json();
 if(!res.ok){const e=data.error||{};const safe=(v:unknown)=>typeof v==="string"&&/^[a-zA-Z0-9_ .\[\]-]{1,120}$/.test(v)?v:"";const detail=[safe(e.type),safe(e.code),safe(e.param)].filter(Boolean).join(" / ");const msg=typeof e.message==="string"?e.message.replace(/(?:sk|rk|pk)_(?:test|live)_[^\s'"]+/g,"[redacted]").slice(0,350):"";console.error("Stripe test session failed",res.status,detail,msg);return out({error:"Stripe HTTP "+res.status+(detail?" ("+detail+")":"")+(msg?": "+msg:". No detailed Stripe error returned.")},502);}
 if(data.livemode!==false||typeof data.url!=="string"||!data.url.startsWith("https://checkout.stripe.com/"))return out({error:"Unexpected Stripe response"},502);
 return out({url:data.url});
 }catch{ return out({error:"Test checkout unavailable"},500);}
});
