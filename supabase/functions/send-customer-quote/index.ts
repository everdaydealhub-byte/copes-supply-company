import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
const headers={"Access-Control-Allow-Origin":"https://shopcopessupply.com","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey, authorization, x-client-info, prefer, x-supabase-api-version","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
 try{
 const url=Deno.env.get("SUPABASE_URL"),auth=req.headers.get("authorization"),pub=JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")||"{}").default||Deno.env.get("SUPABASE_ANON_KEY");
 if(!auth?.startsWith("Bearer ")||!pub)return reply(401,{error:"Sign in again"});
 const user=await fetch(url+"/auth/v1/user",{headers:{apikey:pub,Authorization:auth}});
 if(!user.ok||(await user.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return reply(403,{error:"Owner access only"});
 const d=await req.json();if(typeof d.id!=="string"||!/^[0-9a-f-]{36}$/i.test(d.id))return reply(400,{error:"Invalid quote"});
 const key=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}").default||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const token=Deno.env.get("RESEND_API_KEY");if(!key||!token)return reply(503,{error:"Email service unavailable"});
 const h:Record<string,string>={apikey:key,"Content-Type":"application/json"};if(!key.startsWith("sb_secret_"))h.Authorization="Bearer "+key;
 const endpoint=url+"/rest/v1/quote_requests?id=eq."+d.id;
 const r=await fetch(endpoint+"&select=id,email,access_token,offer_state,offer_expires,status,customer_email_attempt_at",{headers:h});if(!r.ok)return reply(503,{error:"Quote lookup failed"});
 const q=(await r.json())[0];if(!q||q.status==="closed"||q.offer_state!=="quoted"||!q.offer_expires||Date.parse(q.offer_expires)<=Date.now())return reply(409,{error:"Approve a valid quote first."});
 const cutoff=encodeURIComponent(new Date(Date.now()-120000).toISOString()),now=new Date().toISOString();
 const claim=await fetch(endpoint+"&offer_state=eq.quoted&offer_expires=eq."+encodeURIComponent(q.offer_expires)+"&or=(customer_email_attempt_at.is.null,customer_email_attempt_at.lt."+cutoff+")&select=id",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({customer_email_attempt_at:now,customer_email_status:"sending"})});
 if(!claim.ok||!(await claim.json()).length)return reply(429,{error:"Please allow two minutes between email attempts."});
 let sent=false;
 try{
 const result=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":"quote-"+d.id+"-"+now},body:JSON.stringify({from:"Cope's Supply Company <quotes@notify.shopcopessupply.com>",to:[q.email],reply_to:"everdaydealhub@gmail.com",subject:"Your Cope's Supply Company quote is ready",text:"Your bulk quote is ready to review. View your pricing, accept or decline, and reply directly on our website using this private link:\nhttps://shopcopessupply.com/quote.html#"+q.access_token+"\nKeep this link private. No payment is collected on the quote page."}),signal:AbortSignal.timeout(10000)});
 sent=result.ok;console.log("Customer quote email status",result.status);
 }catch{console.error("Customer quote email failed");}
 const update=await fetch(endpoint,{method:"PATCH",headers:{...h,Prefer:"return=minimal"},body:JSON.stringify({customer_email_status:sent?"sent":"failed"})});
 if(!update.ok)console.error("Email status update failed",update.status);
 return sent?reply(200,{ok:true}):reply(502,{error:"Email not accepted. Check Resend sending domain and API key permissions."});
 }catch{return reply(503,{error:"Unable to send quote"});}
});
