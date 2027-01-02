// Optional Google Customer Reviews, separate from GA4. Never expose proof in URLs.
(()=>{
"use strict";
if(location.origin!=="https://shopcopessupply.com"||!["/","/index","/index.html"].includes(location.pathname))return;
const key="copes-google-review-proof-v1",valid=p=>typeof p==="string"&&/^[0-9a-f-]{36}\.\d{10}\.[a-f0-9]{64}$/.test(p);
const clear=()=>{try{sessionStorage.removeItem(key);}catch{}};
window.copeGoogleReviews={remember(proof){try{clear();if(valid(proof))sessionStorage.setItem(key,proof);}catch{}}};
const params=new URLSearchParams(location.search);
if(params.has("checkout_cancelled")){clear();return;}
if(!params.has("order_received"))return;
let proof;try{proof=sessionStorage.getItem(key);}catch{return;}
if(!valid(proof)){clear();return;}
let rendered=false;
async function show(){
 for(const delay of [0,1500,4000,9000,15000]){
  if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
  try{
   const res=await fetch("https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/google-customer-reviews",{method:"POST",headers:{"Content-Type":"application/json",apikey:"sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9"},body:JSON.stringify({proof}),cache:"no-store",signal:AbortSignal.timeout(9000)});
   if([400,403,405,422].includes(res.status)){clear();return;}
   if(res.status!==200)continue;
   const data=await res.json();
   if(data.merchant_id!==5951008751||!/^[0-9a-f-]{36}$/.test(data.order_id)||typeof data.email!=="string"||data.delivery_country!=="US"||!/^\d{4}-\d{2}-\d{2}$/.test(data.estimated_delivery_date)){clear();return;}
   // Remove the capability before loading any third-party script.
   clear();proof=null;
   const script=document.createElement("script");
   script.src="https://apis.google.com/js/platform.js?onload=copeRenderReviewOptIn";
   script.async=true;script.defer=true;script.referrerPolicy="no-referrer";
   window.copeRenderReviewOptIn=()=>{
    try{window.gapi.load("surveyoptin",()=>{
     if(rendered)return;rendered=true;
     try{window.gapi.surveyoptin.render({merchant_id:data.merchant_id,order_id:data.order_id,email:data.email,delivery_country:data.delivery_country,estimated_delivery_date:data.estimated_delivery_date});}catch{}
    });}catch{}
   };
   document.body.append(script);return;
  }catch{}
 }
}
void show();
})();
