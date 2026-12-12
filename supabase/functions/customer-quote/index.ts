async function notifyOwner(subject:string,message:string,ref:string,email=true){
 const text=message+"\nOpen your private dashboard: https://shopcopessupply.com/admin.html";
 const jobs:Promise<unknown>[]=[];
 const token=(Deno.env.get("PUSHOVER_API_TOKEN")||"").trim(),user=(Deno.env.get("PUSHOVER_USER_KEY")||"").trim();
 if(token&&user)jobs.push(fetch("https://api.pushover.net/1/messages.json",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token,user,title:subject,message,priority:"0",url:"https://shopcopessupply.com/admin.html",url_title:"Owner dashboard"}).toString(),signal:AbortSignal.timeout(8000)}).then(r=>{console.log("Owner push status",r.status);}));
 const resend=Deno.env.get("RESEND_API_KEY");
 if(email&&resend)jobs.push(fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":ref},body:JSON.stringify({from:"Cope's Supply Notifications <quotes@notify.shopcopessupply.com>",to:["everdaydealhub@gmail.com"],subject,text}),signal:AbortSignal.timeout(8000)}).then(r=>{console.log("Owner email status",r.status);}));
 await Promise.allSettled(jobs);
}
const headers={"Access-Control-Allow-Origin":"https://shopcopessupply.com","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
Deno.serve(async(req)=>{
if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
try{
const raw=await req.text();if(raw.length>6000)return reply(413,{error:"Too large"});
const d=JSON.parse(raw);if(typeof d.token!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.token))return reply(404,{error:"Quote not found"});
const url=Deno.env.get("SUPABASE_URL")+"/rest/v1/";const key=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}").default||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!key)return reply(503,{error:"Unavailable"});
const h:Record<string,string>={apikey:key,"Content-Type":"application/json"};if(!key.startsWith("sb_secret_"))h.Authorization="Bearer "+key;
const r=await fetch(url+"quote_requests?access_token=eq."+d.token+"&select=id,quantity,approved_quantity,unit_cents,shipping_cents,discount_cents,offer_state,offer_expires,status",{headers:h});
if(!r.ok)return reply(503,{error:"Unavailable"});const q=(await r.json())[0];if(!q)return reply(404,{error:"Quote not found"});
if(d.action==="reply"){
const body=typeof d.body==="string"?d.body.trim():"";if(!body||body.length>2000||q.status==="closed")return reply(400,{error:"Reply unavailable"});
const recent=await fetch(url+"quote_messages?quote_id=eq."+q.id+"&sender=eq.customer&created_at=gt."+encodeURIComponent(new Date(Date.now()-3600000).toISOString())+"&select=id&limit=10",{headers:h});
if(!recent.ok||(await recent.json()).length>=10)return reply(429,{error:"Please try again later"});
const messageId=crypto.randomUUID();
const m=await fetch(url+"quote_messages",{method:"POST",headers:{...h,Prefer:"return=minimal"},body:JSON.stringify({id:messageId,quote_id:q.id,sender:"customer",body})});if(!m.ok)return reply(503,{error:"Reply not saved"});
await notifyOwner("New customer quote message","A customer replied to a bulk quote. Open your dashboard to read it.","quote-message-"+messageId);
}else if(d.action==="accept"||d.action==="decline"){
if(q.status==="closed"||q.offer_state!=="quoted"||!q.offer_expires||Date.parse(q.offer_expires)<Date.now())return reply(409,{error:"Offer no longer available"});
const state=d.action==="accept"?"accepted":"declined";
const u=await fetch(url+"quote_requests?id=eq."+q.id+"&offer_state=eq.quoted&offer_expires=eq."+encodeURIComponent(q.offer_expires)+"&select=id",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({offer_state:state})});if(!u.ok||!(await u.json()).length)return reply(409,{error:"Offer changed; reload"});q.offer_state=state;
await notifyOwner("Customer "+state+" quote","A customer "+state+" a bulk quote. Review your owner dashboard.","quote-"+state+"-"+q.id+"-"+q.offer_expires);
}else if(d.action!=="view")return reply(400,{error:"Invalid action"});
const m=await fetch(url+"quote_messages?quote_id=eq."+q.id+"&select=sender,body,created_at&order=created_at.asc&limit=200",{headers:h});if(!m.ok)return reply(503,{error:"Messages unavailable"});
delete q.id;return reply(200,{quote:q,messages:await m.json()});
}catch{return reply(503,{error:"Unable to complete request"});}
});
