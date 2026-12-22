/* Staging only: explicitly allowed requests go exclusively to staging. */
(() => {
 const origin='https://bclnypsfhfmsgyoapjxt.supabase.co',nativeFetch=window.fetch.bind(window);
 const json=(data,status=200)=>Promise.resolve(new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}}));
 const denied=()=>json({error:'Staging: request not allowed.'},403);
 const read=new Set(['products','storefront_category_pictures','storefront_customer_account_gate','staging_customer_access','customer_order_summaries','rpc/storefront_inventory_status']);
 const owned=new Set(['customer_cart_items','customer_favorites','customer_shipping_addresses']);
 const auth=new Map([['/auth/v1/token',['POST']],['/auth/v1/user',['GET','PUT']],['/auth/v1/logout',['POST']],['/auth/v1/recover',['POST']],['/auth/v1/verify',['POST']]]);
 window.fetch=(input,init)=>{
  let url;try{url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href);}catch{return denied();}
  const method=(init?.method||(input instanceof Request?input.method:'GET')).toUpperCase();
  if(url.origin===location.origin&&['GET','HEAD'].includes(method))return nativeFetch(input,init);
  if(url.origin!==origin||url.username||url.password)return denied();
  const path=url.pathname;
  if(auth.get(path)?.includes(method))return nativeFetch(input,init);
  if(path==='/functions/v1/staging-controlled-checkout'&&method==='POST'&&new URLSearchParams(location.search).has('controlled_checkout'))return nativeFetch(input,init);
  if(path.startsWith('/rest/v1/')){
   const name=path.slice(9);
   if(read.has(name)&&method==='GET'||owned.has(name)&&['GET','POST','PATCH','DELETE'].includes(method)||name==='rpc/storefront_cart_available'&&method==='POST')return nativeFetch(input,init);
   if(method==='GET'){if(name==='storefront_category_appearance')return json([{mobile_trowel:true}]);return json([]);}
  }
  return denied();
 };
 document.addEventListener('DOMContentLoaded',()=>{
  const es=document.documentElement.lang.startsWith('es'),note=document.createElement('aside');note.id='staging-preview-banner';note.setAttribute('role','status');
  note.textContent=es?'PRUEBAS — Catálogo y pedidos de muestra. Solo cuentas invitadas. No introduzcas datos reales de envío o pago.':'STAGING — Sample catalog and orders. Invited test accounts only. Do not enter real shipping or payment information.';
  note.style.cssText='position:relative;z-index:2;padding:10px 14px;text-align:center;background:#e5a93a;color:#142238;font:bold 14px/1.35 system-ui';
  document.body.prepend(note);
  if(!document.getElementById('customer-account'))for(const form of document.querySelectorAll('form')){form.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);for(const el of form.querySelectorAll('input,textarea,select,button'))el.disabled=true;}
 });
})();