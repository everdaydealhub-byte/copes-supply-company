/* STAGING ONLY: all API responses below are synthetic, no real orders/customer data. */
(() => {
 const products=[{"sku":"jp-100","name":"Joint Protectors 100 pack","category":"joint protectors","description":"concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.","price":"12.99","image_url":"/staging-assets/product-1.jpg","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000001"},{"sku":"jp- 50","name":"joint protectors 50 pack","category":"joint protectors","description":"concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.","price":"7.99","image_url":"","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000002"},{"sku":"jp-150","name":"joint protectors 150 pack","category":"joint protectors","description":"concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.","price":"17.99","image_url":"","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000003"},{"sku":"jp-500","name":"Bulk concrete joint protectors – $0.10 each. Minimum purchase of 500 pieces ($50.00 before tax). Order any quantity of 500 pieces or more.","category":"joint protectors","description":"concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.","price":"0.10","image_url":"","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000004"},{"sku":"sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting","name":"chop saw blade","category":"chop saw blade","description":"diablo metal cutting wheel","price":"9.99","image_url":"/staging-assets/product-2.jpg","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000005"},{"sku":"jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99","name":"joint protectors  – $0.9 each. Minimum purchase of 1000 pieces  ($89.99 before tax).  Order any quantity of 1000 pieces or more.","category":"joint protectors","description":"concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.","price":"89.99","image_url":"","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000006"},{"sku":"jp-200","name":"Joint Protectors 200 Pack","category":"Joint Protectors","description":"200-count concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Packaged in a convenient resealable zipper bag for easy jobsite storage and handling.","price":"22.93","image_url":"","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000007"},{"sku":"jp-300","name":"Joint Protectors 300 Pack","category":"Joint Protectors","description":"300-count concrete joint protectors designed to help protect saw-cut control joints from damage during concrete finishing operations. Made from lightweight, durable corrugated plastic. Ideal for concrete contractors and larger commercial projects. Packaged in convenient resealable zipper bags for easy jobsite storage and handling.","price":"29.99","image_url":"","out_of_stock":false,"id":"00000000-0000-4000-8000-000000000008"}];
 const inventory=Object.fromEntries(products.map(p=>[p.id,!p.out_of_stock]));
 const nativeFetch=window.fetch.bind(window);
 const json=(data,status=200)=>Promise.resolve(new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}}));
 const denied=()=>json({error:"Staging preview: live submissions and accounts are disabled."},403);
 window.fetch=(input,init)=>{
  const raw=typeof input==="string"||input instanceof URL?String(input):input.url;
  let url;try{url=new URL(raw,location.href)}catch{return denied();}
  const method=(init?.method||(input instanceof Request?input.method:"GET")).toUpperCase();
  const endpoint=url.pathname;
  if(url.origin===location.origin&&(method==="GET"||method==="HEAD"))return nativeFetch(input,init);
  if(["staging-preview.invalid","qpaygnrzcwtrcbumfhvi.supabase.co"].includes(url.hostname)&&endpoint.startsWith("/rest/v1/")){
   if(method==="GET"){
    if(endpoint==="/rest/v1/products")return json(products);
    if(endpoint==="/rest/v1/rpc/storefront_inventory_status")return json(inventory);
    if(endpoint==="/rest/v1/storefront_customer_account_gate")return json([{enabled:false}]);
    if(endpoint==="/rest/v1/storefront_category_appearance")return json([{mobile_trowel:true}]);
    return json([]);
   }
   if(method==="POST"&&endpoint==="/rest/v1/rpc/storefront_cart_available"){
    try{const items=JSON.parse(init?.body||"{}").p_items;if(!Array.isArray(items))return json(false);
     return json(items.length<=40&&items.every(i=>products.some(p=>p.sku===i.sku&&!p.out_of_stock)&&Number.isSafeInteger(i.quantity)&&i.quantity>0&&i.quantity<=100000));
    }catch{return json(false);}
   }
  }
  return denied();
 };
 document.addEventListener("DOMContentLoaded",()=>{
  const es=document.documentElement.lang.startsWith("es");
  const note=document.createElement("aside");note.setAttribute("role","status");note.id="staging-preview-banner";
  note.textContent=es?"VISTA DE PRUEBA — Catálogo de muestra. No se envían pedidos, pagos ni datos personales.":"STAGING PREVIEW — Sample catalog. No orders, payments or personal information are submitted.";
  note.style.cssText="position:relative;z-index:2;padding:10px 14px;text-align:center;background:#e5a93a;color:#142238;font:bold 14px/1.35 system-ui;letter-spacing:.02em";
  document.body.prepend(note);
  for(const form of document.querySelectorAll("form")){form.addEventListener("submit",e=>{e.preventDefault();e.stopImmediatePropagation();},true);for(const el of form.querySelectorAll("input,textarea,select,button"))el.disabled=true;}
 });
})();
