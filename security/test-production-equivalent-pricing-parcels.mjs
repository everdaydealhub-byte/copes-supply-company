// Run: node security/test-production-equivalent-pricing-parcels.mjs
// Read-only offline tests against exact checked-in main-derived source; no network, Supabase or provider calls.
export function runChecks(checkoutSource, shippingSource, plannerSource, operationsPlannerSource) {
 let count=0;
 const assert=(condition,message)=>{if(!condition)throw new Error(message);count++};
 const same=(actual,expected,message)=>assert(JSON.stringify(actual)===JSON.stringify(expected),message+"; got "+JSON.stringify(actual)+", expected "+JSON.stringify(expected));
 const throws=(fn,message)=>{let failed=false;try{fn()}catch{failed=true}assert(failed,message)};
 // The backend currently contains identical calculation blocks in each endpoint.
 const extract=(source)=>{
   const m=source.match(/const items:any\[\]=\[\];[\s\S]*?const fingerprint=JSON\.stringify\(items\.map[^\n]+\);/);
   if(!m)throw new Error("Pricing source changed; manual review required.");
   return m[0].replace(/const items:any\[\]/,"const items").replace(/\(x:any\)/g,"(x)");
 };
 const pricing=(src)=>new Function("requested","products","stock","out",extract(src)+"\nreturn {items,pieces,subtotal,savings,rate,fingerprint};");
 same(extract(checkoutSource),extract(shippingSource),"Checkout and shipping use identical catalog/pricing calculations");
 same(plannerSource,operationsPlannerSource,"Shipping quote and order operations use identical parcel planner");
 const cb=pricing(checkoutSource),sb=pricing(shippingSource);
 const sizes=[50,100,150,200,300,500,1000],prices=[7.99,12.99,17.99,22.93,29.99,.1,89.99],dims=[[12,3,2],[12,4,2.5],[12,5,3],[12,5,3.75],[12,6,3],[9,10,4],[13,9,5]],sku50="jp- 50",sku1000="jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99";
 const products=sizes.map((pieces,i)=>({sku:pieces===50?sku50:pieces===1000?sku1000:"jp-"+pieces,name:pieces===1000?"joint protectors – Minimum purchase of 1000 pieces":pieces===500?"Bulk concrete joint protectors – Minimum purchase of 500 pieces":"Joint Protectors "+pieces+" pack",category:"joint protectors",description:"Synthetic test item",price:prices[i],stock_quantity:1000,box_length_in:dims[i][0],box_width_in:dims[i][1],box_height_in:dims[i][2],packed_weight_oz:(i+1)*12,bagged_weight_oz:(i+1)*10}));
 products.push({sku:"fixture-saw",name:"Chop saw blade",category:"chop saw blade",description:"Synthetic",price:9.99,stock_quantity:4,box_length_in:10,box_width_in:10,box_height_in:1,packed_weight_oz:16});
 const out=(error,status)=>({status,error});
 const get=(requested,stock=10000)=>{const a=cb(requested,products,stock,out),b=sb(requested,products,stock,out);same(a,b,"Two backend pricing results match");return a};
 for(let i=0;i<sizes.length;i++){let q=get([{sku:products[i].sku,quantity:1}]);same(q.pieces,sizes[i],"Selected pack count "+sizes[i]);same(q.subtotal,[799,1299,1799,2293,2999,5000,9000][i],"Selected pack price "+sizes[i]);}
 let q=get([{sku:"jp-300",quantity:1},{sku:"jp-200",quantity:1}]);same([q.pieces,q.subtotal,q.savings,q.rate],[500,5000,292,10],"Combined threshold 500 pack discount");
 q=get([{sku:"jp-500",quantity:2}]);same([q.pieces,q.subtotal,q.savings,q.rate],[1000,9000,1000,9],"Combined threshold 1000 pack discount");
 q=get([{sku:"jp-300",quantity:1},{sku:"jp-150",quantity:1}]);same([q.pieces,q.subtotal,q.rate],[450,4798,0],"Below 500 no bulk discount");
 q=get([{sku:"jp-500",quantity:1},{sku:"fixture-saw",quantity:2}]);same([q.pieces,q.subtotal,q.rate],[500,6998,10],"Mixed SKU applies discount to protectors only");
 const f=get([{sku:"fixture-saw",quantity:2},{sku:"jp-500",quantity:1}]);same(f.fingerprint,q.fingerprint,"Quote fingerprint independent of item ordering");
 same(get([{sku:"jp-500",quantity:1}],499).status,409,"Stock limit blocks cart");
 same(get([{sku:"jp-100",quantity:1},{sku:"jp-100",quantity:1}]).status,400,"Duplicate SKU rejected");
 same(get([{sku:"jp-100",quantity:1.1}]).status,400,"Fractional quantity rejected");
 same(get([{sku:"fixture-saw",quantity:5}]).status,409,"Individual stock limit enforced");
 same(get([{sku:"unknown",quantity:1}]).status,409,"Unknown SKU rejected");
 const planner=new Function("crypto",plannerSource.replace(/export (const|function) /g,"$1 ")+"\nreturn {planParcels,combineParcelRates,carrierParcel,orderDelivery};")({randomUUID:()=> "synthetic-test-id"});
 const {planParcels,combineParcelRates,carrierParcel,orderDelivery}=planner;
 for(let i=0;i<sizes.length;i++){const a=planParcels([{sku:products[i].sku,pieces_per_pack:sizes[i],quantity:1}],products,[]);same(a.length,1,"Single measured pack has one parcel");same([a[0].length,a[0].width,a[0].height],[...dims[i]].sort((x,y)=>y-x).map(v=>Math.ceil(v*10)/10),"Measured fixture size "+sizes[i]);}
 const box={id:"fixture-box",length_in:14,width_in:12,height_in:10,inner_length_in:13,inner_width_in:11,inner_height_in:9,max_packed_oz:500,empty_oz:8,protector_capacity:1000};
 const packed=planParcels([{sku:"jp-100",pieces_per_pack:100,quantity:5}],products,[box]);same(packed,[{length:14,width:12,height:10,weight_oz:108,box_id:"fixture-box"}],"Pack-size consolidation honors box weight");
 const separate=planParcels([{sku:"jp-100",pieces_per_pack:100,quantity:2}],products,[]);same(separate.length,2,"No measured combined box: separate parcels");
 same(carrierParcel(separate[0]),{length:"12",width:"4",height:"2.5",weight:"24",distance_unit:"in",mass_unit:"oz"},"Shippo payload units correct");
 throws(()=>planParcels([{sku:"jp-100",pieces_per_pack:100,quantity:9}],products,[]),"More than eight parcels routes to manual quote");
 throws(()=>planParcels([{sku:"jp-100",pieces_per_pack:100,quantity:1}],products.map(x=>x.sku==="jp-100"?{...x,packed_weight_oz:null}:x),[]),"Missing weight routes to manual quote");
 const rate=(provider,token,amount,id,test=true)=>({provider,servicelevel:{name:token,token},amount,object_id:id.repeat(32),currency:"USD",test});
 const rates=combineParcelRates([[rate("UPS","ground","6.56","a"),rate("USPS","ground","7.00","b"),rate("UPS","ground","7.00","f"),rate("UPS","air","1.00","c",false)],[rate("UPS","ground","8.13","d"),rate("USPS","priority","8.90","e")]],true);
 same(rates.map(x=>[x.carrier,x.service,x.cents,x.parcel_rates.length]),[["UPS","ground",1469,2]],"Only sandbox same carrier/service on every parcel at correct combined amount");
 same(combineParcelRates([[rate("UPS","ground","6.00","a",false)]],true),[],"Reject live rates from sandbox quote");
 same(orderDelivery([{status:"DELIVERED",status_date:"2026-12-21T12:00:00Z"},{status:"TRANSIT"}],"2026-12-20T12:00:00Z",Date.parse("2026-12-21T16:00:00Z")),null,"All parcels must be delivered before review clock");
 return {passed:count};
}

import { readFileSync } from "node:fs";
const read=(p)=>readFileSync(new URL("../"+p,import.meta.url),"utf-8");
console.log(runChecks(read("supabase/functions/live-cart-checkout/index.ts"),read("supabase/functions/live-shipping-rates/index.ts"),read("supabase/functions/live-shipping-rates/parcel-plan.js"),read("supabase/functions/store-order-operations/parcel-plan.js")));
