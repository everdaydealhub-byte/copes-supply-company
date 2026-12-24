// Invited test-customer route, staging only. Does not enable public checkout or signup.
import {planParcels,combineParcelRates,carrierParcel} from "../staging-locked-checkout/parcel-plan.js";
import {buildQuotedCustomer,buildLockedSession,sameQuoteAddress} from "../staging-locked-checkout/locked-checkout.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co",ORIGIN="https://staging-preview.copes-supply-company.pages.dev",POLICY="2026-12-21.prelaunch-v1";
const headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const out=(d,status=200)=>new Response(JSON.stringify(d),{status,headers});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function priceCart(requested,products,sharedStock){
 if(!Array.isArray(requested)||requested.length<1||requested.length>40)throw Error("Add one to forty products.");
 const seen=new Set(),items=[];let pieces=0,subtotal=0;
 for(const input of requested){
  if(typeof input?.sku!=="string"||seen.has(input.sku)||!Number.isSafeInteger(input.quantity)||input.quantity<1||input.quantity>100000)throw Error("Invalid cart.");
  seen.add(input.sku);const p=products.find(row=>row.sku===input.sku);if(!p||p.out_of_stock)throw Error("A product is unavailable.");
  const joint=/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
  const match=(p.name+" "+p.sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||p.sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const bulk=joint&&(/^jp-500$/i.test(p.sku)?500:/minimum purchase of 1000/i.test(p.name)?1000:0),pack=bulk||(joint&&match?Number(match[1]):0);
  if(joint&&!pack)throw Error("Joint protector needs a supported package size.");
  const cents=Math.round(Number(p.price)*100);if(!Number.isSafeInteger(cents)||cents<=0||(!pack&&input.quantity>Number(p.stock_quantity||0)))throw Error("Catalog price or stock changed.");
  pieces+=pack*input.quantity;subtotal+=cents*input.quantity;items.push({sku:p.sku,name:bulk?bulk+"-piece joint protector package":p.name,quantity:input.quantity,pieces_per_pack:pack,unit_cents:cents});
 }
 if(pieces>sharedStock)throw Error("Insufficient staging protector stock.");
 if(!Number.isSafeInteger(subtotal)||subtotal<50||subtotal>99999999)throw Error("Cart total is outside the test limits.");
 const fingerprint=JSON.stringify(items.map(i=>[i.sku,i.quantity,i.pieces_per_pack,i.unit_cents]).sort((a,b)=>a[0].localeCompare(b[0])));
 return {items,pieces,subtotal,fingerprint};
}
function addressOf(a){
 if(!a||a.country!=="US")throw Error("US test address required.");
 const address={country:"US"};for(const k of ["name","line1","line2","city","state","postal_code"]){const v=a[k];if(typeof v!=="string"||v.length>150||(!v.trim()&&k!=="line2"))throw Error("Complete address required.");address[k]=v.trim();}
 address.state=address.state.toUpperCase();if(!/^[A-Z]{2}$/.test(address.state)||!/^\d{5}(-\d{4})?$/.test(address.postal_code))throw Error("Invalid test address.");return address;
}
async function controlledId(userId,mode){
 const b=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("cope-ui-controlled-v1:"+userId+":"+mode)));
 b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=Array.from(b.slice(0,16),v=>v.toString(16).padStart(2,"0")).join("");
 return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}
