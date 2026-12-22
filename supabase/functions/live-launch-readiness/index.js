// Private production readiness only. No payment, label, tracking API, email send or database write.
const PROD = "https://qpaygnrzcwtrcbumfhvi.supabase.co";
const out=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const same=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0;};
Deno.serve(async req=>{
 const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"", defaultSecret=Deno.env.get("SUPABASE_SECRET_KEY")||"";
 let defaultModern="";try{defaultModern=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}").default||"";}catch{}
 const authorized=same(req.headers.get("authorization")||"","Bearer "+service)&&!!service || [defaultSecret,defaultModern].some(k=>k.startsWith("sb_secret_")&&same(req.headers.get("apikey")||"",k));
 if(req.method!=="POST"||Deno.env.get("SUPABASE_URL")!==PROD||!authorized)return out({error:"Not allowed"},403);
 try{
 const body=await req.json();if(body.action!=="configuration"&&body.action!=="representative_live_rate")return out({error:"Unsupported action"},400);
 const read=async path=>{const r=await fetch(PROD+"/rest/v1/"+path,{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("database");return r.json();};
 const gate=await read("live_checkout_gate?id=eq.true&select=enabled");if(gate.length!==1||gate[0].enabled!==false)return out({error:"Checkout must remain closed"},409);
 const key=(Deno.env.get("SHIPPO_LIVE_API_KEY")||"").trim();
 let sender;try{sender=JSON.parse(Deno.env.get("LIVE_SHIPPING_SENDER_JSON")||"null");}catch{}
 const senderReady=!!(sender?.name&&sender?.street1&&sender?.city&&sender?.state&&sender?.country==="US"&&sender?.zip==="37166");
 const mailReady=!!Deno.env.get("RESEND_API_KEY")?.startsWith("re_");
 const stripeReady=/^(sk|rk)_live_/.test(Deno.env.get("STRIPE_LIVE_SECRET_KEY")||"");
 const webhookReady=!!Deno.env.get("STRIPE_LIVE_WEBHOOK_SECRET")?.startsWith("whsec_");
 if(!key.startsWith("shippo_live_"))return out({error:"Live Shippo key not configured",mail_key_configured:mailReady,stripe_key_configured:stripeReady,webhook_configured:webhookReady,sender_configured:senderReady,checkout_closed:true},503);
 const h={Authorization:"ShippoToken "+key,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"};
 const a=await fetch("https://api.goshippo.com/carrier_accounts/?results=100",{headers:h,signal:AbortSignal.timeout(10000)});
 if(!a.ok)return out({error:"Live Shippo carrier-account read rejected",carrier_http:a.status},503);
 const data=await a.json();if(!Array.isArray(data.results))throw Error("carrier");
 const carriers=["UPS","USPS"].map(c=>({carrier:c,active_live_account:data.results.some(r=>String(r.carrier).toUpperCase()===c&&r.active===true&&r.test===false)}));
 const config={checkout_closed:true,mail_key_configured:mailReady,stripe_key_configured:stripeReady,webhook_configured:webhookReady,sender_configured:senderReady,carrier_http:a.status,carriers,real_postage_purchased:false,tracking_api_called:false,email_sent:false};
 if(body.action==="configuration")return out(config);
 if(body.confirm_rate_only!==true||!senderReady||!carriers.every(c=>c.active_live_account))return out({...config,error:"Live rate check requires explicit rate-only confirmation and verified configuration"},409);
 const rows=await read("products?sku=eq.jp-100&select=box_length_in,box_width_in,box_height_in,packed_weight_oz");
 if(rows.length!==1)throw Error("measurement");const p=rows[0],values=[p.box_length_in,p.box_width_in,p.box_height_in,p.packed_weight_oz].map(Number);if(values.some(v=>!Number.isFinite(v)||v<=0))throw Error("measurement");
 const [length,width,height,weight]=values.map(v=>String(Math.ceil(v*10)/10));
 const rate=await fetch("https://api.goshippo.com/shipments/",{method:"POST",headers:h,body:JSON.stringify({address_from:sender,address_to:{name:"City Hall — rate check only",street1:"1 Dr Carlton B Goodlett Pl",city:"San Francisco",state:"CA",zip:"94102",country:"US"},parcels:[{length,width,height,distance_unit:"in",weight,mass_unit:"oz"}],async:false}),signal:AbortSignal.timeout(25000)});
 if(!rate.ok)return out({...config,error:"Live rate request rejected",rate_http:rate.status},503);
 const s=await rate.json();if(s.test!==false||!Array.isArray(s.rates))throw Error("mode");
 const rates=s.rates.filter(r=>r.test===false&&r.currency==="USD"&&["UPS","USPS"].includes(r.provider)&&/^\d+(\.\d{1,2})?$/.test(r.amount)&&Number(r.amount)>0).map(r=>({carrier:r.provider,service:String(r.servicelevel?.name||"").slice(0,80),cents:Math.round(Number(r.amount)*100)}));
 return out({...config,rate_http:rate.status,measured_sku:"jp-100",rate_only:true,rates});
 }catch{return out({error:"Readiness check unavailable. No payment, label, tracking request or mail made."},503);}
});