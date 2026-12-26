import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildQuotedCustomer,buildLockedSession,sameQuoteAddress} from './locked-checkout.mjs';
const address={name:"Fixture",line1:"1 Main",city:"Smithville",state:"TN",postal_code:"37166",country:"US"};
const c=buildQuotedCustomer(address,"fixture-id",null);
const f=buildLockedSession({origin:"https://staging-preview.copes-supply-company.pages.dev",orderId:"fixture-id",customer:"cus_fixture",items:[{name:"test",unit_cents:1299,quantity:2,pieces_per_pack:100}],pieces:200,rate:0,jointSubtotal:2598,savings:0,shippingCents:700,shippingService:"USPS Ground",expiry:123456789,test:true});
const tests=[c.get("shipping[address][postal_code]")==="37166",!c.has("email"),f.get("customer")==="cus_fixture",!f.has("shipping_address_collection[allowed_countries][0]"),!f.has("customer_update[shipping]"),f.get("metadata[test_only]")==="true",f.get("line_items[0][quantity]")==="2",f.get("automatic_tax[enabled]")==="true",f.get("shipping_options[0][shipping_rate_data][fixed_amount][amount]")==="700",sameQuoteAddress(address,{...address,line1:" 1 MAIN "}),!sameQuoteAddress(address,{...address,postal_code:"99999"})];tests.forEach(x=>assert.ok(x));console.log(tests.length+" locked checkout form assertions passed");
const helper=readFileSync(new URL("./locked-checkout.mjs",import.meta.url),"utf8");
for(const path of ["../supabase/functions/live-cart-checkout/locked-checkout.js","../supabase/functions/staging-locked-checkout/locked-checkout.js"])assert.equal(readFileSync(new URL(path,import.meta.url),"utf8"),helper);
const items=[{name:"500 pack",unit_cents:5213,quantity:2,pieces_per_pack:500},{name:"1000 pack",unit_cents:8762,quantity:1,pieces_per_pack:1000}];
const mixed=buildLockedSession({origin:"https://example.invalid",orderId:"fixture-id",customer:"cus_fixture",items,shippingCents:700,shippingService:"USPS Ground",expiry:123456789,test:true});
for(const [i,item] of items.entries()){
 assert.equal(mixed.get(`line_items[${i}][price_data][unit_amount]`),String(item.unit_cents));
 assert.equal(mixed.get(`line_items[${i}][quantity]`),String(item.quantity));
}
assert.equal(mixed.has("line_items[2][quantity]"),false);
console.log("Matching checkout helpers preserve each catalog-priced line without bulk discounts");
