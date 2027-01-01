(() => {
"use strict";
const origin="https://shopcopessupply.com", id="G-NMZRY5T456", key="copes-analytics-consent-v1", pendingKey="copes-analytics-checkout-v1";
if(location.origin!==origin)return;
// The tag runs only in an empty, same-origin frame: no checkout forms, tokens or customer DOM are measured.
if(["/store-analytics-frame","/store-analytics-frame.html"].includes(location.pathname) && window.parent!==window){
 let configured=false;
 addEventListener("message",e=>{
  if(e.origin!==origin||e.source!==parent||e.data?.type!=="copes-analytics-event")return;
  const {event,params,context}=e.data;
  if(!["page_view","view_item","view_item_list","add_to_cart","begin_checkout","purchase"].includes(event)||!context||!params)return;
  if(!configured){
   configured=true;window.dataLayer=[];window.gtag=function(){dataLayer.push(arguments);};
   gtag("consent","default",{analytics_storage:"denied",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});
   gtag("consent","update",{analytics_storage:"granted",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});
   gtag("set","ads_data_redaction",true);
   gtag("js",new Date());
   gtag("config",id,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,page_location:context.page_location,page_referrer:context.page_referrer,page_title:context.page_title});
   const tag=document.createElement("script");tag.async=true;tag.referrerPolicy="no-referrer";tag.src="https://www.googletagmanager.com/gtag/js?id="+id;
   tag.onload=()=>parent.postMessage({type:"copes-analytics-tag",status:"loaded"},origin);
   tag.onerror=()=>parent.postMessage({type:"copes-analytics-tag",status:"unavailable"},origin);
   document.head.append(tag);
  }
  gtag("event",event,{...params,...context,send_to:id,...(event==="page_view"?{event_callback:()=>parent.postMessage({type:"copes-analytics-page-processed"},origin)}:{})});
 });
 parent.postMessage({type:"copes-analytics-ready"},origin);return;
}
if(!["/","/index.html","/index","/reviews.html","/reviews"].includes(location.pathname))return;
const isReview=location.pathname.startsWith("/reviews");
if(isReview && location.hash)return; // Private verified-review links are never tracked.
const protectedChoice=()=>navigator.globalPrivacyControl===true||navigator.doNotTrack==="1";
const readChoice=()=>{try{return localStorage.getItem(key);}catch{return null;}};
let choice=protectedChoice()?"no":readChoice(), frame=null,ready=false,queue=[],lastPage="",pendingCheck=false;
const cards=new Map(),seen=new Set();let observer=null;
const safe=fn=>{try{return fn();}catch{}};
const enabled=()=>choice==="yes"&&!protectedChoice();
const referrer=()=>{try{
 const h=new URL(document.referrer);
 if(h.origin===origin)return origin+"/";
 const host=h.hostname.toLowerCase();
 if(/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host))return "https://www.google.com/";
 for(const domain of ["facebook.com","instagram.com","youtube.com","bing.com","duckduckgo.com","yahoo.com","chatgpt.com","t.co","reddit.com"]){if(host===domain||host.endsWith("."+domain))return "https://"+domain+"/";}
}catch{}return "";};
const source=referrer();
function context(){
 const hash=location.hash.slice(1),fixed=["home","categories","joint-protectors","chop-saw-blades","bulk-quote","cart","merchant-product","contact","about","shipping","returns","privacy","terms","payment-security","support"];
 let view=isReview?"product-details":fixed.includes(hash)?hash:hash.startsWith("catalog-")&&document.getElementById(hash)?"category":new URLSearchParams(location.search).has("product")?"product-details":"home";
 const category=hash.startsWith("catalog-")&&document.getElementById(hash)?hash.slice(8):"";
 // Use a known catalog category only, never arbitrary query strings, hashes, tokens or form fields.
 if(category && /^[a-z0-9%_-]{1,100}$/i.test(category))view+=":"+category;
 return {page_location:origin+(isReview?"/reviews.html":"/?view="+encodeURIComponent(view)),page_title:"Cope’s Supply Company — "+(isReview?"Product details":view.split(":")[0]),page_referrer:source};
}
function startFrame(){
 if(frame||!enabled())return;
 frame=document.createElement("iframe");frame.hidden=true;frame.title="Optional store analytics";frame.referrerPolicy="no-referrer";frame.src="/store-analytics-frame";frame.dataset.analyticsTag="waiting";document.body.append(frame);
}
addEventListener("message",e=>{
 if(!frame||e.origin!==origin||e.source!==frame.contentWindow||!enabled())return;
 if(e.data?.type==="copes-analytics-tag"&&["loaded","unavailable"].includes(e.data.status)){frame.dataset.analyticsTag=e.data.status;return;}
 if(e.data?.type==="copes-analytics-page-processed"){frame.dataset.analyticsPage="processed";return;}
 if(e.data?.type!=="copes-analytics-ready")return;
 frame.dataset.analyticsTag="ready";ready=true;for(const message of queue)frame.contentWindow.postMessage(message,origin);queue=[];
});
function send(event,params={}){
 if(!enabled())return;
 startFrame();const message={type:"copes-analytics-event",event,params,context:context()};
 if(ready)frame.contentWindow.postMessage(message,origin);else if(queue.length<100)queue.push(message);
}
function page(){
 if(!enabled())return;
 if(location.hash.startsWith("#catalog-")&&!document.getElementById(location.hash.slice(1)))return;
 const current=context().page_location;if(current===lastPage)return;
 lastPage=current;seen.clear();send("page_view");
 if(observer){observer.disconnect();for(const card of cards.keys())observer.observe(card);}
}
function item(p,quantity=1){
 if(!p||p.quote||typeof p.sku!=="string"||!p.sku||p.sku.length>150||!Number.isSafeInteger(p.price)||p.price<=0||!Number.isSafeInteger(quantity)||quantity<1||quantity>100000)return null;
 return {item_id:p.sku,item_name:String(p.analyticsName||p.name||p.sku).slice(0,150),price:p.price/100,quantity};
}
function commerce(event,items){
 const valid=items.filter(Boolean);if(!valid.length)return;
 const cents=valid.reduce((n,p)=>n+Math.round(p.price*100)*p.quantity,0);
 if(!Number.isSafeInteger(cents))return;
 send(event,{currency:"USD",value:cents/100,items:valid});
}
function startObserver(){
 if(!enabled()||observer||typeof IntersectionObserver!=="function")return;
 observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting||!enabled()||!entry.target.isConnected||entry.target.closest("[hidden]"))continue;
   const info=cards.get(entry.target);if(!info)continue;
   const product=item(info.get());if(!product)continue;
   const event=info.detail?"view_item":"view_item_list", k=event+"|"+product.item_id;
   if(seen.has(k))continue;seen.add(k);
   if(info.detail)commerce(event,[product]);else send(event,{items:[product],item_list_name:"Store catalog"});
  }
 },{threshold:0.25});
 for(const card of cards.keys())observer.observe(card);
}
function observe(card,get,detail=false){cards.set(card,{get,detail});if(enabled()){startObserver();observer?.observe(card);}}
const checkoutProof=url=>{try{const u=new URL(url);if(u.origin!=="https://checkout.stripe.com")return null;return u.pathname.split("/").find(s=>/^cs_live_[A-Za-z0-9]{32,200}$/.test(s))||null;}catch{return null;}};
function rememberCheckout(url){
 if(!enabled())return;
 const token=checkoutProof(url);if(token)safe(()=>sessionStorage.setItem(pendingKey,JSON.stringify({token,time:Date.now()})));
}
async function checkPurchase(){
 if(!enabled()||pendingCheck||isReview)return;
 const params=new URLSearchParams(location.search);
 if(params.has("checkout_cancelled")){safe(()=>sessionStorage.removeItem(pendingKey));return;}
 if(!params.has("order_received"))return;
 let proof=safe(()=>JSON.parse(sessionStorage.getItem(pendingKey)||"null"));
 if(!proof||!/^cs_live_[A-Za-z0-9]{32,200}$/.test(proof.token)||!Number.isFinite(proof.time)||Date.now()-proof.time>7200000){safe(()=>sessionStorage.removeItem(pendingKey));return;}
 pendingCheck=true;
 try{
  for(const delay of [0,1500,4000,9000]){
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   if(!enabled())return;
   try{
    const r=await fetch("https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/analytics-confirmed-purchase",{method:"POST",headers:{"Content-Type":"application/json",apikey:"sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9"},body:JSON.stringify({session:proof.token}),cache:"no-store",signal:AbortSignal.timeout(5000)});
    if(r.status===204||!r.ok)continue;
    const data=await r.json();if(!enabled())return;
    if(!/^ga_[a-f0-9]{64}$/.test(data.transaction_id)||!Array.isArray(data.items)||!data.items.length||!["value","shipping","tax"].every(k=>Number.isFinite(data[k])&&data[k]>=0))return;
    const items=data.items.map(p=>item({sku:p.item_id,name:p.item_name,price:Math.round(p.price*100)},p.quantity));
    if(items.some(p=>!p))return;
    // Stable transaction ID also lets GA4 deduplicate return-page reloads.
    send("purchase",{currency:"USD",transaction_id:data.transaction_id,value:data.value,shipping:data.shipping,tax:data.tax,items});
    safe(()=>sessionStorage.removeItem(pendingKey));return;
   }catch{}
  }
 }finally{pendingCheck=false;}
}
function stop(){
 observer?.disconnect();observer=null;frame?.remove();frame=null;ready=false;queue=[];seen.clear();lastPage="";
 safe(()=>sessionStorage.removeItem(pendingKey));
 for(const name of ["_ga","_ga_"+id.slice(2)])for(const domain of ["","; Domain=shopcopessupply.com"])safe(()=>{document.cookie=name+"=; Max-Age=0; Path=/; SameSite=Lax; Secure"+domain;});
}
const spanish=()=>document.documentElement.lang.startsWith("es");
const copy=(en,es)=>spanish()?es:en;
const button=(label)=>{const b=document.createElement("button");b.type="button";b.textContent=label;return b;};
const panel=document.createElement("aside");panel.className="analytics-panel";panel.hidden=true;panel.setAttribute("aria-label",copy("Analytics privacy choices","Preferencias de privacidad de estadísticas"));
const message=document.createElement("p");message.textContent=copy("Allow optional Google Analytics cookies to help us understand visits and shopping activity? You can change your choice at any time.","¿Permites cookies opcionales de Google Analytics para conocer las visitas y la actividad de compra? Puedes cambiar tu elección en cualquier momento.");
const actions=document.createElement("div");const allow=button(copy("Allow analytics","Permitir estadísticas")),deny=button(copy("Decline","Rechazar"));actions.append(allow,deny);panel.append(message,actions);document.body.append(panel);
const settings=button(copy("Analytics privacy choices","Preferencias de estadísticas"));settings.className="analytics-settings";document.querySelector("footer")?.append(settings);
function choose(value){
 choice=protectedChoice()?"no":value;safe(()=>localStorage.setItem(key,choice));panel.hidden=true;
 if(enabled()){page();startObserver();void checkPurchase();}else stop();
}
allow.addEventListener("click",()=>choose("yes"));deny.addEventListener("click",()=>choose("no"));settings.addEventListener("click",()=>{panel.hidden=!panel.hidden;});
if(protectedChoice()){allow.disabled=true;message.textContent=copy("Your browser privacy preference disables optional analytics.","La preferencia de privacidad de tu navegador desactiva las estadísticas opcionales.");}
addEventListener("storage",e=>{if(e.key!==key)return;choice=protectedChoice()?"no":readChoice();panel.hidden=choice!==null;if(enabled()){page();startObserver();void checkPurchase();}else stop();});
window.copeAnalytics={
 observe:(...args)=>safe(()=>observe(...args)),
 view:p=>safe(()=>{const a=item(p);if(a&&enabled()){const k="view_item|"+a.item_id;if(!seen.has(k)){seen.add(k);commerce("view_item",[a]);}}}),
 add:(p,q)=>safe(()=>commerce("add_to_cart",[item(p,q)])),
 begin:lines=>safe(()=>commerce("begin_checkout",lines.map(([p,q])=>item(p,q)))),
 rememberCheckout:url=>safe(()=>rememberCheckout(url))
};
addEventListener("hashchange",()=>safe(page));addEventListener("catalog-views-ready",()=>safe(page));
if(enabled()){safe(page);safe(startObserver);void checkPurchase();}
else if(choice===null)panel.hidden=false;
else safe(stop);
})();