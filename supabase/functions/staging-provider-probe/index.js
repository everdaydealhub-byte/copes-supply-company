// Staging-only provider verification; never deploy to production.
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const PREVIEW="https://staging-preview.copes-supply-company.pages.dev";
const POLICY="2026-12-21.prelaunch-v1";
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const safeErr=(message,status=400)=>reply({error:message},status);
const stripeKey=()=>Deno.env.get("STRIPE_TEST_SECRET_KEY")?.trim()||"";
const shippoKey=()=>Deno.env.get("SHIPPO_TEST_API_KEY")?.trim()||"";
const stripeReady=()=>/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(stripeKey());
const shippoReady=()=>/^shippo_test_[A-Za-z0-9_-]+$/.test(shippoKey());
const same=(a,b)=>{if(!b||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
const parseCents=v=>{if(typeof v!=="string"||!/^\d{1,5}\.\d{2}$/.test(v))return null;const [d,c]=v.split(".");return Number(d)*100+Number(c);};
const fail=()=>{throw new Error("Provider request failed or did not prove test mode.");};
async function stripe(path,options={}){
 if(!stripeReady())fail();
 const res=await fetch("https://api.stripe.com/v1/"+path,{...options,headers:{Authorization:"Bearer "+stripeKey(),...(options.headers||{})},signal:AbortSignal.timeout(15000)});
 if(!res.ok)fail();const data=await res.json();if(data.livemode!==false)fail();return data;
}
function matchesLinkedSession(session,params,order){
 const metadata=session.metadata||{};
 return /^cs_test_[A-Za-z0-9_]+$/.test(session.id||"")&&session.client_reference_id===order&&session.currency==="usd"&&
  ["staging_harness","staging_order_id","policy_version","policy_language","shipping_service","staging_auto_mail","staging_paid_rate_id"].every(k=>(metadata[k]??null)===(params.get("metadata["+k+"]")??null))&&
  session.amount_subtotal===Number(params.get("line_items[0][price_data][unit_amount]"))&&
  session.amount_total===session.amount_subtotal+Number(params.get("shipping_options[0][shipping_rate_data][fixed_amount][amount]"));
}
function validLinkedUrl(session){
 if(typeof session.url!=="string")return false;
 const url=new URL(session.url);
 return url.origin==="https://checkout.stripe.com"&&!url.username&&!url.password&&url.pathname.includes(session.id);
}
async function mailRpc(service,name,body){
 const r=await fetch(STAGE+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 if(!r.ok)fail();return r.json();
}
async function dispatchMail(service,order){
 try{
  const r=await fetch(STAGE+"/functions/v1/staging-auto-mail",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({action:"dispatch",order_id:order}),signal:AbortSignal.timeout(25000)});
  return r.ok?await r.json():null;
 }catch{return null;}
}
async function quote(includeId=false){
 if(!shippoReady())fail();
 // Official Shippo documentation example addresses, no real customer address.
 const res=await fetch("https://api.goshippo.com/shipments/",{method:"POST",headers:{Authorization:"ShippoToken "+shippoKey(),"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({
  address_from:{name:"STAGING TEST",phone:"4155550100",email:"cope-test-guest@example.com",street1:"215 Clayton St.",city:"San Francisco",state:"CA",zip:"94117",country:"US"},
  address_to:{name:"STAGING TEST",phone:"4155550100",email:"cope-test-guest@example.com",street1:"965 Mission St.",city:"San Francisco",state:"CA",zip:"94105",country:"US"},
  parcels:[{length:"12",width:"4",height:"2.5",distance_unit:"in",weight:"12",mass_unit:"oz"}],async:false
 }),signal:AbortSignal.timeout(25000)});
 if(!res.ok)fail();const s=await res.json();if(s.test!==true||!Array.isArray(s.rates))fail();
 const rates=s.rates.flatMap(r=>{const cents=parseCents(r.amount);return r.test===true&&r.currency==="USD"&&["UPS","USPS"].includes(r.provider)&&Number.isInteger(cents)&&cents>0&&cents<50000?[{provider:r.provider,service:String(r.servicelevel?.name||r.provider).slice(0,80),cents,...(includeId&&typeof r.object_id==='string'?{rate_id:r.object_id}:{})}]:[];}).sort((a,b)=>a.cents-b.cents);
 return rates;
}
async function product(service){
 const res=await fetch(STAGE+"/rest/v1/products?sku=eq.jp-100&active=eq.true&out_of_stock=eq.false&select=name,price",{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(5000)});
 if(!res.ok)fail();const rows=await res.json(),p=rows?.[0];const cents=Math.round(Number(p?.price)*100);
 if(rows.length!==1||!Number.isSafeInteger(cents)||cents<50||cents>10000)fail();return {name:String(p.name).slice(0,100),cents};
}
Deno.serve(async req=>{
 // New secret API keys are not JWTs. The staging-only function authenticates
 // the exact default server key from the vault, or legacy service-role bearer.
 // Never accepts publishable keys, user JWTs, or anonymous requests.
 const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 let defaultSecret="";try{defaultSecret=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}").default||"";}catch{}
 const authorized=(service&&same(req.headers.get("authorization")||"","Bearer "+service))||(defaultSecret.startsWith("sb_secret_")&&same(req.headers.get("apikey")||"",defaultSecret));
 if(Deno.env.get("SUPABASE_URL")!==STAGE||req.method!=="POST"||!authorized||!service)return safeErr("Not allowed.",403);
 let input;try{const raw=await req.text();if(raw.length>2048)return safeErr("Invalid request.");input=JSON.parse(raw);}catch{return safeErr("Invalid request.");}
 try{
  if(input.action==="configuration")return reply({staging:true,stripe_test_key_configured:stripeReady(),shippo_test_key_configured:shippoReady(),public_checkout_enabled:false,label_purchase_enabled:false,test_label_generation_enabled:true});
  if(input.action==="stripe-status"){if(!stripeReady())return safeErr("Stripe test key missing or invalid.",503);await stripe("balance");return reply({stripe_livemode:false});}
  if(input.action==="shipping-quote"){if(!shippoReady())return safeErr("Shippo test key missing or invalid.",503);return reply({shippo_test:true,parcel:"100-pack fixture (12 x 4 x 2.5 in, 12 oz test weight)",rates:await quote(),label_purchase:false});}
  if(input.action==="test-label"){
   if(input.confirm_test_only!==true||!shippoReady())return safeErr("Explicit test-only label confirmation and test key required.",400);
   const rate=(await quote(true)).find(r=>r.provider==="USPS"&&typeof r.rate_id==="string"&&/^[a-f0-9]{32}$/i.test(r.rate_id));if(!rate)return safeErr("No eligible USPS test rate.",503);
   const res=await fetch("https://api.goshippo.com/transactions/",{method:"POST",headers:{Authorization:"ShippoToken "+shippoKey(),"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({rate:rate.rate_id,label_file_type:"PDF_4x6",async:false,metadata:"COPE STAGING TEST v2 - DO NOT MAIL"}),signal:AbortSignal.timeout(25000)});
   if(!res.ok)fail();const label=await res.json();if(label.test!==true||label.status!=="SUCCESS"||typeof label.tracking_number!=="string"||!label.tracking_number||typeof label.label_url!=="string"||new URL(label.label_url).protocol!=="https:")fail();
   return reply({test_only:true,carrier:rate.provider,service:rate.service,rate_cents:rate.cents,transaction_id:label.object_id,tracking_number:label.tracking_number,tracking_status:label.tracking_status||"UNKNOWN",label_url:label.label_url,label_format:"PDF_4x6",notice:"TEST LABEL — NOT FOR MAILING; no real postage or shipment."});
  }
  if(input.action==="test-label-status"){
   if(!shippoReady())return safeErr("Test key required.",503);
   const res=await fetch("https://api.goshippo.com/transactions/?results=20",{headers:{Authorization:"ShippoToken "+shippoKey(),"SHIPPO-API-VERSION":"2018-02-08"},signal:AbortSignal.timeout(15000)});
   if(!res.ok)return safeErr("Unable to inspect recent test transactions.",502);
   const data=await res.json();if(!Array.isArray(data.results))fail();
   const matches=data.results.filter(t=>t.test===true&&["COPE STAGING TEST - DO NOT MAIL","COPE STAGING TEST v2 - DO NOT MAIL"].includes(t.metadata));
   return reply({test_only:true,matched_transactions:matches.length,transactions:matches.map(t=>({version:t.metadata.includes("v2")?"v2":"v1",status:String(t.status||"UNKNOWN").slice(0,30),has_label:typeof t.label_url==="string"&&t.label_url.startsWith("https://"),has_tracking:!!t.tracking_number,messages:(Array.isArray(t.messages)?t.messages:[]).map(m=>({code:String(m.code||"none").replace(/[^A-Za-z0-9_-]/g,"").slice(0,50),source:String(m.source||"none").replace(/[^A-Za-z0-9_-]/g,"").slice(0,30),categories:["phone","email","address","zip","postal","account","credentials","weight","dimension","name","service","carrier"].filter(word=>String(m.text||"").toLowerCase().includes(word))}))}))});
  }
  if(input.action==="test-tracking"){
   if(!shippoReady()||!["SHIPPO_TRANSIT","SHIPPO_DELIVERED"].includes(input.tracking_fixture))return safeErr("Use a documented test tracking fixture only.");
   const res=await fetch("https://api.goshippo.com/tracks/shippo/"+input.tracking_fixture,{headers:{Authorization:"ShippoToken "+shippoKey(),"SHIPPO-API-VERSION":"2018-02-08"},signal:AbortSignal.timeout(15000)});
   if(!res.ok)fail();const t=await res.json(),expected=input.tracking_fixture==="SHIPPO_TRANSIT"?"TRANSIT":"DELIVERED";if(t.tracking_status?.status!==expected||t.tracking_number!==input.tracking_fixture)fail();
   return reply({test_only:true,fixture:input.tracking_fixture,status:t.tracking_status.status,history_events:Array.isArray(t.tracking_history)?t.tracking_history.length:0,notice:"Simulated carrier tracking, not a real shipment."});
  }
  // Private staging fulfillment probe: a complete paid linked Stripe session is
  // required. Exact saved shipping service and cents must match the fresh test
  // rate. Never buy a live label, substitute a service, or retry ambiguous POSTs.
  if(["test-linked-label","test-linked-label-status"].includes(input.action)){
   if(input.confirm_test_only!==true||!stripeReady()||!shippoReady()||typeof input.order_id!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.order_id)||typeof input.session_id!=="string"||!/^cs_test_[A-Za-z0-9_]+$/.test(input.session_id))return safeErr("Paid linked test order and explicit test-only confirmation required.");
   const s=await stripe("checkout/sessions/"+encodeURIComponent(input.session_id)),m=s.metadata||{},amount=s.total_details?.amount_shipping;
   if(s.id!==input.session_id||s.status!=="complete"||s.payment_status!=="paid"||s.currency!=="usd"||s.client_reference_id!==input.order_id||m.staging_harness!=="linked-test-v2"||m.staging_order_id!==input.order_id||m.policy_version!==POLICY||!Number.isSafeInteger(amount)||amount<1||s.amount_total!==s.amount_subtotal+amount)return safeErr("A matching paid linked test session is required.",409);
   const shipping=String(m.shipping_service||"");
   if(!/^(UPS|USPS) .+/.test(shipping))return safeErr("Unsupported paid shipping service.",409);
   const metadata="COPE STAGING ORDER "+input.order_id+" - DO NOT MAIL";
   const headers={Authorization:"ShippoToken "+shippoKey(),"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"};
   const result=async label=>{
    if(label.test!==true||label.status!=="SUCCESS"||label.metadata!==metadata||typeof label.object_id!=="string"||typeof label.tracking_number!=="string"||!label.tracking_number||label.tracking_number.length>120||typeof label.label_url!=="string"||new URL(label.label_url).protocol!=="https:")fail();
    let mail=null;
    if(input.action==="test-linked-label"&&m.staging_auto_mail==="true"){
     const saved=await mailRpc(service,"staging_auto_mail_record_label",{p_order:input.order_id,p_session:s.id,p_transaction:label.object_id,p_carrier:shipping.split(" ")[0],p_tracking:label.tracking_number});
     if(saved!==true)return safeErr("Label exists; recording requires reconciliation.",409);
     mail=await dispatchMail(service,input.order_id);
     if(!mail)return safeErr("Label exists; mail dispatch requires reconciliation. Do not buy again.",503);
    }
    return reply({mail,test_only:true,order_id:input.order_id,carrier:shipping.split(" ")[0],service:shipping,rate_cents:amount,transaction_id:label.object_id,tracking_number:label.tracking_number,tracking_status:label.tracking_status||"UNKNOWN",label_format:"PDF_4x6",notice:"TEST LABEL — NOT FOR MAILING. Actual carrier scans not expected; no live postage."});
   };
   // Bound reconciliation window; refuse creation if full history cannot be checked.
   const history=await fetch("https://api.goshippo.com/transactions/?results=100",{headers,signal:AbortSignal.timeout(15000)});
   if(!history.ok)fail();const data=await history.json();if(!Array.isArray(data.results))fail();
   const matches=data.results.filter(t=>t.metadata===metadata);
   if(matches.length===1&&matches[0].test===true&&matches[0].status==="SUCCESS")return await result(matches[0]);
   if(matches.length||data.next)return reply({test_only:true,requires_reconciliation:true,matching_transactions:matches.length,statuses:matches.map(t=>String(t.status||"UNKNOWN").slice(0,30))},409);
   if(input.action==="test-linked-label-status")return reply({test_only:true,matching_transactions:0});
   let rate;
   if(m.staging_paid_rate_id){
    if(!/^[a-f0-9]{32}$/i.test(m.staging_paid_rate_id))return safeErr("Invalid original test rate ID.",409);
    const original=await fetch("https://api.goshippo.com/rates/"+m.staging_paid_rate_id+"/",{headers,signal:AbortSignal.timeout(15000)});
    if(!original.ok)return safeErr("Original test rate unavailable; no label purchased.",409);
    const r=await original.json();
    if(r.test===true&&r.currency==="USD"&&r.object_id===m.staging_paid_rate_id&&r.provider+" "+r.servicelevel?.name===shipping&&parseCents(r.amount)===amount)rate={rate_id:r.object_id};
   }else rate=(await quote(true)).find(r=>r.provider+" "+r.service===shipping&&r.cents===amount&&typeof r.rate_id==="string"&&/^[a-f0-9]{32}$/i.test(r.rate_id));
   if(!rate)return safeErr("No test rate matches the paid service and amount. No label requested.",409);
   // This is an operator-only single test invocation. On any POST failure,
   // reconcile transaction history before any further attempt.
   const res=await fetch("https://api.goshippo.com/transactions/",{method:"POST",headers,body:JSON.stringify({rate:rate.rate_id,label_file_type:"PDF_4x6",async:false,metadata}),signal:AbortSignal.timeout(25000)});
   if(!res.ok)return safeErr("Test label request requires reconciliation; do not blindly retry.",502);
   const label=await res.json();
   if(label.test!==true||label.status!=="SUCCESS")return reply({test_only:label.test===true,requires_reconciliation:true,status:String(label.status||"UNKNOWN").slice(0,30),messages:(Array.isArray(label.messages)?label.messages:[]).map(m=>({code:String(m.code||"none").replace(/[^A-Za-z0-9_-]/g,"").slice(0,50),source:String(m.source||"none").replace(/[^A-Za-z0-9_-]/g,"").slice(0,30)}))},502);
   return await result(label);
  }
  if(input.action==="auto-mail-tracking-update"){
   if(input.confirm_test_only!==true||!stripeReady()||!shippoReady()||!["TRANSIT","DELIVERED"].includes(input.status)||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.order_id||"")||!/^cs_test_[A-Za-z0-9_]+$/.test(input.session_id||""))return safeErr("Explicit paid test order and tracking fixture required.");
   const s=await stripe("checkout/sessions/"+encodeURIComponent(input.session_id)),m=s.metadata||{};
   if(s.id!==input.session_id||s.status!=="complete"||s.payment_status!=="paid"||s.client_reference_id!==input.order_id||m.staging_order_id!==input.order_id||m.staging_harness!=="linked-test-v2"||m.staging_auto_mail!=="true"||m.policy_version!==POLICY)return safeErr("Matching paid automatic-mail test order required.",409);
   const fixture="SHIPPO_"+input.status;
   const tr=await fetch("https://api.goshippo.com/tracks/shippo/"+fixture,{headers:{Authorization:"ShippoToken "+shippoKey(),"SHIPPO-API-VERSION":"2018-02-08"},signal:AbortSignal.timeout(12000)});
   if(!tr.ok)return safeErr("Shippo test tracking unavailable.",502);
   const t=await tr.json();
   if(t.tracking_number!==fixture||t.tracking_status?.status!==input.status)return safeErr("Unexpected Shippo test tracking response.",409);
   const ok=await mailRpc(service,"staging_auto_mail_tracking",{p_order:input.order_id,p_session:s.id,p_status:input.status});
   if(ok!==true)return safeErr("Tracking not applied; inspect order state.",409);
   const mailed=await dispatchMail(service,input.order_id);
   return reply({test_only:true,fixture,status:input.status,mail:mailed},mailed?200:503);
  }
  // Staging only: an ambiguous create/bind remains blocked for reconciliation.
  if(input.action==="checkout-create-linked"){
   if(input.confirm_test_only!==true||input.policy_acknowledged!==true||input.policy_version!==POLICY||!["en","es-MX"].includes(input.policy_language)||!["guest","account"].includes(input.mode))return safeErr("Explicit test-only consent and current policy required.");
   const isUuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
   if(!isUuid(input.order_id)||!isUuid(input.tester_id)||(input.mode==="account"&&input.user_id!==input.tester_id)||(input.mode==="guest"&&input.user_id!=null))return safeErr("Unique staging order ID and verified tester required.");
   if(!stripeReady()||!shippoReady())return safeErr("Test providers required.",503);
   const rpc=async(name,body)=>{const r=await fetch(STAGE+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});if(!r.ok)fail();return r.status===204?null:r.json();};
   const attempt=await rpc("staging_checkout_attempt_begin",{p_id:input.order_id,p_actor:input.tester_id,p_mode:input.mode,p_policy:POLICY,p_language:input.policy_language});
   const order=attempt.id;
   if(!isUuid(order))fail();
   if(attempt.state==="terminal")return reply({test_only:true,order_id:order,state:"terminal"});
   if(!attempt.created){
    if(attempt.state!=="ready"||!/^cs_test_[A-Za-z0-9_]+$/.test(attempt.session_id||"")||attempt.bound_session!==attempt.session_id||attempt.hold_session!==attempt.session_id||typeof attempt.checkout_params!=="string")return safeErr("Checkout requires reconciliation; do not start a new attempt.",409);
    const saved=new URLSearchParams(attempt.checkout_params);
    const session=await stripe("checkout/sessions/"+encodeURIComponent(attempt.session_id));
    if(session.id!==attempt.session_id||!matchesLinkedSession(session,saved,order))return safeErr("Checkout verification requires reconciliation.",409);
    if(session.status==="open"&&session.payment_status==="unpaid"&&attempt.order_status==="pending"&&attempt.hold_state==="reserved"&&validLinkedUrl(session))return reply({test_only:true,order_id:order,state:"ready",mode:input.mode,session_id:session.id,checkout_url:session.url,total_cents:session.amount_total});
    if(((session.status==="complete"&&session.payment_status==="paid"&&["paid","refunded"].includes(attempt.order_status)&&attempt.hold_state==="deducted")||(session.status==="expired"&&session.payment_status==="unpaid"&&attempt.order_status==="expired"&&attempt.hold_state==="released"))&&await rpc("staging_checkout_attempt_terminal",{p_id:order,p_session:session.id})===true)return reply({test_only:true,order_id:order,state:"terminal"});
    return safeErr("Checkout is pending settlement or requires reconciliation; do not start a new attempt.",409);
   }
   if(!isUuid(attempt.preflight_token))fail();
   let p,rate;
   try{
    p=await product(service);rate=(await quote(true))[0];
    if(!rate||!/^[a-f0-9]{32}$/i.test(rate.rate_id||""))fail();
   }catch{
    if(await rpc("staging_checkout_attempt_preflight_retry",{p_id:order,p_token:attempt.preflight_token})!==true)return safeErr("Checkout requires reconciliation; do not start a new attempt.",409);
    return reply({test_only:true,order_id:order,state:"retryable"});
   }
   const reserved=await rpc("staging_checkout_attempt_reserve",{p_order:order,p_token:attempt.preflight_token,p_user:input.mode==="account"?input.user_id:null,p_shipping:rate.cents,p_policy:POLICY,p_ack:true,p_language:input.policy_language});
   if(reserved.order_id!==order||reserved.subtotal_cents!==p.cents||reserved.shipping_cents!==rate.cents||reserved.total_cents!==p.cents+rate.cents)fail();
   const body=new URLSearchParams({mode:"payment","allowed_payment_method_types[0]":"card",success_url:PREVIEW+"/?test_checkout_return=1",cancel_url:PREVIEW+"/?test_checkout_cancelled=1",customer_email:"cope-test-guest@example.com",client_reference_id:order,"metadata[staging_harness]":"linked-test-v2","metadata[staging_order_id]":order,"metadata[policy_version]":POLICY,"metadata[policy_language]":input.policy_language,"metadata[shipping_service]":rate.provider+" "+rate.service,"line_items[0][price_data][currency]":"usd","line_items[0][price_data][product_data][name]":"STAGING TEST ONLY — "+p.name,"line_items[0][price_data][unit_amount]":String(p.cents),"line_items[0][quantity]":"1","shipping_options[0][shipping_rate_data][type]":"fixed_amount","shipping_options[0][shipping_rate_data][display_name]":"TEST "+rate.provider+" "+rate.service,"shipping_options[0][shipping_rate_data][fixed_amount][currency]":"usd","shipping_options[0][shipping_rate_data][fixed_amount][amount]":String(rate.cents)});
   try{
    if(input.automatic_mail_test===true){
     if(await rpc("staging_auto_mail_enable",{p_order:order})!==true)fail();
     body.set("metadata[staging_auto_mail]","true");
     body.set("metadata[staging_paid_rate_id]",rate.rate_id);
    }
    if(await rpc("staging_checkout_attempt_snapshot",{p_id:order,p_token:attempt.preflight_token,p_rate:rate.rate_id,p_cents:rate.cents,p_params:body.toString()})!==true)fail();
    const session=await stripe("checkout/sessions",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"staging-linked-v2-"+order},body});
    if(!matchesLinkedSession(session,body,order)||session.status!=="open"||session.payment_status!=="unpaid"||!validLinkedUrl(session)||session.amount_subtotal!==p.cents||session.amount_total!==reserved.total_cents)fail();
    if(await rpc("staging_checkout_attempt_bind",{p_id:order,p_session:session.id})!==true)fail();
    return reply({test_only:true,order_id:order,state:"ready",mode:input.mode,session_id:session.id,checkout_url:session.url,total_cents:reserved.total_cents,available_pieces:reserved.available_pieces,notice:"Isolated synthetic inventory only. Signed webhook required for settlement."});
   }catch{return reply({error:"Checkout create/bind requires reconciliation; hold intentionally retained.",order_id:order},503);}
  }
  if(input.action==="checkout-reconcile-linked"){
   if(input.confirm_test_only!==true||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.order_id||"")||!/^cs_test_[A-Za-z0-9_]+$/.test(input.session_id||""))return safeErr("Explicit staging order and test session required.");
   const rpc=async(name,body)=>{const r=await fetch(STAGE+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});if(!r.ok)fail();return r.json();};
   const a=await rpc("staging_checkout_attempt_lookup",{p_id:input.order_id});
   if(!a||a.state!=="creating"||a.order_status!=="pending"||a.hold_state!=="reserved"||typeof a.checkout_params!=="string"||(a.bound_session&&a.bound_session!==input.session_id)||(a.hold_session&&a.hold_session!==input.session_id))return safeErr("Attempt requires manual reconciliation.",409);
   const session=await stripe("checkout/sessions/"+encodeURIComponent(input.session_id));
   if(session.id!==input.session_id||!matchesLinkedSession(session,new URLSearchParams(a.checkout_params),input.order_id)||session.status!=="open"||session.payment_status!=="unpaid"||!validLinkedUrl(session))return safeErr("Only the matching open unpaid test session can be reconciled automatically.",409);
   if(await rpc("staging_checkout_attempt_bind",{p_id:input.order_id,p_session:session.id})!==true)fail();
   return reply({test_only:true,order_id:input.order_id,state:"ready"});
  }
  if(input.action==="checkout-expire-linked"){
   if(input.confirm_test_only!==true||typeof input.session_id!=="string"||!/^cs_test_[A-Za-z0-9_]+$/.test(input.session_id))return safeErr("Explicit test-only expiration required.");
   const id=encodeURIComponent(input.session_id),s=await stripe("checkout/sessions/"+id);
   if(s.metadata?.staging_harness!=="linked-test-v2"||s.status!=="open"||s.payment_status!=="unpaid")return safeErr("Only an open unpaid linked test checkout may be expired.",409);
   const expired=await stripe("checkout/sessions/"+id+"/expire",{method:"POST"});
   if(expired.id!==s.id||expired.status!=="expired"||expired.payment_status!=="unpaid")fail();
   return reply({test_only:true,provider_expired:true,notice:"Stripe expiry confirmed; wait for signed webhook to release reservation."});
  }
  if(input.action==="checkout-create"){
   if(input.policy_acknowledged!==true||input.policy_version!==POLICY||!["en","es-MX"].includes(input.policy_language)||input.mode!=="guest")return safeErr("Guest test requires current policy acknowledgment.");
   if(!stripeReady()||!shippoReady())return safeErr("Both test credentials are required.",503);
   const p=await product(service),rates=await quote(),rate=rates[0];if(!rate)return safeErr("No eligible test shipping rate.",503);
   const testId=crypto.randomUUID();
   const body=new URLSearchParams({mode:"payment",success_url:PREVIEW+"/?test_checkout_return=1",cancel_url:PREVIEW+"/?test_checkout_cancelled=1",customer_email:"cope-test-guest@example.com",client_reference_id:testId,"metadata[staging_harness]":"guest-test-v1","metadata[policy_version]":POLICY,"metadata[policy_language]":input.policy_language,"metadata[shipping_service]":rate.provider+" "+rate.service,"line_items[0][price_data][currency]":"usd","line_items[0][price_data][product_data][name]":"TEST ONLY — "+p.name,"line_items[0][price_data][unit_amount]":String(p.cents),"line_items[0][quantity]":"1","shipping_options[0][shipping_rate_data][type]":"fixed_amount","shipping_options[0][shipping_rate_data][display_name]":"TEST "+rate.provider+" "+rate.service,"shipping_options[0][shipping_rate_data][fixed_amount][currency]":"usd","shipping_options[0][shipping_rate_data][fixed_amount][amount]":String(rate.cents)});
   const session=await stripe("checkout/sessions",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"staging-probe-"+testId},body});
   if(typeof session.id!=="string"||!session.id.startsWith("cs_test_")||typeof session.url!=="string"||new URL(session.url).origin!=="https://checkout.stripe.com"||session.amount_subtotal!==p.cents||session.amount_total!==p.cents+rate.cents)fail();
   return reply({test_only:true,guest:true,session_id:session.id,checkout_url:session.url,product_cents:p.cents,shipping_cents:rate.cents,total_cents:session.amount_total,policy_version:POLICY,notice:"No tax, packing algorithm, live inventory or webhook tested; no live charge or label."});
  }
  if(input.action==="checkout-verify"){
   if(typeof input.session_id!=="string"||!/^cs_test_[A-Za-z0-9_]+$/.test(input.session_id))return safeErr("Test session ID required.");
   const session=await stripe("checkout/sessions/"+encodeURIComponent(input.session_id));
   if(!["guest-test-v1","linked-test-v2"].includes(session.metadata?.staging_harness)||session.metadata?.policy_version!==POLICY||session.currency!=="usd"||session.amount_total!==session.amount_subtotal+session.total_details?.amount_shipping)fail();
   return reply({test_only:true,session_id:session.id,paid:session.payment_status==="paid"&&session.status==="complete",status:session.status,subtotal_cents:session.amount_subtotal,shipping_cents:session.total_details.amount_shipping,total_cents:session.amount_total,policy_version:session.metadata.policy_version,policy_language:session.metadata.policy_language,notice:"Manual provider verification only; signed webhook integration still required."});
  }
  return safeErr("Unknown test action.");
 }catch{return safeErr("Test provider request failed. Verify test keys, rate availability, and provider permissions; no secret values are returned.",502);}
});