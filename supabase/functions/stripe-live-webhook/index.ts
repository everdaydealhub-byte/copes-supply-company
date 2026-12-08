async function dispatchNotifications(base:string,h:Record<string,string>,id:string){
const url=base+"/rest/v1/live_orders?id=eq."+id;
const r=await fetch(url+"&select=*",{headers:h});if(!r.ok)throw Error("Order notification lookup failed");const o=(await r.json())[0];if(!o||o.status!=="paid")return;
const q=base+"/rest/v1/live_notification_queue?order_id=eq."+id;
for(const kind of ["customer_confirmation","owner_push"]){
const dest=q+"&kind=eq."+kind;
const token=kind==="customer_confirmation"?Deno.env.get("RESEND_API_KEY"):Deno.env.get("PUSHOVER_API_TOKEN");
const user=Deno.env.get("PUSHOVER_USER_KEY");
if(!token||(kind==="owner_push"&&!user)||(kind==="customer_confirmation"&&(!o.customer_email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.customer_email))))continue;
const claim=await fetch(dest+"&state=eq.pending",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({state:"sending",attempted_at:new Date().toISOString()})});
if(!claim.ok)throw Error("Notification claim failed");if(!(await claim.json()).length)continue;
let ok=false;
try{
const total=((o.subtotal_cents+o.shipping_cents+o.tax_cents)/100).toFixed(2);
if(kind==="customer_confirmation"){const lines=o.items.map((i:any)=>i.quantity+" x "+i.name).join("\n");const result=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":"live-order-"+id},body:JSON.stringify({from:"Cope's Supply <quotes@notify.shopcopessupply.com>",to:[o.customer_email],subject:"Cope's Supply — Order confirmation",text:"Thank you for your order!\nOrder reference: "+id+"\n"+lines+"\nProduct subtotal: $"+(o.subtotal_cents/100).toFixed(2)+"\nShipping: $"+(o.shipping_cents/100).toFixed(2)+"\nSales tax: $"+(o.tax_cents/100).toFixed(2)+"\nTotal paid: $"+total+"\n"+(o.fulfillment_state==="needs_review"?"Your shipping details require review. We will contact you if necessary.":"Your order is awaiting shipment. Tracking will follow when shipped.")}),signal:AbortSignal.timeout(8000)});ok=result.ok;}
else{const result=await fetch("https://api.pushover.net/1/messages.json",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token,user:user!,title:"Cope's Supply — Paid order",message:"New paid order: $"+total+". "+o.protector_count+" protectors. "+(o.fulfillment_state==="needs_review"?"Shipping requires review.":"Awaiting shipment."),url:"https://shopcopessupply.com/admin.html",url_title:"Owner dashboard"}),signal:AbortSignal.timeout(8000)});ok=result.ok&&(await result.json()).status===1;}
}catch{ok=false;}
const finish=await fetch(dest+"&state=eq.sending",{method:"PATCH",headers:h,body:JSON.stringify({state:ok?"sent":"review",sent_at:ok?new Date().toISOString():null})});if(!finish.ok)throw Error("Notification status save failed");
if(kind==="customer_confirmation")await fetch(url,{method:"PATCH",headers:h,body:JSON.stringify({confirmation_status:ok?"sent":"failed"})});
}
}
const out=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async req=>{
if(req.method!=="POST")return out({error:"Method not allowed"},405);
try{
const secret=(Deno.env.get("STRIPE_LIVE_WEBHOOK_SECRET")||"").trim();
if(!secret.startsWith("whsec_"))return out({error:"Live signing secret not configured"},503);
const sig=req.headers.get("stripe-signature")||"";
const parts=sig.split(",").map(x=>x.trim().split("="));const t=parts.find(x=>x[0]==="t")?.[1]||"";
if(!/^\d+$/.test(t)||Math.abs(Date.now()/1000-Number(t))>300)return out({error:"Invalid signature timestamp"},400);
const raw=await req.text();if(raw.length>1000000)return out({error:"Too large"},413);
const enc=new TextEncoder();const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
let valid=false;
for(const [name,value] of parts){if(name!=="v1"||!(/^[a-f0-9]{64}$/i.test(value||"")))continue;const bytes=Uint8Array.from(value.match(/../g)!,x=>parseInt(x,16));if(await crypto.subtle.verify("HMAC",k,bytes,enc.encode(t+"."+raw)))valid=true;}
if(!valid)return out({error:"Invalid signature"},400);

const event=JSON.parse(raw);
if(event.livemode!==true||!["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.expired"].includes(event.type))return out({received:true,ignored:true});
const session=event.data?.object,id=session?.metadata?.live_order_id;
if(session?.livemode!==true||typeof id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||session.metadata?.test_only==="true")return out({received:true,ignored:true});
const base=Deno.env.get("SUPABASE_URL")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
const stripe=(Deno.env.get("STRIPE_LIVE_SECRET_KEY")||"").trim();
if(!/^(sk|rk)_live_/.test(stripe))return out({error:"Live Stripe key not configured"},503);
if(typeof session.id!=="string"||!session.id.startsWith("cs_live_"))return out({error:"Invalid session"},400);
const r=await fetch(base+"/rest/v1/live_orders?id=eq."+id+"&select=*",{headers:h});if(!r.ok)return out({error:"Order lookup failed"},503);
const o=(await r.json())[0];if(!o||o.stripe_session_id!==session.id)return out({error:"Order mismatch"},409);
const sr=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(session.id),{headers:{Authorization:"Bearer "+stripe}});if(!sr.ok)return out({error:"Stripe verification unavailable"},503);
const v=await sr.json();if(v.id!==session.id||v.livemode!==true||v.metadata?.live_order_id!==id||v.currency!=="usd")return out({error:"Verified session mismatch"},409);
const rpc=async(name:string,args:unknown)=>fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers:h,body:JSON.stringify(args)});
if(event.type==="checkout.session.expired"){if(v.status!=="expired"||v.payment_status==="paid")return out({error:"Expiration not verified"},409);const email=v.customer_details?.email||v.customer_email;if(typeof email==="string"&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){const saved=await fetch(base+"/rest/v1/live_orders?id=eq."+id+"&status=eq.pending&stripe_session_id=eq."+v.id,{method:"PATCH",headers:h,body:JSON.stringify({customer_email:email})});if(!saved.ok)return out({error:"Expiration email reconciliation unavailable"},503);}const x=await rpc("expire_live_order",{p_id:id,p_session:v.id});return x.ok?out({received:true}):out({error:"Release failed"},503);}
if(v.payment_status!=="paid"||v.status!=="complete")return out({received:true,unpaid:true});
const tax=v.total_details?.amount_tax;
if(!Number.isSafeInteger(tax)||tax<0||v.amount_subtotal!==o.subtotal_cents||v.total_details?.amount_shipping!==o.shipping_cents||(v.total_details?.amount_discount??0)!==0||v.amount_total!==o.subtotal_cents+o.shipping_cents+tax||v.automatic_tax?.enabled!==true||v.automatic_tax?.status!=="complete"||typeof v.payment_intent!=="string")return out({error:"Payment totals or tax mismatch"},409);
const addr=v.collected_information?.shipping_details||v.shipping_details||null;
const norm=(x:unknown)=>String(x??"").trim().toUpperCase().replace(/\s+/g," ");
const quoted=o.shipping_quote?.address;
const review=!addr?.address||!quoted||!o.shipping_service||["line1","line2","city","state","postal_code","country"].some(k=>norm(addr.address[k])!==norm(quoted[k]));
const x=await rpc("finish_live_order",{p_id:id,p_session:v.id,p_intent:v.payment_intent,p_tax:tax,p_email:v.customer_details?.email||null,p_shipping:addr,p_review:review});
if(!x.ok)return out({error:"Paid order needs database review"},503);
const inventory_updated=await x.json();try{await dispatchNotifications(base,h,id);}catch{console.error("Live notification needs review");return out({error:"Notification processing requires retry"},503);}return out({received:true,inventory_updated});
}catch{console.error("Live webhook processing failed");return out({error:"Webhook processing failed"},500);}
});