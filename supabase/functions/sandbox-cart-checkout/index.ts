import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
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
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status,headers});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Not allowed"},403);
 try{
 const base=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const auth=req.headers.get("authorization")||"";
 const user=await fetch(base+"/auth/v1/user",{headers:{apikey:anon,Authorization:auth}});
 if(!user.ok||(await user.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner login required"},403);
 const stripe=(Deno.env.get("STRIPE_TEST_SECRET_KEY")||"").trim();
 if(!/^(sk|rk)_test_/.test(stripe))return out({error:"Sandbox key unavailable"},503);
 const dbHeaders={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
 const read=async(path:string)=>{const r=await fetch(base+"/rest/v1/"+path,{headers:dbHeaders});if(!r.ok)throw Error("Database read failed");return await r.json();};
 const rpc=async(name:string,args:unknown)=>fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers:dbHeaders,body:JSON.stringify(args)});
 const release=async(id:string,session:string|null,reason:string)=>{
  const r=await rpc("release_sandbox_inventory",{p_order:id,p_session:session,p_reason:reason});
  if(!r.ok)throw Error("Sandbox inventory release requires reconciliation");
  return await r.json();
 };
 const input=await req.json();
 if(input.action==="verify"){
  const id=input.id;if(typeof id!=="string"||! /^[0-9a-f-]{36}$/i.test(id))return out({error:"Invalid order"},400);
  const rows=await read("sandbox_orders?id=eq."+id+"&select=*");const order=rows[0];
  if(!order?.stripe_session_id)return out({error:"Order not found"},404);
  const sr=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(order.stripe_session_id),{headers:{Authorization:"Bearer "+stripe}});const session=await sr.json();
  if(!sr.ok||session.livemode!==false||session.metadata?.sandbox_order_id!==id||session.currency!=="usd")return out({error:"Payment verification failed"},409);
  if(session.status==="expired"&&session.payment_status!=="paid"){
   const released=await release(id,session.id,"session_expired");
   return out({status:"expired",inventory_released:released});
  }
  if(session.payment_status!=="paid"||session.status!=="complete")return out({status:"pending"});
  if(!validAmounts(session,order))return out({error:"Payment verification failed"},409);
  const finalized=await rpc("finish_sandbox_order",{p_order:id,p_session:session.id,p_paid_at:new Date().toISOString(),p_tax:session.total_details?.amount_tax??0,p_email:session.customer_details?.email||null,p_shipping:session.collected_information?.shipping_details||session.shipping_details||null});
  if(!finalized.ok)return out({error:"Payment verified but sandbox inventory finalization failed"},502);
  const updated=await finalized.json();if(updated===true){await confirmSandbox(base,dbHeaders,id);await notifyOwner("TEST ONLY - Paid order","Sandbox payment: $"+(session.amount_total/100).toFixed(2)+". "+order.protector_count+" protectors. No real stock deducted.","sandbox-paid-"+id);}
  return out({status:"paid",duplicate:updated===false});
 }
 const requested=input.items;
 if(!Array.isArray(requested)||requested.length<1||requested.length>40)return out({error:"Add items to cart first"},400);
 const products=await read("products?active=eq.true&select=sku,name,category,description,price");
 const inventory=await read("sandbox_inventory?select=sku,stock_quantity");const stock=inventory.find((x:any)=>x.sku==="joint-protectors")?.stock_quantity;
 if(!Number.isSafeInteger(stock))return out({error:"Inventory unavailable"},503);
 const items:any[]=[];const seen=new Set();let pieces=0,jointSubtotal=0,otherSubtotal=0;
 for(const item of requested){
  if(typeof item?.sku!=="string"||seen.has(item.sku)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>100000)return out({error:"Invalid cart quantity"},400);
  seen.add(item.sku);const p=products.find((x:any)=>x.sku===item.sku);if(!p)return out({error:"Product unavailable"},409);
  const joint=/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
  const match=(p.name+" "+p.sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||p.sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const bulk=joint&&(/^jp-500$/i.test(p.sku)?500:/minimum purchase of 1000/i.test(p.name)?1000:0);
  const pack=bulk||(joint&&match?Number(match[1]):0);
  if(joint&&!pack)return out({error:"Custom quote item cannot be checked out"},400);
  const cents=bulk?bulk*(bulk===1000?9:10):Math.round(Number(p.price)*100);
  if(!Number.isSafeInteger(cents)||cents<=0||(!pack&&item.quantity>(inventory.find((x:any)=>x.sku===p.sku)?.stock_quantity??0)))return out({error:"Invalid price or insufficient stock"},409);
  const q=item.quantity;pieces+=pack*q;if(pack)jointSubtotal+=cents*q;else otherSubtotal+=cents*q;
  items.push({sku:p.sku,name:bulk?bulk+"-piece bulk joint protectors":p.name,quantity:q,pieces_per_pack:pack,unit_cents:cents});
 }
 if(pieces>stock)return out({error:"Not enough protectors in shared stock"},409);
 const rate=pieces>=1000?9:pieces>=500?10:0;
 const savings=rate?Math.max(0,jointSubtotal-pieces*rate):0;
 const subtotal=jointSubtotal+otherSubtotal-savings;
 if(!Number.isSafeInteger(subtotal)||subtotal<50||subtotal>99999999)return out({error:"Cart total outside test limits"},400);
 let shipping=0,shippingService=null,shippingQuote=null;
 if(input.shipping){const q=input.shipping;if(typeof q.quote_id!=="string"||!/^[0-9a-f-]{36}$/i.test(q.quote_id)||typeof q.rate_id!=="string")return out({error:"Invalid shipping selection"},400);const qr=(await read("sandbox_shipping_quotes?id=eq."+q.quote_id+"&select=*"))[0];if(!qr||Date.now()-Date.parse(qr.created_at)>1800000)return out({error:"Shipping quote expired; get new rates"},409);const chosen=qr.rates.find((x:any)=>x.rate_id===q.rate_id);if(!chosen)return out({error:"Shipping rate unavailable"},409);shipping=Math.round(Number(chosen.amount)*100);if(!Number.isSafeInteger(shipping)||shipping<0||shipping>1000000)return out({error:"Invalid shipping amount"},409);shippingService=chosen.carrier+" "+chosen.service;shippingQuote={...qr.package,rate_id:chosen.rate_id};}
 const id=crypto.randomUUID();
 const ins=await fetch(base+"/rest/v1/sandbox_orders",{method:"POST",headers:dbHeaders,body:JSON.stringify({id,items,subtotal_cents:subtotal,shipping_cents:shipping,shipping_service:shippingService,shipping_quote:shippingQuote,automatic_tax_enabled:true,protector_count:pieces})});
 if(!ins.ok)return out({error:"Could not save test order"},502);
 let reserved:Response;
 try{reserved=await rpc("reserve_sandbox_inventory",{p_order:id});}
 catch{await release(id,null,"session_create_failed");return out({error:"Sandbox reservation requires reconciliation"},503);}
 if(!reserved.ok){await release(id,null,"session_create_failed");return out({error:"Sandbox stock is unavailable or could not be reserved"},409);}
 let reservationCreated:boolean;
 try{reservationCreated=await reserved.json()===true;}
 catch{await release(id,null,"session_create_failed");return out({error:"Sandbox reservation requires reconciliation"},503);}
 if(!reservationCreated){
  await release(id,null,"session_create_failed");
  return out({error:"Sandbox stock is unavailable or could not be reserved"},409);
 }
 const form=new URLSearchParams({mode:"payment",success_url:origin+"/admin.html?cart_test="+id,cancel_url:origin+"/admin.html?cart_test=cancelled","allowed_payment_method_types[0]":"card","shipping_address_collection[allowed_countries][0]":"US","metadata[sandbox_order_id]":id,"metadata[test_only]":"true"});
 if(shippingService){form.set("shipping_options[0][shipping_rate_data][type]","fixed_amount");form.set("shipping_options[0][shipping_rate_data][display_name]",shippingService);form.set("shipping_options[0][shipping_rate_data][fixed_amount][amount]",String(shipping));form.set("shipping_options[0][shipping_rate_data][fixed_amount][currency]","usd");}
 form.set("automatic_tax[enabled]","true");if(shippingService)form.set("shipping_options[0][shipping_rate_data][tax_behavior]","exclusive");
 let n=0;
 const line=(name:string,cents:number,q:number)=>{const k="line_items["+n+++"]";form.set(k+"[price_data][currency]","usd");form.set(k+"[price_data][tax_behavior]","exclusive");form.set(k+"[price_data][unit_amount]",String(cents));form.set(k+"[price_data][product_data][name]","TEST ONLY - "+name);form.set(k+"[quantity]",String(q));};
 if(pieces&&rate)line(pieces+" joint protectors (bulk pricing)",jointSubtotal-savings,1);
 for(const item of items)if(!item.pieces_per_pack||!rate)line(item.name,item.unit_cents,item.quantity);
 let sr:Response;
 try{sr=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":id},body:form.toString(),signal:AbortSignal.timeout(15000)});}
 catch{await release(id,null,"session_create_failed");return out({error:"Stripe test checkout failed; sandbox stock was released"},502);}
 let session:any;
 try{session=await sr.json();}
 catch{await release(id,null,"session_create_failed");return out({error:"Stripe test checkout returned an invalid response"},502);}
 if(!sr.ok||session.livemode!==false||session.amount_subtotal!==subtotal||(session.total_details?.amount_shipping??0)!==shipping||session.automatic_tax?.enabled!==true||typeof session.url!=="string"||!session.url.startsWith("https://checkout.stripe.com/")){
  if(session.livemode===false&&typeof session.id==="string"&&session.id.startsWith("cs_test_")){
   const expired=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(session.id)+"/expire",{method:"POST",headers:{Authorization:"Bearer "+stripe},signal:AbortSignal.timeout(10000)});
   if(expired.ok)await release(id,null,"session_create_failed");
  }else if(!sr.ok||typeof session.id!=="string")await release(id,null,"session_create_failed");
  console.error("Sandbox checkout failed",sr.status,session.error?.code,session.error?.param);
  return out({error:"Stripe rejected test checkout ("+sr.status+")"},502);
 }
 const patch=await fetch(base+"/rest/v1/sandbox_orders?id=eq."+id+"&status=eq.pending",{method:"PATCH",headers:{...dbHeaders,Prefer:"return=representation"},body:JSON.stringify({stripe_session_id:session.id})});
 if(!patch.ok||(await patch.json()).length!==1){
  const expired=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(session.id)+"/expire",{method:"POST",headers:{Authorization:"Bearer "+stripe},signal:AbortSignal.timeout(10000)});
  if(expired.ok)await release(id,null,"session_create_failed");
  return out({error:"Could not save checkout session"},502);
 }
 return out({url:session.url,subtotal_cents:subtotal});
 }catch(e){console.error("Sandbox cart failure",e instanceof Error?e.message:"Unknown");return out({error:"Sandbox checkout unavailable"},500);}
});