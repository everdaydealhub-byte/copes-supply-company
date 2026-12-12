async function notifyOwner(subject:string,message:string,ref:string,email=true){
 const text=message+"\nOpen your private dashboard: https://shopcopessupply.com/admin.html";
 const jobs:Promise<unknown>[]=[];
 const token=(Deno.env.get("PUSHOVER_API_TOKEN")||"").trim(),user=(Deno.env.get("PUSHOVER_USER_KEY")||"").trim();
 if(token&&user)jobs.push(fetch("https://api.pushover.net/1/messages.json",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token,user,title:subject,message,priority:"0",url:"https://shopcopessupply.com/admin.html",url_title:"Owner dashboard"}).toString(),signal:AbortSignal.timeout(8000)}).then(r=>{console.log("Owner push status",r.status);}));
 const resend=Deno.env.get("RESEND_API_KEY");
 if(email&&resend)jobs.push(fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":ref},body:JSON.stringify({from:"Cope's Supply Notifications <quotes@notify.shopcopessupply.com>",to:["everdaydealhub@gmail.com"],subject,text}),signal:AbortSignal.timeout(8000)}).then(r=>{console.log("Owner email status",r.status);}));
 await Promise.allSettled(jobs);
}
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type, apikey, authorization, x-client-info, prefer, x-supabase-api-version","Content-Type":"application/json","Vary":"Origin"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed"});

 try {
 const raw=await req.text();if(raw.length>12000)return reply(413,{error:"Request too large"});
 const d=JSON.parse(raw);
 if(!d||typeof d!=="object")return reply(400,{error:"Invalid request"});
 const str=(k:string,max:number)=>typeof d[k]==="string"?d[k].trim().slice(0,max+1):"";
 const q={customer_name:str("customer_name",100),company:str("company",150),email:str("email",254),phone:str("phone",40),quantity:d.quantity,zip:str("zip",10),comments:str("comments",2000)};
 if(!q.customer_name||q.customer_name.length>100||q.company.length>150||q.email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(q.email)||q.phone.length>40||!Number.isInteger(q.quantity)||q.quantity<500||q.quantity>1000000||!/^\d{5}(-\d{4})?$/.test(q.zip)||q.comments.length>2000)return reply(400,{error:"Check the form fields."});
 const url=Deno.env.get("SUPABASE_URL");const legacy=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");const key=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}").default||legacy;
 if(!url||!key)return reply(503,{error:"Service unavailable"});
 const dbHeaders:Record<string,string>={apikey:key,"Content-Type":"application/json"};if(!key.startsWith("sb_secret_"))dbHeaders.Authorization="Bearer "+key;
 const dburl=url+"/rest/v1/quote_requests";
 const id=crypto.randomUUID();
 const ins=await fetch(dburl,{method:"POST",headers:{...dbHeaders,Prefer:"return=minimal"},body:JSON.stringify({...q,id})});
 if(!ins.ok){
  const detail=await ins.json().catch(()=>null);
  if(detail?.code==="P0001" && detail.message==="Quote submission limit reached. Please try later.")
   return reply(429,{error:"Too many quote requests. Please try again later."});
  console.error("Quote insert status",ins.status);
  return reply(503,{error:"Unable to save quote. Please try again later."});
 }
 let sent=false;
 try{
 const token=Deno.env.get("RESEND_API_KEY");
 if(token){
 const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":"quote-"+id},body:JSON.stringify({from:"Cope's Supply Notifications <quotes@notify.shopcopessupply.com>",to:["everdaydealhub@gmail.com"],subject:"New bulk quote request — Cope's Supply Company",text:"A new bulk quote request is available in your private owner dashboard.\nhttps://shopcopessupply.com/admin.html\nReference: "+id}),signal:AbortSignal.timeout(10000)});
 sent=r.ok;console.log("Quote notification status",r.status);
 }
 }catch{console.error("Quote email request failed");}
 try{const u=await fetch(dburl+"?id=eq."+id,{method:"PATCH",headers:{...dbHeaders,Prefer:"return=minimal"},body:JSON.stringify({notification_status:sent?"sent":"failed"})});if(!u.ok)console.error("Notification status update failed",u.status);}catch{console.error("Notification status update failed");}
 await notifyOwner("New bulk quote request",q.quantity+" protectors requested. Review your owner dashboard.","quote-push-"+id,false);
 return reply(200,{ok:true});
 }catch{return reply(400,{error:"Invalid request"});}
});
