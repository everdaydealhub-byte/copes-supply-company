import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status,headers});
Deno.serve(async req=>{
if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Forbidden"},403);
try{
const base=Deno.env.get("SUPABASE_URL")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const a=await fetch(base+"/auth/v1/user",{headers:{apikey:Deno.env.get("SUPABASE_ANON_KEY")!,Authorization:req.headers.get("authorization")||""}});
if(!a.ok||(await a.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner login required"},403);
const d=await req.json();if(!["shipped","email"].includes(d.action)||typeof d.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.id))return out({error:"Invalid request"},400);
const h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json",Prefer:"return=representation"};
const url=base+"/rest/v1/live_orders?id=eq."+d.id;
const r=await fetch(url+"&select=*",{headers:h});if(!r.ok)throw Error("Order lookup failed");
const o=(await r.json())[0];if(!o||o.status!=="paid"||o.inventory_state!=="deducted"||!o.stripe_session_id?.startsWith("cs_live_")||!o.stripe_payment_intent_id?.startsWith("pi_"))return out({error:"Verified paid live order required"},409);
if(o.label_refund_status||!["awaiting_shipment","shipped"].includes(o.fulfillment_state)||!/^[a-f0-9]{32}$/i.test(o.label_transaction_id||"")||!/^[A-Za-z0-9]{8,40}$/.test(o.tracking_number||""))return out({error:"Order must have a verified live label and tracking number; address review must be resolved."},409);
const shippo=(Deno.env.get("SHIPPO_LIVE_API_KEY")||"").trim();if(!shippo.startsWith("shippo_live_"))return out({error:"Live Shippo key required"},503);
const parcels=o.parcel_labels?.length?o.parcel_labels:[o];
const carrier=String(o.label_service||o.shipping_service||"").startsWith("UPS ")?"UPS":String(o.label_service||o.shipping_service||"").startsWith("USPS ")?"USPS":null;
if(!carrier)return out({error:"Unknown carrier"},409);
const trackingLinks=await Promise.all(parcels.map(async (p:any)=>{
 if(!/^[a-f0-9]{32}$/i.test(p.label_transaction_id||"")||!/^[A-Za-z0-9]{8,40}$/.test(p.tracking_number||""))throw Error("Invalid parcel");
 const tr=await fetch("https://api.goshippo.com/transactions/"+p.label_transaction_id+"/",{headers:{Authorization:"ShippoToken "+shippo},signal:AbortSignal.timeout(15000)});
 if(!tr.ok)throw Error("Unable to verify live label");
 const t=await tr.json();
 if(t.object_id!==p.label_transaction_id||t.test!==false||t.status!=="SUCCESS"||t.tracking_number!==p.tracking_number)throw Error("Live label identity not verified");
 return carrier==="UPS"?"https://www.ups.com/track?tracknum="+encodeURIComponent(p.tracking_number):"https://tools.usps.com/go/TrackConfirmAction?tLabels="+encodeURIComponent(p.tracking_number);
}));
const tracking=trackingLinks[0];
const eligible="&status=eq.paid&inventory_state=eq.deducted&label_refund_status=is.null&label_transaction_id=eq."+o.label_transaction_id+"&tracking_number=eq."+o.tracking_number;
if(d.action==="shipped"&&o.fulfillment_state==="awaiting_shipment"){const rows=await patch({fulfillment_state:"shipped",shipped_at:new Date().toISOString()},eligible+"&fulfillment_state=eq.awaiting_shipment");if(rows.length!==1)return out({error:"Order changed; refresh"},409);}
else if(o.fulfillment_state!=="shipped")return out({error:"Mark physically handed-off shipment as shipped first"},409);
if(o.shipment_email_status==="sent")return out({shipped:true,email_sent:true,tracking_url:tracking});
const token=Deno.env.get("RESEND_API_KEY");if(!token||typeof o.customer_email!=="string"||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.customer_email))return out({shipped:true,email_sent:false,error:"Customer email or mail configuration unavailable"},409);
const claim=await patch({shipment_email_status:"sending"},eligible+"&fulfillment_state=eq.shipped&shipment_email_status=eq.not_sent");
if(claim.length!==1)return out({shipped:true,email_sent:false,error:"Shipment email already attempted; review its status before any retry"},409);
const lines=o.items.map((i:any)=>String(i.quantity)+" × "+String(i.name)).join("\n");
const body="Your Cope's Supply Company order has shipped!\n\nOrder: "+o.id+"\n"+lines+"\n\nCarrier: "+(o.label_service||o.shipping_service)+"\n"+trackingLinks.map((url,i)=>"Parcel "+(i+1)+": "+parcels[i].tracking_number+" — "+url).join("\n")+"\n\nTracking updates may take time to appear after carrier pickup.\nThank you for your business!\nhttps://shopcopessupply.com/";
try{const er=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":"live-shipment-"+o.id},body:JSON.stringify({from:"Cope's Supply Company <quotes@notify.shopcopessupply.com>",to:[o.customer_email],subject:"Your Cope's Supply Company order has shipped",text:body}),signal:AbortSignal.timeout(15000)});
await patch({shipment_email_status:er.ok?"sent":"review"},eligible+"&shipment_email_status=eq.sending");return out({shipped:true,email_sent:er.ok,tracking_url:tracking});
}catch{await patch({shipment_email_status:"review"},eligible+"&shipment_email_status=eq.sending");return out({shipped:true,email_sent:false,error:"Email delivery uncertain; review before retrying"},502);}
}catch{console.error("Live shipment tracking update failed");return out({error:"Shipment update unavailable; review order before retrying"},503);}
});