(() => {
 'use strict';
 const api=window.copeCustomer,el=id=>document.getElementById(id),auth=el('customer-auth'),dash=el('customer-dashboard'),status=el('customer-status');
 const es=document.documentElement.lang.startsWith('es'),t=(en,sp)=>es?sp:en;
 document.querySelector('h1').textContent=t('My Account','Mi cuenta');
 const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 const button=(text,handler,cls)=>{const b=node('button',text,cls);b.type='button';b.onclick=handler;return b;};
 const field=(label,input)=>{const e=node('label',label);e.append(input);return e;};
 const panel=(title)=>{const e=node('section',undefined,'account-panel');e.append(node('h2',title));return e;};
 const info=message=>status.textContent=message;
 const errorText=t('Unable to complete this request. Check your information and try again.','No se pudo completar la solicitud. Verifica tus datos e intenta de nuevo.');
 const redirect=mode=>new URL('account.html?mode='+mode,location.href).href;
 let db,account,mode='login',busy=false;
 function showAuth(next='login',message='',prefillEmail=''){
  mode=next;auth.hidden=false;dash.hidden=true;auth.replaceChildren();dash.replaceChildren();info(message);
  const title=next==='register'?t('Create an account','Crear una cuenta'):next==='forgot'?t('Reset your password','Restablecer contraseña'):next==='recover'?t('Choose a new password','Elige una contraseña nueva'):next==='verify-recovery'?t('Enter your recovery code','Introduce tu código de recuperación'):t('Sign in','Iniciar sesión');
  const card=panel(title),form=node('form'),email=node('input'),password=node('input'),otp=node('input'),result=node('p');result.setAttribute('role','status');
  email.type='email';email.required=true;email.maxLength=254;email.autocomplete='email';email.value=prefillEmail;
  otp.type='text';otp.required=true;otp.inputMode='numeric';otp.autocomplete='one-time-code';otp.pattern='[0-9]{6,10}';otp.minLength=6;otp.maxLength=10;
  password.type='password';password.required=true;password.autocomplete=next==='login'?'current-password':'new-password';password.minLength=next==='login'?1:12;password.maxLength=72;
  if(next!=='recover')form.append(field(t('Email address','Correo electrónico'),email));
  if(next==='verify-recovery'){form.append(field(t('One-time code from your email','Código de un solo uso del correo'),otp));form.append(node('p',t('Use the code in your newest recovery email. It can be used only once.','Usa el código del correo de recuperación más reciente. Solo se puede usar una vez.'),'account-note'));}
  else if(next!=='forgot')form.append(field(t(next==='recover'?'New password':'Password',next==='recover'?'Nueva contraseña':'Contraseña'),password));
  if(next==='register'||next==='recover')form.append(node('p',t('Use 12–72 characters (up to 72 UTF-8 bytes).','Usa de 12 a 72 caracteres (hasta 72 bytes UTF-8).'),'account-note'));
  const submit=node('button',next==='forgot'?t('Send recovery email','Enviar correo de recuperación'):next==='recover'?t('Save new password','Guardar nueva contraseña'):next==='verify-recovery'?t('Verify code','Verificar código'):title);submit.type='submit';form.append(submit,result);card.append(form);
  if(next!=='recover'){
   const actions=node('div',undefined,'account-actions');
   if(next!=='login')actions.append(button(t('Sign in','Iniciar sesión'),()=>showAuth('login'),'account-link-button'));
   if(next!=='register')actions.append(button(t('Create account','Crear cuenta'),()=>showAuth('register'),'account-link-button'));
   if(next!=='forgot')actions.append(button(next==='verify-recovery'?t('Request a new code','Solicitar un código nuevo'):t('Forgot password?','¿Olvidaste tu contraseña?'),()=>showAuth('forgot','',email.value.trim()),'account-link-button'));
   if(next==='login'||next==='forgot')actions.append(button(t('I have a recovery code','Tengo un código de recuperación'),()=>showAuth('verify-recovery','',email.value.trim()),'account-link-button'));
   card.append(actions,node('p',t('Creating an account is optional. Guest checkout is always available when ordering opens.','Crear una cuenta es opcional. Puedes comprar como invitado cuando se habiliten los pedidos.'),'account-note'));
  }
  auth.append(card);
  form.onsubmit=async event=>{
   event.preventDefault();if(busy)return;busy=true;submit.disabled=true;result.textContent=t('Working…','Procesando…');
   try{
    if((next==='register'||next==='recover')&&(password.value.length<12||new TextEncoder().encode(password.value).length>72)){result.textContent=t('Use 12–72 characters (up to 72 UTF-8 bytes).','Usa de 12 a 72 caracteres (hasta 72 bytes UTF-8).');return;}
    if(next==='login'){
     const r=await db.auth.signInWithPassword({email:email.value.trim(),password:password.value});if(r.error)throw Error();
     const user=await api.verify(db);if(!user){await db.auth.signOut({scope:'local'});throw Error();}account={db,user};await showDashboard();
    }else if(next==='register'){
     const r=await db.auth.signUp({email:email.value.trim(),password:password.value,options:{emailRedirectTo:redirect('confirm')}});if(r.error)throw Error();
     if(r.data?.session){await db.auth.signOut({scope:'local'});throw Error();}
     showAuth('login',t('If registration is available, check your email and open the confirmation link in this same browser.','Si el registro está disponible, revisa tu correo y abre el enlace de confirmación en este mismo navegador.'));
    }else if(next==='forgot'){
     const r=await db.auth.resetPasswordForEmail(email.value.trim(),{redirectTo:redirect('recovery')});if(r.error)throw Error();
     showAuth('verify-recovery',t('If the account exists, we sent a one-time recovery code. Check your email.','Si la cuenta existe, enviamos un código de recuperación de un solo uso. Revisa tu correo.'),email.value.trim());
    }else if(next==='verify-recovery'){
     const token=otp.value.trim();if(!/^[0-9]{6,10}$/.test(token)){result.textContent=t('Enter the numeric code from your newest email.','Introduce el código numérico del correo más reciente.');return;}
     const r=await db.auth.verifyOtp({email:email.value.trim(),token,type:'recovery'});
     if(r.error||!r.data?.session||!r.data?.user?.id){result.textContent=t('The recovery code is invalid or expired. Check the newest email or request a new code.','El código no es válido o ha caducado. Revisa el correo más reciente o solicita otro.');return;}
     const user=await api.verify(db);if(!user||user.id!==r.data.user.id){await db.auth.signOut({scope:'local'});account=null;throw Error();}
     account={db,user};return showAuth('recover',t('Code verified. Choose a new password.','Código verificado. Elige una contraseña nueva.'));
    }else if(next==='recover'){
     const user=await api.verify(db);if(!user||user.id!==account?.user?.id)throw Error();
     const r=await db.auth.updateUser({password:password.value});if(r.error)throw Error();await db.auth.signOut({scope:'local'});account=null;showAuth('login',t('Password updated. Sign in with your new password.','Contraseña actualizada. Inicia sesión con tu nueva contraseña.'));
    }
   }catch{result.textContent=errorText;}finally{password.value='';otp.value='';busy=false;submit.disabled=false;}
  };
 }
 async function showDashboard(){
  const identity=account?.user?.id;if(!identity)return showAuth();
  auth.hidden=true;auth.replaceChildren();dash.hidden=false;dash.replaceChildren();info(t('Signed in as ','Sesión iniciada como ')+account.user.email);
  const toolbar=node('div',undefined,'account-actions');toolbar.append(button(t('Sign out','Cerrar sesión'),async()=>{try{const r=await db.auth.signOut({scope:'local'});if(r.error)throw Error();account=null;showAuth();}catch{info(errorText);}}));dash.append(toolbar);
  const loading=node('p',t('Loading saved information…','Cargando información guardada…'));dash.append(loading);
  try{
   const [cart,favorites,addresses,orders,names]=await Promise.all([api.cart(account),api.favorites(account),api.addresses(account),api.orders(account),api.catalog()]);
   if(account?.user?.id!==identity)return;loading.remove();
   const name=s=>window.storeLanguage?.productName(names.get(s)||s)||names.get(s)||s;
   const cartPanel=panel(t('Saved cart','Carrito guardado'));
   if(!cart.size)cartPanel.append(node('p',t('Your saved cart is empty.','Tu carrito guardado está vacío.')));
   for(const [s,q] of cart){const row=node('div',undefined,'account-row');row.append(node('span',name(s)+' × '+q),button(t('Remove','Quitar'),async()=>{try{await api.setCartLine(account,s,0);await showDashboard();}catch{info(errorText);}}),button(favorites.has(s)?t('Remove favorite','Quitar favorito'):t('Save favorite','Guardar favorito'),async()=>{try{await api.setFavorite(account,s,!favorites.has(s));await showDashboard();}catch{info(errorText);}}));cartPanel.append(row);}
   const actions=node('div',undefined,'account-actions'),shop=node('a',t('View cart and shop','Ver carrito y comprar'));shop.href='index.html#cart';actions.append(shop);
   if(api.guestCart().size)actions.append(button(t('Merge this device’s guest cart','Combinar carrito de invitado de este dispositivo'),async()=>{try{await api.mergeGuest(account);await showDashboard();info(t('Guest cart merged without doubling matching quantities.','Carrito combinado sin duplicar las cantidades iguales.'));}catch{info(errorText);}}));cartPanel.append(actions,node('p',t('Saved items do not reserve inventory. Prices and availability are checked when you shop.','Los artículos guardados no reservan inventario. El precio y la disponibilidad se verifican al comprar.'),'account-note'));
   const fav=panel(t('Favorites','Favoritos'));if(!favorites.size)fav.append(node('p',t('No favorites yet.','Aún no hay favoritos.')));
   for(const s of favorites){const row=node('div',undefined,'account-row');row.append(node('span',name(s)),button(t('Add to saved cart','Agregar al carrito guardado'),async()=>{try{await api.setCartLine(account,s,Math.max(1,cart.get(s)||0));await showDashboard();}catch{info(errorText);}}),button(t('Remove','Quitar'),async()=>{try{await api.setFavorite(account,s,false);await showDashboard();}catch{info(errorText);}}));fav.append(row);}
   const grid=node('div',undefined,'account-grid');grid.append(cartPanel,fav);dash.append(grid);
   const addr=panel(t('Saved shipping addresses','Direcciones de envío guardadas')),form=node('form'),slots=node('select');
   for(let i=1;i<=5;i++){const o=node('option',t('Address ','Dirección ')+i);o.value=i;slots.append(o);}form.append(field(t('Address slot','Dirección'),slots));
   const defs=[['name',t('Full name','Nombre completo'),100],['line1',t('Street address','Domicilio'),150],['line2',t('Apartment or unit (optional)','Departamento (opcional)'),100],['city',t('City','Ciudad'),100],['state',t('State (two letters)','Estado (dos letras)'),2],['postal_code',t('ZIP code','Código postal'),10]];
   const fields={};for(const [key,label,max] of defs){const input=node('input');input.maxLength=max;input.required=key!=='line2';input.autocomplete='shipping '+({name:'name',line1:'address-line1',line2:'address-line2',city:'address-level2',state:'address-level1',postal_code:'postal-code'}[key]);fields[key]=input;form.append(field(label,input));}
   fields.state.pattern='[A-Za-z]{2}';fields.postal_code.pattern='[0-9]{5}(-[0-9]{4})?';const populate=()=>{const found=addresses.find(a=>a.slot===Number(slots.value));for(const [k,v] of Object.entries(fields))v.value=found?.[k]||'';};slots.onchange=populate;populate();
   const save=node('button',t('Save address','Guardar dirección'));save.type='submit';form.append(save,button(t('Remove this address','Quitar esta dirección'),async()=>{try{await api.removeAddress(account,Number(slots.value));await showDashboard();}catch{info(errorText);}},'account-link-button'));
   form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await api.saveAddress(account,{slot:Number(slots.value),...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,k==='state'?v.value.toUpperCase():v.value]))});info(t('Address saved.','Dirección guardada.'));await showDashboard();}catch{info(errorText);}finally{save.disabled=false;}};addr.append(form);dash.append(addr);
   const history=panel(t('Purchase history','Historial de compras'));if(!orders.length)history.append(node('p',t('No orders yet.','Aún no hay pedidos.')));
   for(const order of orders){const row=node('article',undefined,'account-row'),details=node('div');details.append(node('strong',t('Order ','Pedido ')+String(order.order_id).slice(0,8)),node('p',new Date(order.created_at).toLocaleDateString()+' · '+order.status),node('p',new Intl.NumberFormat(es?'es-US':'en-US',{style:'currency',currency:'USD'}).format((order.total_cents??order.subtotal_cents)/100)));if(order.fulfillment_status)details.append(node('p',t('Fulfillment: ','Preparación: ')+order.fulfillment_status));if(order.tracking_number){details.append(node('p',t('Tracking: ','Rastreo: ')+(order.tracking_carrier||'')+' '+order.tracking_number+' · '+(order.tracking_status||'')));}
    if(order.paid_at){const receipt=node('details'),summary=node('summary',t('View receipt','Ver recibo'));receipt.append(summary,node('p',t('Order: ','Pedido: ')+order.order_id),node('p',t('Paid: ','Pagado: ')+new Date(order.paid_at).toLocaleString()));
    const money=v=>new Intl.NumberFormat(es?'es-US':'en-US',{style:'currency',currency:'USD'}).format((Number(v)||0)/100);
    for(const item of order.items||[])receipt.append(node('p',String(item.name||name(item.sku))+' × '+item.quantity+(Number.isSafeInteger(item.unit_cents)?' — '+money(item.unit_cents)+' '+t('each before applicable bulk discount','cada uno antes del descuento por volumen'):'')));
    const original=(order.items||[]).every(i=>Number.isSafeInteger(i.unit_cents)&&Number.isSafeInteger(i.quantity))?(order.items||[]).reduce((s,i)=>s+i.unit_cents*i.quantity,0):null;if(Number.isSafeInteger(original)&&original>order.subtotal_cents)receipt.append(node('p',t('Bulk purchase savings: ','Ahorro por mayoreo: ')+money(original-order.subtotal_cents)));
    for(const [label,value] of [[t('Subtotal','Subtotal'),order.subtotal_cents],[t('Shipping','Envío'),order.shipping_cents],[t('Tax','Impuesto'),order.tax_cents],[t('Total','Total'),order.total_cents],[t('Refunded','Reembolsado'),order.refunded_cents]])receipt.append(node('p',label+': '+money(value)));details.append(receipt);}row.append(details,button(t('Buy again','Comprar de nuevo'),async()=>{try{for(const item of order.items||[])if(typeof item.sku==='string'&&Number.isSafeInteger(item.quantity)&&item.quantity>0)await api.setCartLine(account,item.sku,Math.max(cart.get(item.sku)||0,item.quantity));await showDashboard();}catch{info(errorText);}}));history.append(row);}dash.append(history);
  }catch{loading.textContent=errorText;}
 }
 async function init(){
  try{
   db=await api.client();if(!db){info(t('Customer accounts are not open yet. You can still browse the store.','Las cuentas de clientes aún no están disponibles. Puedes explorar la tienda.'));return;}
   const url=new URL(location.href),code=url.searchParams.get('code'),requested=url.searchParams.get('mode');
   const fragment=new URLSearchParams(url.hash.slice(1));
   if(fragment.has('access_token')||fragment.has('refresh_token')){
     const kind=fragment.get('type'),access_token=fragment.get('access_token'),refresh_token=fragment.get('refresh_token');
     url.hash='';url.searchParams.delete('mode');history.replaceState(null,'',url);
     if(!['invite','recovery','signup'].includes(kind)||!access_token||!refresh_token)return showAuth('login',errorText);
     const r=await db.auth.setSession({access_token,refresh_token});if(r.error)return showAuth('login',errorText);
     const user=await api.verify(db);if(!user){await db.auth.signOut({scope:'local'});return showAuth('login',errorText);}
     account={db,user};return kind==='invite'||kind==='recovery'?showAuth('recover'):showDashboard();
   }
   if(code){url.searchParams.delete('code');url.searchParams.delete('mode');history.replaceState(null,'',url);const response=await db.auth.exchangeCodeForSession(code);if(response.error)return showAuth('login',t('This link is expired or was opened in another browser. Request a new one.','El enlace caducó o se abrió en otro navegador. Solicita uno nuevo.'));const user=await api.verify(db);if(!user){await db.auth.signOut({scope:'local'});return showAuth('login',errorText);}account={db,user};if(requested==='recovery')return showAuth('recover');return showDashboard();}
   if(requested==='recovery-code'||requested==='recovery'){
    url.searchParams.delete('mode');history.replaceState(null,'',url);return showAuth('verify-recovery',t('Enter the recovery code from your newest email.','Introduce el código de recuperación del correo más reciente.'));
   }
   const user=await api.verify(db);if(user){account={db,user};return showDashboard();}showAuth();
  }catch{info(errorText);}
 }
 async function recheckIdentity(){
  if(!db||!account?.user?.id)return;
  const identity=account.user.id;
  try{const user=await api.verify(db);if(account?.user?.id===identity&&user?.id!==identity){account=null;showAuth('login',t('Your session ended. Sign in again.','Tu sesión terminó. Inicia sesión de nuevo.'));}}catch{if(account?.user?.id===identity){account=null;showAuth('login',errorText);}}
 }
 window.addEventListener('storage',event=>{if(event.key===api.storageKey)void recheckIdentity();});
 window.addEventListener('focus',()=>void recheckIdentity());
 void init();
})();
