// Invited staging quote construction. Called only after the controller verifies
// the confirmed invited actor; no public endpoint or live provider credential.
import {planParcels,combineParcelRates,carrierParcel} from "../staging-locked-checkout/parcel-plan.js";

const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const destinations={
 tn:{name:"STAGING TEST ONLY",line1:"200 4th Ave N",line2:"",city:"Nashville",state:"TN",postal_code:"37219",country:"US"},
 interstate:{name:"STAGING TEST ONLY",line1:"1 Dr Carlton B Goodlett Pl",line2:"",city:"San Francisco",state:"CA",postal_code:"94102",country:"US"},
};
const sender={name:"STAGING TEST",street1:"104 E Main St",city:"Smithville",state:"TN",zip:"37166",country:"US"};
export class QuoteError extends Error {
 constructor(message,status=400){super(message);this.status=status;}
}
export function priceMixedCart(requested,products){
 if(!Array.isArray(requested)||requested.length<1||requested.length>40)throw new QuoteError("Add up to 40 different products to the cart.");
 const items=[],seen=new Set();let pieces=0,subtotal=0;
 for(const line of requested){
  if(typeof line?.sku!=="string"||!line.sku||line.sku.length>240||seen.has(line.sku)||!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>100000)throw new QuoteError("Invalid cart quantity or SKU.");
  seen.add(line.sku);
  const candidates=products.filter(p=>p.sku===line.sku);
  if(candidates.length!==1)throw new QuoteError("Product unavailable.",409);
  const p=candidates[0],joint=/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
  const match=(p.name+" "+p.sku).match(/\b(50|100|150|200|300)[ -]*pack\b/i)||p.sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
  const pack=!joint?0:/^jp-500$/i.test(p.sku)?500:(/^jp[-_ ]*1000$/i.test(p.sku)||/minimum purchase of 1000/i.test(p.name))?1000:match?Number(match[1]):-1;
  const cents=Math.round(Number(p.price)*100);
  if(pack<0||!Number.isSafeInteger(cents)||cents<1||(!pack&&(!Number.isSafeInteger(p.stock_quantity)||p.stock_quantity<line.quantity)))throw new QuoteError("Invalid price, quote-only product or insufficient stock.",409);
  const quantity=line.quantity;pieces+=pack*quantity;subtotal+=cents*quantity;
  items.push({sku:p.sku,name:p.name,quantity,pieces_per_pack:pack,unit_cents:cents});
 }
 if(!Number.isSafeInteger(subtotal)||subtotal<50||subtotal>99999999||pieces>1000000)throw new QuoteError("Cart exceeds automatic checkout limits.");
 const fingerprint=JSON.stringify(items.map(i=>[i.sku,i.quantity,i.pieces_per_pack,i.unit_cents]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
 if(fingerprint.length>16000)throw new QuoteError("Cart too large.");
 return {items,pieces,subtotal,fingerprint};
}
export async function createMixedQuote(input,actor,env,fetcher=fetch){
 if(env("SUPABASE_URL")!==STAGE||env("STAGING_MIXED_CHECKOUT_ENABLED")!=="true"||!UUID.test(actor||""))throw new QuoteError("Mixed staging checkout is not enabled.",503);
 if(input.confirm_test_only!==true||!Object.hasOwn(destinations,input.destination))throw new QuoteError("Select a synthetic test destination and confirm sandbox testing.");
 // Never accept caller-supplied addresses, prices, rates, stock or parcel dimensions.
 if(Object.keys(input).some(k=>!["action","destination","confirm_test_only","items"].includes(k)))throw new QuoteError("Unexpected quote fields.");
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"",shippo=(env("SHIPPO_TEST_API_KEY")||"").trim();
 if(!service||!/^shippo_test_[A-Za-z0-9_-]+$/.test(shippo))throw new QuoteError("Test shipping is unavailable.",503);
 const headers={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
 const read=async path=>{
  const r=await fetcher(STAGE+"/rest/v1/"+path,{headers,signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw new QuoteError("Staging catalog unavailable.",503);
  const records=await r.json();if(!Array.isArray(records))throw new QuoteError("Staging catalog unavailable.",503);return records;
 };
 const [products,boxes]=await Promise.all([
  read("products?active=eq.true&out_of_stock=eq.false&select=sku,name,category,description,price,stock_quantity,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz"),
  read("shipping_boxes?select=*")
 ]);
 const cart=priceMixedCart(input.items,products);
 let parcels;try{parcels=planParcels(cart.items,products,boxes);}catch{throw new QuoteError("Shipping measurements or automatic parcel limits require a manual quote.",409);}
 const address=destinations[input.destination];
 const lists=await Promise.all(parcels.map(async parcel=>{
  const r=await fetcher("https://api.goshippo.com/shipments/",{method:"POST",headers:{Authorization:"ShippoToken "+shippo,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({address_from:sender,address_to:{name:address.name,street1:address.line1,street2:address.line2,city:address.city,state:address.state,zip:address.postal_code,country:"US"},parcels:[carrierParcel(parcel)],async:false}),signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw new QuoteError("Test carrier quote unavailable.",502);
  const data=await r.json();if(data.test!==true||!Array.isArray(data.rates))throw new QuoteError("Test carrier mode could not be verified.",502);
  return data.rates;
 }));
 const rates=combineParcelRates(lists,true,50000).slice(0,50);
 if(!rates.length)throw new QuoteError("No matching UPS or USPS test service for all parcels.",409);
 const id=crypto.randomUUID();
 const saved=await fetcher(STAGE+"/rest/v1/rpc/staging_mixed_save_quote",{method:"POST",headers,body:JSON.stringify({p_id:id,p_actor:actor,p_fingerprint:cart.fingerprint,p_address:address,p_items:cart.items,p_parcels:parcels,p_rates:rates}),signal:AbortSignal.timeout(8000)});
 if(!saved.ok)throw new QuoteError("Could not save the staging quote.",503);
 return {test_only:true,quote_id:id,cart_fingerprint:cart.fingerprint,subtotal_cents:cart.subtotal,parcel_count:parcels.length,items:cart.items.map(({sku,quantity,unit_cents})=>({sku,quantity,unit_cents})),rates:rates.map(({carrier,service,cents,rate_id})=>({carrier,service,cents,rate_id}))};
}
