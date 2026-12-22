// Staging-only, private, no charges, postage, database writes or purchase emails.
import {planParcels,combineParcelRates,carrierParcel} from "./parcel-plan.js";
import {buildQuotedCustomer,buildLockedSession,sameQuoteAddress} from "./locked-checkout.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co",ORIGIN="https://staging-preview.copes-supply-company.pages.dev";
const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const same=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
const blade="sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting";
const cases={
 tn:{items:[{sku:"jp-100",quantity:2},{sku:blade,quantity:1}],address:{name:"STAGING TEST ONLY",line1:"200 4th Ave N",line2:"",city:"Nashville",state:"TN",postal_code:"37219",country:"US"},carrier:"USPS"},
 interstate:{items:[{sku:"jp-300",quantity:1},{sku:"jp-200",quantity:1},{sku:blade,quantity:1}],address:{name:"STAGING TEST ONLY",line1:"1 Dr Carlton B Goodlett Pl",line2:"",city:"San Francisco",state:"CA",postal_code:"94102",country:"US"},carrier:"UPS"}};
function price(requested,products,stock){
 const items=[];const seen=new Set();let pieces=0,jointSubtotal=0,otherSubtotal=0;
 for(const item of requested){
  if(typeof item?.sku!=="string"||seen.has(item.sku)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>100000)return out({error:"Invalid cart quantity"},400);
  seen.add(item.sku);const p=products.find((x)=>x.sku===item.sku);if(!p)return out({error:"Product unavailable"},409);
  const joint=/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
  const match=(p.name+" "+p.sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||p.sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const bulk=joint&&(/^jp-500$/i.test(p.sku)?500:/minimum purchase of 1000/i.test(p.name)?1000:0);
  const pack=bulk||(joint&&match?Number(match[1]):0);
  if(joint&&!pack)return out({error:"Custom quote item cannot be checked out"},400);
  const cents=bulk?bulk*(bulk===1000?9:10):Math.round(Number(p.price)*100);
  if(!Number.isSafeInteger(cents)||cents<=0||(!pack&&item.quantity>p.stock_quantity))return out({error:"Invalid price or insufficient stock"},409);
  const q=item.quantity;pieces+=pack*q;if(pack)jointSubtotal+=cents*q;else otherSubtotal+=cents*q;
  items.push({sku:p.sku,name:bulk?bulk+"-piece bulk joint protectors":p.name,quantity:q,pieces_per_pack:pack,unit_cents:cents});
 }
 if(pieces>stock)return out({error:"Not enough protectors in shared stock"},409);
 const rate=pieces>=1000?9:pieces>=500?10:0;
 const savings=rate?Math.max(0,jointSubtotal-pieces*rate):0;
 const subtotal=jointSubtotal+otherSubtotal-savings;
 if(!Number.isSafeInteger(subtotal)||subtotal<50||subtotal>99999999)return out({error:"Cart total outside limits"},400);

const fingerprint=JSON.stringify(items.map(i=>[i.sku,i.quantity,i.pieces_per_pack,i.unit_cents]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
 return {items,pieces,rate,jointSubtotal,savings,subtotal,fingerprint};
}
export async function handle(req,env,fetcher=fetch){
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";let modern="";try{modern=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}").default||""}catch{}
 if(req.method!=="POST"||env("SUPABASE_URL")!==STAGE||!service||!(same(req.headers.get("authorization")||"","Bearer "+service)||modern.startsWith("sb_secret_")&&same(req.headers.get("apikey")||"",modern)))return out({error:"Not allowed"},403);
 const shippo=env("SHIPPO_TEST_API_KEY")||"",stripe=env("STRIPE_TEST_SECRET_KEY")||"";
 if(!/^shippo_test_/.test(shippo)||!/^(sk|rk)_test_/.test(stripe))return out({error:"Test credentials required"},503);
 let input;try{input=JSON.parse(await req.text())}catch{return out({error:"Invalid request"},400)}
 if(input.confirm_test_only!==true||!Object.hasOwn(cases,input.case)||Object.keys(input).some(k=>!["case","confirm_test_only"].includes(k)))return out({error:"Explicit case required"},400);
 const c=cases[input.case];let session=null,orderId=crypto.randomUUID();
 const call=async(path,form=null)=>{const r=await fetcher("https://api.stripe.com/v1/"+path,{method:form?"POST":"GET",headers:{Authorization:"Bearer "+stripe,...(form?{"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"cope-locked-diagnostic-"+orderId+"-"+path.split("/").at(-1)}:{})},...(form?{body:form.toString()}:{}),signal:AbortSignal.timeout(17000)});const data=await r.json();if(!r.ok){const param=String(data.error?.param||"").replace(/[^a-zA-Z0-9_\[\].]/g,"").slice(0,90),code=String(data.error?.code||data.error?.type||"").replace(/[^a-zA-Z0-9_]/g,"").slice(0,60);throw Error("Stripe "+r.status+" "+code+" "+param)}return data};
 const read=async path=>{const r=await fetcher(STAGE+"/rest/v1/"+path,{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error("Database read");return r.json()};
 try{
 const [products,boxes,settings,reg]=await Promise.all([read("products?active=eq.true&out_of_stock=eq.false&select=sku,name,category,description,price,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz"),read("shipping_boxes?select=*"),call("tax/settings"),call("tax/registrations?status=active&limit=100")]);
 if(settings.livemode!==false||settings.status!=="active"||reg.has_more||!Array.isArray(reg.data)||reg.data.some(r=>r.livemode!==false||r.status!=="active"))throw Error("Tax settings not confirmed");
 const q=price(c.items,products.map(x=>({...x,stock_quantity:100})),10000);
 if(q instanceof Response)return q;
 const parcels=planParcels(q.items,products,boxes);
 const sender={name:"STAGING TEST",street1:"104 E Main St",city:"Smithville",state:"TN",zip:"37166",country:"US"};
 const address=c.address, destination={name:address.name,street1:address.line1,city:address.city,state:address.state,zip:address.postal_code,country:"US"};
 const lists=await Promise.all(parcels.map(async parcel=>{const r=await fetcher("https://api.goshippo.com/shipments/",{method:"POST",headers:{Authorization:"ShippoToken "+shippo,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({address_from:sender,address_to:destination,parcels:[carrierParcel(parcel)],async:false}),signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error("Test quote failure");const s=await r.json();if(s.test!==true||!Array.isArray(s.rates))throw Error("Mode mismatch");return s.rates}));
 const rates=combineParcelRates(lists,true);const selected=rates.find(r=>r.carrier===c.carrier);if(!selected)throw Error("Selected carrier unavailable");
 const customer=await call("customers",buildQuotedCustomer(address,orderId,null));
 if(customer.livemode!==false||!sameQuoteAddress(customer.shipping?.address,address)||customer.metadata?.cope_order_id!==orderId)throw Error("Saved shipping address mismatch");
 const f=buildLockedSession({...q,origin:ORIGIN,orderId,customer:customer.id,shippingCents:selected.cents,shippingService:selected.carrier+" "+selected.service,expiry:Math.floor(Date.now()/1000)+35*60,test:true});
 session=await call("checkout/sessions",f);
 if(session.livemode!==false||session.customer!==customer.id||session.metadata?.test_only!=="true"||session.metadata?.cope_address_locked!=="true"||session.shipping_address_collection!==null||session.amount_subtotal!==q.subtotal||session.total_details?.amount_shipping!==selected.cents||session.automatic_tax?.enabled!==true)throw Error("Checkout session mismatch");
 const tax=session.total_details?.amount_tax, total=session.amount_total;
 if(!Number.isSafeInteger(tax)||tax<0||total!==q.subtotal+selected.cents+tax)throw Error("Tax totals mismatch");
 const result={case:input.case,test_only:true,items:q.items.map(i=>({name:i.name,quantity:i.quantity,unit_cents:i.unit_cents})),pieces:q.pieces,savings_cents:q.savings,subtotal_cents:q.subtotal,shipping_cents:selected.cents,carrier:selected.carrier,parcel_count:parcels.length,parcel_cents:selected.parcel_rates.map(p=>p.cents),tax_cents:tax,total_cents:total,tax_status:session.automatic_tax.status,active_states:reg.data.map(x=>x.country_options?.us?.state||x.country),address_locked:true,registration_changed:false,payment_processed:false,no_database_writes:true};
 const expired=await call("checkout/sessions/"+encodeURIComponent(session.id)+"/expire",new URLSearchParams());
 if(expired.status!=="expired"||expired.payment_status==="paid")throw Error("Test expiry not verified");
 return out({...result,session_expired:true});
 }catch(e){if(session?.livemode===false&&session.id?.startsWith("cs_test_")&&session.status!=="expired"){try{await call("checkout/sessions/"+encodeURIComponent(session.id)+"/expire",new URLSearchParams())}catch{}}return out({error:String(e.message).slice(0,180),test_only:true,payment_processed:false,notice:"No URL issued; if a sandbox session was created it expires automatically."},502);}
}
if(typeof Deno!=="undefined")Deno.serve(req=>handle(req,k=>Deno.env.get(k)));