Deno.serve(async req=>{
 if(Deno.env.get("SUPABASE_URL")!==STAGE||req.headers.get("origin")!==ORIGIN)return out({error:"Not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return out({error:"Not allowed"},403);
 try{
  const token=req.headers.get("authorization")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"";
  const recipient=(Deno.env.get("STAGING_TEST_MAIL_RECIPIENT")||"").trim().toLowerCase();
  if(!token.startsWith("Bearer ")||!service||!anon||!recipient)return out({error:"Invited test account required"},403);
  const u=await fetch(STAGE+"/auth/v1/user",{headers:{apikey:anon,Authorization:token},signal:AbortSignal.timeout(8000)});
  if(!u.ok)return out({error:"Invited test account required"},403);
  const user=await u.json();
  if(!uuid.test(user.id||"")||user.is_anonymous||!user.email_confirmed_at||String(user.email||"").toLowerCase()!==recipient)return out({error:"Invited test account required"},403);
  const a=await fetch(STAGE+"/rest/v1/staging_customer_access?user_id=eq."+user.id+"&select=user_id",{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});
  if(!a.ok||(await a.json())?.[0]?.user_id!==user.id)return out({error:"Invited test account required"},403);
  const raw=await req.text();if(raw.length>30000)return out({error:"Request too large"},413);
  const input=JSON.parse(raw);
  if(input.action==="configuration")return out({test_only:true,public_checkout_enabled:false,public_registration_enabled:false,fixture:"jp-100",quantity:1,mixed_cart_enabled:true});
  if(input.action==="orders"){
   const h={apikey:service,Authorization:"Bearer "+service};
   const r=await fetch(STAGE+"/rest/v1/rpc/staging_mixed_orders",{method:"POST",headers:{...h,"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(8000)});
   if(!r.ok)return out({error:"Staging orders unavailable",test_only:true},503);
   const orders=(await r.json()).map(o=>({...o,total_cents:o.subtotal_cents+o.shipping_cents+o.tax_cents}));
   return out({test_only:true,orders});
  }
  if(input.action==="shipping-rates"||input.action==="checkout-mixed"){
   if(input.confirm_test_only!==true) return out({error:"Explicit test-only confirmation required",test_only:true},400);
   const address=addressOf(input.address);
   const h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
   const [pr,sr,br]=await Promise.all([
    fetch(STAGE+"/rest/v1/products?active=eq.true&out_of_stock=eq.false&select=sku,name,category,description,price,stock_quantity,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz",{headers:h,signal:AbortSignal.timeout(8000)}),
    fetch(STAGE+"/rest/v1/shared_inventory?sku=eq.joint-protectors&select=stock_quantity",{headers:h,signal:AbortSignal.timeout(8000)}),
    fetch(STAGE+"/rest/v1/shipping_boxes?select=*",{headers:h,signal:AbortSignal.timeout(8000)})
   ]);
   if(!pr.ok||!sr.ok||!br.ok)return out({error:"Staging catalog unavailable",test_only:true},503);
   const products=await pr.json(),stock=(await sr.json())[0]?.stock_quantity,boxes=await br.json();if(!Number.isSafeInteger(stock))throw Error("Staging inventory unavailable.");
   const cart=priceCart(input.items,products,stock);
   if(input.action==="shipping-rates"){
    const shippo=(Deno.env.get("SHIPPO_TEST_API_KEY")||"").trim();if(!/^shippo_test_/.test(shippo))return out({error:"Shippo test key unavailable",test_only:true},503);
    const parcels=planParcels(cart.items,products,boxes),sender={name:"STAGING TEST ONLY",street1:"104 E Main St",city:"Smithville",state:"TN",zip:"37166",country:"US"};
    const destination={name:address.name,street1:address.line1,street2:address.line2,city:address.city,state:address.state,zip:address.postal_code,country:"US"};
    const lists=await Promise.all(parcels.map(async parcel=>{
     const r=await fetch("https://api.goshippo.com/shipments/",{method:"POST",headers:{Authorization:"ShippoToken "+shippo,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({address_from:sender,address_to:destination,parcels:[carrierParcel(parcel)],async:false}),signal:AbortSignal.timeout(25000)});
     if(!r.ok)throw Error("Shippo test quote unavailable");const s=await r.json();if(s.test!==true||!Array.isArray(s.rates))throw Error("Shippo mode mismatch");return s.rates;
    }));
    const rates=combineParcelRates(lists,true);if(!rates.length)return out({error:"No matching UPS or USPS test service",test_only:true},409);
    const id=crypto.randomUUID();
    const save=await fetch(STAGE+"/rest/v1/rpc/staging_mixed_save_quote",{method:"POST",headers:h,body:JSON.stringify({p_id:id,p_fingerprint:cart.fingerprint,p_address:address,p_items:cart.items,p_parcels:parcels,p_rates:rates}),signal:AbortSignal.timeout(8000)});
    if(!save.ok)return out({error:"Could not save test quote",test_only:true},503);
    return out({test_only:true,quote_id:id,rates,parcel_count:parcels.length,items:cart.items.map(({sku,quantity,unit_cents})=>({sku,quantity,unit_cents}))});
   }
   if(input.mode!=="account"||input.policy_acknowledged!==true||input.policy_version!==POLICY||input.policy_language!=="en"||typeof input.quote_id!=="string"||!uuid.test(input.quote_id)||typeof input.rate_id!=="string")return out({error:"Review the current quote and policy",test_only:true},400);
   const id=crypto.randomUUID(),expiry=Math.floor(Date.now()/1000)+35*60;
   const reserve=await fetch(STAGE+"/rest/v1/rpc/staging_mixed_reserve",{method:"POST",headers:h,body:JSON.stringify({p_id:id,p_user:user.id,p_quote:input.quote_id,p_fingerprint:cart.fingerprint,p_rate:input.rate_id,p_items:cart.items,p_subtotal:cart.subtotal,p_pieces:cart.pieces,p_expiry:new Date(expiry*1000).toISOString(),p_policy:POLICY,p_ack:true,p_language:"en"}),signal:AbortSignal.timeout(10000)});
   if(!reserve.ok)return out({error:"Cart or shipping quote changed",test_only:true},409);
   const order=await reserve.json(),stripe=(Deno.env.get("STRIPE_TEST_SECRET_KEY")||"").trim();if(!/^(sk|rk)_test_/.test(stripe))return out({error:"Stripe test key unavailable",test_only:true},503);
   const cr=await fetch("https://api.stripe.com/v1/customers",{method:"POST",headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"staging-mixed-customer-"+id},body:buildQuotedCustomer(order.address,id,user.email).toString(),signal:AbortSignal.timeout(15000)});
   const customer=await cr.json();if(!cr.ok||customer.livemode!==false||!sameQuoteAddress(customer.shipping?.address,order.address)||customer.metadata?.cope_order_id!==id)throw Error("Quoted address could not be confirmed");
   const form=buildLockedSession({origin:ORIGIN,orderId:id,customer:customer.id,items:cart.items,shippingCents:order.shipping_cents,shippingService:order.shipping_service,expiry,test:true,locale:"en"});
   form.set("metadata[staging_harness]","mixed-test-v1");form.set("metadata[staging_order_id]",id);form.set("metadata[policy_version]",POLICY);form.set("metadata[policy_language]","en");form.set("metadata[staging_auto_mail]","true");form.set("metadata[shipping_service]",order.shipping_service);form.set("metadata[staging_paid_rate_id]",input.rate_id);form.set("client_reference_id",id);
   const sessionResponse=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{Authorization:"Bearer "+stripe,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"staging-mixed-checkout-"+id},body:form,signal:AbortSignal.timeout(20000)});
   const session=await sessionResponse.json();if(!sessionResponse.ok||session.livemode!==false||!/^cs_test_/.test(session.id||"")||session.amount_subtotal!==cart.subtotal||session.total_details?.amount_shipping!==order.shipping_cents)throw Error("Stripe test session requires review");
   const bind=await fetch(STAGE+"/rest/v1/rpc/staging_mixed_bind",{method:"POST",headers:h,body:JSON.stringify({p_order:id,p_session:session.id}),signal:AbortSignal.timeout(10000)});
   if(!bind.ok)throw Error("Checkout session could not be recorded");
   const enable=await fetch(STAGE+"/rest/v1/rpc/staging_auto_mail_enable",{method:"POST",headers:h,body:JSON.stringify({p_order:id}),signal:AbortSignal.timeout(8000)});
   if(!enable.ok||await enable.json()!==true)throw Error("Test mail setup failed");
   return out({test_only:true,url:session.url,order_id:id,subtotal_cents:cart.subtotal,shipping_cents:order.shipping_cents});
  }
  if(input.action==="label"||input.action==="shipped"){
   if(!uuid.test(input.order_id||""))return out({error:"Test order required",test_only:true},400);
   const h={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
   const list=await fetch(STAGE+"/rest/v1/rpc/staging_mixed_orders",{method:"POST",headers:h,body:"{}",signal:AbortSignal.timeout(8000)});
   if(!list.ok)return out({error:"Staging orders unavailable",test_only:true},503);
   const order=(await list.json()).find(row=>row.id===input.order_id);
   if(order?.status!=="paid"||!order.stripe_test_session_id)return out({error:"Paid mixed-cart staging order required",test_only:true},409);
   const body={action:input.action==="label"?"test-linked-label":"auto-mail-tracking-update",confirm_test_only:true,order_id:order.id,session_id:order.stripe_test_session_id,...(input.action==="shipped"?{status:"TRANSIT"}:{})};
   const probe=await fetch(STAGE+"/functions/v1/staging-provider-probe",{method:"POST",headers:h,body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
   const result=await probe.json();return out({...result,test_only:true},probe.status);
  }
  if(input.action!=="checkout"||input.confirm_test_only!==true||input.policy_acknowledged!==true||input.policy_version!==POLICY||!["en","es-MX"].includes(input.policy_language)||!["guest","account"].includes(input.mode)||!Array.isArray(input.items)||input.items.length!==1||input.items[0]?.sku!=="jp-100"||input.items[0]?.quantity!==1)return out({error:"Controlled checkout requires one 100-pack, current policy acceptance and test consent"},400);
  const orderId=await controlledId(user.id,input.mode);
  const r=await fetch(STAGE+"/functions/v1/staging-provider-probe",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({action:"checkout-create-linked",confirm_test_only:true,policy_acknowledged:true,policy_version:POLICY,policy_language:input.policy_language,mode:input.mode,user_id:input.mode==="account"?user.id:null,order_id:orderId,automatic_mail_test:true}),signal:AbortSignal.timeout(55000)});
  const d=await r.json();if(!r.ok||d.test_only!==true||d.order_id!==orderId||typeof d.checkout_url!=="string"||new URL(d.checkout_url).origin!=="https://checkout.stripe.com"||!String(d.session_id||"").startsWith("cs_test_"))return out({error:"Test checkout unavailable or already created. Do not retry an ambiguous hold."},409);
  return out({test_only:true,url:d.checkout_url,total_cents:d.total_cents,mode:d.mode});
 }catch{return out({error:"Test checkout unavailable. Do not retry an ambiguous hold."},503);}
});