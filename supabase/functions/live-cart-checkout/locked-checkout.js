// Candidate provider form shared by locked-address checkout verification.
// Do not expose the customer identifier or use this customer for another order.
export function buildQuotedCustomer(address,orderId,customerEmail){
 if(!address||address.country!=="US"||!address.name||!address.line1||!address.city||!address.state||!address.postal_code)throw Error("Complete quote address required");
 const f=new URLSearchParams({name:address.name,"shipping[name]":address.name,"metadata[cope_order_id]":orderId});
 for(const k of ["line1","line2","city","state","postal_code","country"]){const v=address[k]||"";if(v)f.set("shipping[address]["+k+"]",v);}
 if(customerEmail)f.set("email",customerEmail);
 return f;
}
export function buildLockedSession({origin,orderId,customer,items,pieces,rate,jointSubtotal,savings,shippingCents,shippingService,expiry,test=false,locale="en"}){
 if(!/^cus_[A-Za-z0-9]+$/.test(customer)||!Number.isSafeInteger(shippingCents)||shippingCents<=0||!items.length)throw Error("Invalid session parameters");
 const f=new URLSearchParams({mode:"payment",success_url:origin+"/?order_received=1",cancel_url:origin+"/?checkout_cancelled=1",customer,"allowed_payment_method_types[0]":"card","metadata[cope_address_locked]":"true","automatic_tax[enabled]":"true",expires_at:String(expiry),"shipping_options[0][shipping_rate_data][type]":"fixed_amount","shipping_options[0][shipping_rate_data][display_name]":shippingService,"shipping_options[0][shipping_rate_data][fixed_amount][amount]":String(shippingCents),"shipping_options[0][shipping_rate_data][fixed_amount][currency]":"usd","shipping_options[0][shipping_rate_data][tax_behavior]":"exclusive","custom_text[submit][message]":locale==="es-MX"?"Enviaremos el pedido a la dirección de entrega que confirmó en la tienda. Para cambiarla, vuelva al carrito y solicite nuevas tarifas.":"We will ship to the delivery address you confirmed in the store. To change it, return to the cart and request new shipping rates."});
 f.set(test?"metadata[diagnostic_id]":"metadata[live_order_id]",orderId);if(test)f.set("metadata[test_only]","true");
 let n=0;const line=(name,cents,q)=>{const k="line_items["+n+++"]";f.set(k+"[price_data][currency]","usd");f.set(k+"[price_data][tax_behavior]","exclusive");f.set(k+"[price_data][unit_amount]",String(cents));f.set(k+"[price_data][product_data][name]",(test?"TEST ONLY — ":"")+name);f.set(k+"[quantity]",String(q));};
 if(pieces&&rate)line(pieces+" joint protectors (bulk pricing)",jointSubtotal-savings,1);
 for(const i of items)if(!i.pieces_per_pack||!rate)line(i.name,i.unit_cents,i.quantity);
 return f;
}
export function sameQuoteAddress(a,b){const norm=x=>String(x??"").trim().toUpperCase().replace(/\s+/g," ");return !!a&&!!b&&["line1","line2","city","state","postal_code","country"].every(k=>norm(a[k])===norm(b[k]));}
