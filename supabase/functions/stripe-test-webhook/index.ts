function validAmounts(session:any,order:any){const tax=session.total_details?.amount_tax??0;return Number.isSafeInteger(tax)&&tax>=0&&session.amount_subtotal===order.subtotal_cents&&(session.total_details?.amount_shipping??0)===order.shipping_cents&&(session.total_details?.amount_discount??0)===0&&session.amount_total===order.subtotal_cents+order.shipping_cents+tax&&(order.automatic_tax_enabled?session.automatic_tax?.enabled===true&&session.automatic_tax?.status==="complete":tax===0);}
async function confirmSandbox(base:string,h:Record<string,string>,id:string){
try{
const url=base+"/rest/v1/sandbox_orders?id=eq."+id;
const r=await fetch(url+"&select=items,subtotal_cents,shipping_cents,shipping_service,tax_cents,inventory_state,fulfillment_state",{headers:h});if(!r.ok)return;
const o=(await r.json())[0];if(!o)return;
const key=Deno.env.get("RESEND_API_KEY");if(!key)return;
const lines=o.items.map((x:any)=>String(x.quantity)+" x "+String(x.name)).join("\n");
const sent=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"sandbox-confirmation-"+id},body:JSON.stringify({from:"Cope's Supply <quotes@notify.shopcopessupply.com>",to:["everdaydealhub@gmail.com"],subject:"TEST ONLY - Order confirmation",text:"This is a sandbox order confirmation preview. No real payment or shipment.\nOrder: "+id+"\n"+lines+"\nShipping: $"+(o.shipping_cents/100).toFixed(2)+" "+(o.shipping_service||"")+"\nSales tax: $"+((o.tax_cents||0)/100).toFixed(2)+"\nTotal: $"+((o.subtotal_cents+o.shipping_cents+(o.tax_cents||0))/100).toFixed(2)+"\nStatus: "+o.fulfillment_state+"\nThank you for shopping with Cope's Supply Company."}),signal:AbortSignal.timeout(8000)});
await fetch(url,{method:"PATCH",headers:h,body:JSON.stringify({confirmation_status:sent.ok?"sent":"failed"})});
}catch{console.error("Sandbox confirmation failed");}
}
async function notifyOwner(subject:string,message:string,ref:string,email=true){
 const text=message+"\nOpen your private dashboard: https://shopcopessupply.com/admin.html";
 const jobs:Promise<unknown>[]=[];
 const token=(Deno.env.get("PUSHOVER_API_TOKEN")||"").trim(),user=(Deno.env.get("PUSHOVER_USER_KEY")||"").trim();
 if(token&&user)jobs.push(fetch("https://api.pushover.net/1/messages.json",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token,user,title:subject,message,priority:"0",url:"https://shopcopessupply.com/admin.html",url_title:"Owner dashboard"}).toString(),signal:AbortSignal.timeout(8000)}).then(r=>{console.log("Owner push status",r.status);}));
 const resend=Deno.env.get("RESEND_API_KEY");
 if(email&&resend)jobs.push(fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":ref},body:JSON.stringify({from:"Cope's Supply Notifications <quotes@notify.shopcopessupply.com>",to:["everdaydealhub@gmail.com"],subject,text}),signal:AbortSignal.timeout(8000)}).then(r=>{console.log("Owner email status",r.status);}));
 await Promise.allSettled(jobs);
}
const out=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status,headers:{"Content-Type":"application/json"}});
Deno.serve(async req=>{
if(req.method!=="POST")return out({error:"Method not allowed"},405);
try{
const secret=(Deno.env.get("STRIPE_TEST_WEBHOOK_SECRET")||"").trim();
if(!secret.startsWith("whsec_"))return out({error:"Webhook signing secret not configured"},503);
const sig=req.headers.get("stripe-signature")||"";
const parts=sig.split(",").map(x=>x.trim().split("="));const t=parts.find(x=>x[0]==="t")?.[1]||"";
if(!/^\d+$/.test(t)||Math.abs(Date.now()/1000-Number(t))>300)return out({error:"Invalid signature timestamp"},400);
const raw=await req.text();if(raw.length>1000000)return out({error:"Too large"},413);
const enc=new TextEncoder();const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
let valid=false;
for(const [name,value] of parts){if(name!=="v1"||!(/^[a-f0-9]{64}$/i.test(value||"")))continue;const bytes=Uint8Array.from(value.match(/../g)!,x=>parseInt(x,16));if(await crypto.subtle.verify("HMAC",k,bytes,enc.encode(t+"."+raw)))valid=true;}
if(!valid)return out({error:"Invalid signature"},400);
const event=JSON.parse(raw);
if(event.livemode!==false||!["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.expired","checkout.session.async_payment_failed"].includes(event.type))return out({received:true,ignored:true});
const session=event.data?.object;const id=session?.metadata?.sandbox_order_id;
if(session?.livemode!==false||session?.metadata?.test_only!=="true"||typeof id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||typeof session.id!=="string"||!session.id.startsWith("cs_test_"))return out({received:true,ignored:true});
const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,base=Deno.env.get("SUPABASE_URL")!;
const stripe=(Deno.env.get("STRIPE_TEST_SECRET_KEY")||"").trim();
if(!/^(sk|rk)_test_/.test(stripe))return out({error:"Test-mode Stripe verification is unavailable"},503);
const h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
const url=base+"/rest/v1/sandbox_orders?id=eq."+id;
const r=await fetch(url+"&select=id,stripe_session_id,subtotal_cents,shipping_cents,shipping_quote,tax_cents,automatic_tax_enabled,protector_count,status",{headers:h});if(!r.ok)return out({error:"Order lookup failed"},503);
const o=(await r.json())[0];if(!o||o.stripe_session_id!==session.id)return out({error:"Order mismatch"},409);
const verified=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(session.id),{headers:{Authorization:"Bearer "+stripe},signal:AbortSignal.timeout(10000)});
if(!verified.ok)return out({error:"Stripe test session verification unavailable"},503);
const canonical=await verified.json();
if(canonical.id!==session.id||canonical.livemode!==false||canonical.metadata?.sandbox_order_id!==id||canonical.metadata?.test_only!=="true"||canonical.currency!=="usd")return out({error:"Verified test session mismatch"},409);
const expired=event.type==="checkout.session.expired"&&canonical.status==="expired"&&canonical.payment_status!=="paid";
const failed=event.type==="checkout.session.async_payment_failed"&&canonical.status==="complete"&&canonical.payment_status!=="paid";
if(expired||failed){
 const released=await fetch(base+"/rest/v1/rpc/release_sandbox_inventory",{method:"POST",headers:h,body:JSON.stringify({p_order:id,p_session:canonical.id,p_reason:expired?"session_expired":"payment_failed"})});
 if(!released.ok)return out({error:"Sandbox inventory release requires review"},503);
 return out({received:true,inventory_released:await released.json()});
}
if(canonical.status!=="complete"||canonical.payment_status!=="paid")return out({received:true,pending:true});
if(!validAmounts(canonical,o))return out({error:"Payment totals or tax mismatch"},409);
const finished=await fetch(base+"/rest/v1/rpc/finish_sandbox_order",{method:"POST",headers:h,body:JSON.stringify({p_order:id,p_session:canonical.id,p_paid_at:new Date().toISOString(),p_tax:canonical.total_details?.amount_tax??0,p_email:canonical.customer_details?.email||null,p_shipping:canonical.collected_information?.shipping_details||canonical.shipping_details||null})});
if(!finished.ok)return out({error:"Sandbox payment finalization requires review"},503);
const finalized=await finished.json();
const updated=finalized===true?[{id}]:[];
if(updated.length){await confirmSandbox(base,h,id);await notifyOwner("TEST ONLY - Paid order","Sandbox payment: $"+(canonical.amount_total/100).toFixed(2)+". "+o.protector_count+" protectors. No real stock deducted.","sandbox-paid-"+id);}
return out({received:true,duplicate:finalized===false});
}catch{console.error("Sandbox webhook processing failed");return out({error:"Webhook processing failed"},500);}
});
