// Run: node security/test-production-equivalent-pricing-parcels.mjs
// Read-only offline tests against exact checked-in main-derived source; no network, Supabase or provider calls.
export function runChecks(checkoutSource, shippingSource, plannerSource, operationsPlannerSource, sandboxSource, stagingSource) {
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
 const pricing=(src)=>new Function("requested","products","stock","out",extract(src)+"\nreturn {items,pieces,subtotal,fingerprint};");
 same(extract(checkoutSource),extract(shippingSource),"Checkout and shipping use identical catalog/pricing calculations");
 same(plannerSource,operationsPlannerSource,"Shipping quote and order operations use identical parcel planner");
 const cb=pricing(checkoutSource),sb=pricing(shippingSource);
 const sizes=[50,100,150,200,300,500,1000],prices=[7.99,12.99,17.99,22.93,29.99,52.13,87.62],dims=[[12,3,2],[12,4,2.5],[12,5,3],[12,5,3.75],[12,6,3],[9,10,4],[13,9,5]],sku50="jp- 50",sku1000="jp- 1000";
 const products=sizes.map((pieces,i)=>({sku:pieces===50?sku50:pieces===1000?sku1000:"jp-"+pieces,name:pieces===1000?"1,000 joint protectors -$89.99 per pack":pieces===500?"Bulk concrete joint protectors – Minimum purchase of 500 pieces":"Joint Protectors "+pieces+" pack",category:"joint protectors",description:"Synthetic test item",price:prices[i],stock_quantity:1000,box_length_in:dims[i][0],box_width_in:dims[i][1],box_height_in:dims[i][2],packed_weight_oz:(i+1)*12,bagged_weight_oz:(i+1)*10}));
 products.push({sku:"fixture-saw",name:"Chop saw blade",category:"chop saw blade",description:"Synthetic",price:9.99,stock_quantity:4,box_length_in:10,box_width_in:10,box_height_in:1,packed_weight_oz:16});
 const out=(error,status)=>({status,error});
 const get=(requested,stock=10000)=>{const a=cb(requested,products,stock,out),b=sb(requested,products,stock,out);same(a,b,"Two backend pricing results match");return a};
 const otherPricing=source=>{
   const m=source.match(/const items(?:\:any\[\])?=\[\];[\s\S]*?if\(!Number\.isSafeInteger\(subtotal\)[^\n]+/);
   if(!m)throw Error("Sandbox or staging pricing changed; manual review required.");
   return new Function("requested","products","stock","out","inventory",m[0].replace(":any[]","").replace(/\(x:any\)/g,"(x)")+"\nreturn {items,pieces,subtotal};");
 };
 const inventory=products.map(p=>({sku:p.sku,stock_quantity:p.stock_quantity}));
 const alternatives=[otherPricing(sandboxSource),otherPricing(stagingSource)];
 for(const calculate of alternatives)for(let i=0;i<sizes.length;i++){
   const priced=calculate([{sku:products[i].sku,quantity:2}],products,10000,out,inventory);
   same([priced.pieces,priced.subtotal,priced.items[0].unit_cents],[sizes[i]*2,Math.round(prices[i]*100)*2,Math.round(prices[i]*100)],"Sandbox or staging uses catalog price for pack "+sizes[i]);
 }
 for(let i=0;i<sizes.length;i++){let q=get([{sku:products[i].sku,quantity:1}]);same(q.pieces,sizes[i],"Selected pack count "+sizes[i]);same(q.subtotal,Math.round(prices[i]*100),"Catalog price for pack "+sizes[i]);same(q.items[0].unit_cents,q.subtotal,"Saved unit price for pack "+sizes[i]);}
 const oldSku="jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99";
 const oldPack={...products[6],sku:oldSku,name:"joint protectors – Minimum purchase of 1000 pieces"};
 products.push(oldPack);inventory.push({sku:oldSku,stock_quantity:oldPack.stock_quantity});
 const legacy=get([{sku:oldSku,quantity:1}]);same([legacy.pieces,legacy.subtotal],[1000,8762],"Legacy 1000 pack still recognized");
 for(const calculate of alternatives){const priced=calculate([{sku:oldSku,quantity:1}],products,10000,out,inventory);same([priced.pieces,priced.subtotal],[1000,8762],"Legacy 1000 pack recognized in sandbox and staging");}
 let q=get([{sku:"jp-300",quantity:1},{sku:"jp-200",quantity:1}]);same([q.pieces,q.subtotal],[500,5292],"No discount at 500 pieces");
 q=get([{sku:"jp-500",quantity:2}]);same([q.pieces,q.subtotal],[1000,10426],"No discount at 1000 pieces");
 q=get([{sku:"jp-300",quantity:1},{sku:"jp-150",quantity:1}]);same([q.pieces,q.subtotal],[450,4798],"Below 500 uses catalog prices");
 q=get([{sku:"jp-500",quantity:1},{sku:"fixture-saw",quantity:2}]);same([q.pieces,q.subtotal],[500,7211],"Mixed cart uses catalog prices");
 const f=get([{sku:"fixture-saw",quantity:2},{sku:"jp-500",quantity:1}]);same(f.fingerprint,q.fingerprint,"Quote fingerprint independent of item ordering");
 products[5].price=53.14;
 const repriced=get([{sku:"fixture-saw",quantity:2},{sku:"jp-500",quantity:1}]);
 same(repriced.subtotal,7312,"A changed catalog price is used on the next quote");
 assert(repriced.fingerprint!==q.fingerprint,"A changed price invalidates the previous shipping quote");
 products[5].price=52.13;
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
console.log(runChecks(read("supabase/functions/live-cart-checkout/index.ts"),read("supabase/functions/live-shipping-rates/index.ts"),read("supabase/functions/live-shipping-rates/parcel-plan.js"),read("supabase/functions/store-order-operations/parcel-plan.js"),read("supabase/functions/sandbox-cart-checkout/index.ts"),read("supabase/functions/staging-locked-checkout/index.js")));
const source=read("index.html");
const match=source.match(/function quoteMatchesCart\(items\)\{[\s\S]*?\n\}/);
if(!match)throw Error("Cart quote check missing");
const cart=new Map([["jp-500",2],["jp-1000",1]]);
const catalog=new Map([["jp-500",{price:5213}],["jp-1000",{price:8762}]]);
const matches=new Function("cart","catalog",`${match[0]};return quoteMatchesCart;`)(cart,catalog);
const quoted=[{sku:"jp-500",quantity:2,unit_cents:5213},{sku:"jp-1000",quantity:1,unit_cents:8762}];
if(!matches(quoted)||matches([{...quoted[0],unit_cents:5314},quoted[1]])||matches([quoted[0],quoted[0]])||matches([quoted[0]]))throw Error("Cart price mismatch must reject the shipping quote");
console.log("Cart rejects stale, missing and duplicate quoted prices");
