import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status,headers});
Deno.serve(async req=>{
if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Not allowed"},403);
try{
const a=await fetch(Deno.env.get("SUPABASE_URL")+"/auth/v1/user",{headers:{apikey:Deno.env.get("SUPABASE_ANON_KEY")||"",Authorization:req.headers.get("authorization")||""}});
if(!a.ok||(await a.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner login required"},403);
const token=(Deno.env.get("PUSHOVER_API_TOKEN")||"").trim(),user=(Deno.env.get("PUSHOVER_USER_KEY")||"").trim();
if(!/^[a-zA-Z0-9]{30}$/.test(token))return out({error:"Application token missing or malformed"},503);
if(!/^[a-zA-Z0-9]{30}$/.test(user))return out({error:"User key missing or malformed"},503);
const r=await fetch("https://api.pushover.net/1/messages.json",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token,user,title:"Cope's Supply Company",message:"TEST: Your store phone notifications are connected. No order or payment was created.",priority:"0",url:origin+"/admin.html",url_title:"Owner dashboard"}).toString()});
const d=await r.json();
if(!r.ok||d.status!==1){console.error("Pushover test rejected",r.status);return out({error:"Pushover rejected the notification (HTTP "+r.status+")."},502);}
return out({success:true});
}catch{return out({error:"Phone notification service unavailable"},500);}
});
