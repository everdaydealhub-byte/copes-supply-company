// Isolated sandbox tax diagnostics: no live requests, registrations, tax settings changes, payment or shipping transactions.
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const env=k=>Deno.env.get(k)||"";
const same=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async req=>{
 const service=env("SUPABASE_SERVICE_ROLE_KEY");let modern="";try{modern=JSON.parse(env("SUPABASE_SECRET_KEYS")).default||""}catch{}
 if(env("SUPABASE_URL")!==STAGE||req.method!=="POST"||!((service&&same(req.headers.get("authorization")||"","Bearer "+service))||(modern.startsWith("sb_secret_")&&same(req.headers.get("apikey")||"",modern))))return out({error:"Not allowed."},403);
 let input;try{const raw=await req.text();if(raw.length>300)return out({error:"Invalid request."},400);input=JSON.parse(raw)}catch{return out({error:"Invalid request."},400)}
 if(!["status","calculate"].includes(input.action)||input.confirm_test_only!==true||Object.keys(input).some(k=>!["action","confirm_test_only"].includes(k)))return out({error:"Only explicit sandbox diagnostics permitted."},400);
 const key=env("STRIPE_TEST_SECRET_KEY");if(!/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(key))return out({error:"Stripe sandbox credential required."},503);
 const call=async(path,body)=>{const r=await fetch("https://api.stripe.com/v1/"+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+key,...(body?{"Content-Type":"application/x-www-form-urlencoded"}:{})},...(body?{body}:{}),signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error("provider rejected");return r.json()};
 try{
  const settings=await call("tax/settings");if(settings.livemode!==false||settings.object!=="tax.settings")return out({error:"Sandbox tax settings not confirmed."},409);
  const reg=await call("tax/registrations?status=active&limit=100");if(reg.object!=="list"||!Array.isArray(reg.data)||reg.data.some(r=>r.livemode!==false||r.status!=="active"))return out({error:"Sandbox registrations not confirmed."},409);
  const code=settings.defaults?.tax_code,summary={test_only:true,settings_status:settings.status,head_office_country:settings.head_office?.address?.country??null,head_office_state:settings.head_office?.address?.state??null,preset_tax_code:typeof code==="string"?code:null,default_tax_behavior:settings.defaults?.tax_behavior??null,active_registrations:reg.data.map(r=>({country:r.country,state:r.country_options?.us?.state??null})),registrations_more:reg.has_more===true};
  if(input.action==="status")return out(summary);
  if(settings.status!=="active"||typeof code!=="string"||!/^txcd_[0-9]+$/.test(code))return out({...summary,error:"Sandbox tax settings or preset classification incomplete. No calculation requested."},409);
  // Public city-hall address used solely as a synthetic destination; not an order or shipment.
  const form=new URLSearchParams({currency:"usd","customer_details[address][line1]":"104 E Main St","customer_details[address][city]":"Smithville","customer_details[address][state]":"TN","customer_details[address][postal_code]":"37166","customer_details[address][country]":"US","customer_details[address_source]":"shipping","line_items[0][amount]":"1299","line_items[0][reference]":"COPE TEST ONLY JP-100","line_items[0][tax_behavior]":"exclusive","line_items[0][tax_code]":code,"shipping_cost[amount]":"656","shipping_cost[tax_behavior]":"exclusive","expand[0]":"line_items"});
  const c=await call("tax/calculations",form);
  if(c.livemode!==false||c.currency!=="usd"||c.object!=="tax.calculation"||!Number.isSafeInteger(c.amount_total)||!Number.isSafeInteger(c.tax_amount_exclusive)||c.amount_total!==1955+c.tax_amount_exclusive||!Array.isArray(c.tax_breakdown))return out({error:"Sandbox tax response did not reconcile."},409);
  return out({...summary,test_destination:"Smithville, TN 37166 (public test fixture)",merchandise_cents:1299,shipping_cents:656,tax_cents:c.tax_amount_exclusive,total_cents:c.amount_total,breakdown:c.tax_breakdown.map(x=>({amount:x.amount,taxability_reason:x.taxability_reason,taxable_amount:x.taxable_amount,state:x.tax_rate_details?.state,percentage:x.tax_rate_details?.percentage_decimal})),notice:"Calculation only; no payment, registration, tax transaction or live fee."});
 }catch{return out({error:"Sandbox tax API call unavailable; inspect Stripe sandbox permissions/configuration."},502)}
});