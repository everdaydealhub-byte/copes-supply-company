import {planParcels,combineParcelRates,carrierParcel} from "./parcel-plan.js";
const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const same=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0};
const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const skus={50:"jp- 50",100:"jp-100",150:"jp-150",200:"jp-200",300:"jp-300",500:"jp-500",1000:"jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99",blade:"sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting"};
const cases={50:[[50,1]],100:[[100,1]],150:[[150,1]],200:[[200,1]],300:[[300,1]],500:[[500,1]],1000:[[1000,1]],blade:[["blade",1]],mixed:[[100,2],[300,1],["blade",1]],two500:[[500,2]],limit:[[100,9]]};
const addr=(street1,city,state,zip)=>({name:"STAGING TEST",phone:"4155550100",email:"cope-test-guest@example.com",street1,city,state,zip,country:"US"});
export async function handle(req,env,fetcher=fetch){
 const service=env("SUPABASE_SERVICE_ROLE_KEY")||"";let modern="";try{modern=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}").default||""}catch{}
 if(req.method!=="POST"||env("SUPABASE_URL")!==STAGE||!service||!(same(req.headers.get("authorization"),"Bearer "+service)||modern.startsWith("sb_secret_")&&same(req.headers.get("apikey"),modern)))return out({error:"Not allowed"},403);
 const key=env("SHIPPO_TEST_API_KEY")||"";if(!/^shippo_test_[A-Za-z0-9_-]+$/.test(key))return out({error:"Test key unavailable"},503);
 let input;try{input=JSON.parse(await req.text())}catch{return out({error:"Invalid request"},400)}
 if(input.confirm_test_only!==true||!Object.hasOwn(cases,input.case)||!["far","near"].includes(input.destination))return out({error:"Explicit test case required"},400);
 try{
 const headers={apikey:service,Authorization:"Bearer "+service};
 const read=async(path)=>{const res=await fetcher(STAGE+"/rest/v1/"+path,{headers,signal:AbortSignal.timeout(8000)});if(!res.ok)throw Error("Database read");return res.json()};
 const [products,boxes]=await Promise.all([read("products?select=sku,name,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz"),read("shipping_boxes?select=*")]);
 const items=cases[input.case].map(([pack,quantity])=>({sku:skus[pack],quantity,pieces_per_pack:pack==="blade"?0:Number(pack)}));
 let parcels;try{parcels=planParcels(items,products,boxes)}catch(e){return out({test_only:true,case:input.case,profiles:boxes.length,blocked:String(e.message),provider_called:false})}
 const origin=addr("104 E Main St","Smithville","TN","37166"),destination=input.destination==="far"?addr("965 Mission St.","San Francisco","CA","94105"):addr("200 4th Ave N","Nashville","TN","37219");
 const lists=await Promise.all(parcels.map(async parcel=>{
  const r=await fetcher("https://api.goshippo.com/shipments/",{method:"POST",headers:{Authorization:"ShippoToken "+key,"Content-Type":"application/json","SHIPPO-API-VERSION":"2018-02-08"},body:JSON.stringify({address_from:origin,address_to:destination,parcels:[carrierParcel(parcel)],async:false}),signal:AbortSignal.timeout(22000)});
  if(!r.ok)throw Error("Test quote failure");const s=await r.json();if(s.test!==true||!Array.isArray(s.rates))throw Error("Test mode not proven");return s.rates;
 }));
 const rates=combineParcelRates(lists,true);
 const cheapest=["UPS","USPS"].map(carrier=>rates.find(r=>r.carrier===carrier)).filter(Boolean).map(r=>({carrier:r.carrier,service:r.service,cents:r.cents,parcel_cents:r.parcel_rates.map(p=>p.cents),sum_correct:r.cents===r.parcel_rates.reduce((sum,p)=>sum+p.cents,0),under_cap_rejected:!combineParcelRates(lists,true,r.cents-1).some(x=>x.carrier===r.carrier&&x.service===r.service)}));
 return out({test_only:true,case:input.case,destination:input.destination,profiles:boxes.length,parcels,rates:cheapest,services_available:rates.length});
 }catch{return out({error:"Quote could not be verified; no rate or label committed"},502)}
}
if(typeof Deno!=="undefined")Deno.serve(req=>handle(req,k=>Deno.env.get(k)));