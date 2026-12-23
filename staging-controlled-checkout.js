// Controlled, invited staging browser test. No change to public checkout buttons or registration.
(()=>{
 if(!new URLSearchParams(location.search).has("controlled_checkout"))return;
 const root=document.getElementById("checkout-preparation");
 if(!root||!window.copeCustomer)return;
 const panel=document.createElement("section");panel.className="checkout-section";panel.hidden=true;
 const title=document.createElement("h3");title.textContent="Controlled sandbox checkout — TEST ONLY";
 const copy=document.createElement("p");copy.textContent="Invited tester only. Use exactly one 100-piece joint protector pack in the cart. Your sign-in authorizes testing; guest mode does not attach the order to your account. This fixed test order uses a sandbox shipping quote; it does not test tax or arbitrary carts. No real shipping or payment details.";
 const mode=document.createElement("select");mode.className="quote-field";mode.setAttribute("aria-label","Guest or account checkout");for(const [v,t] of [["guest","Checkout as guest (no account attached)"],["account","Checkout with customer account"]]){const option=document.createElement("option");option.value=v;option.textContent=t;mode.append(option);}
 const label=(text)=>{const l=document.createElement("label"),i=document.createElement("input");i.type="checkbox";i.style.marginRight="8px";l.style.display="block";l.style.margin="12px 0";l.append(i,document.createTextNode(text));return [l,i];};
 const [a,ack]=label("I acknowledge the store policies linked above.");
 const [t,consent]=label("I understand this is a sandbox TEST with no real payment or shipment.");
 const button=document.createElement("button");button.type="button";button.className="button cart-button";button.textContent="Proceed to TEST checkout";
 const status=document.createElement("p");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
 panel.append(title,copy,mode,a,t,button,status);root.append(panel);button.disabled=true;
 let busy=false;
 const eligible=()=>{try{const list=window.copeStagingCheckoutItems?.()??[];return list.length===1&&list[0].sku==="jp-100"&&list[0].quantity===1;}catch{return false;}};
 const update=()=>{button.disabled=busy||!ack.checked||!consent.checked||!eligible();};
 ack.onchange=consent.onchange=update;mode.onchange=()=>{ack.checked=false;update();};
 const cart=document.getElementById("cart");if(cart)new MutationObserver(()=>{update();}).observe(cart,{childList:true,subtree:true});
 const call=async(body)=>{
  const a=await window.copeCustomer.open();if(!a.user)throw Error("Sign in with the invited test account first.");
  const {data:{session}}=await a.db.auth.getSession();if(!session?.access_token)throw Error("Sign in again.");
  let attemptKey;
  if(body.action==="checkout"){
   attemptKey="cope-staging-attempt:"+a.user.id+":"+body.mode;
   let id;
   try{
    id=localStorage.getItem(attemptKey);
    if(!id){id=crypto.randomUUID();localStorage.setItem(attemptKey,id);}
    if(localStorage.getItem(attemptKey)!==id||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw Error();
   }catch{throw Error("Test checkout requires persistent browser storage. Do not retry an ambiguous attempt.");}
   body={...body,attempt_id:id};
  }
  const r=await fetch("https://bclnypsfhfmsgyoapjxt.supabase.co/functions/v1/staging-controlled-checkout",{method:"POST",headers:{apikey:"sb_publishable_kvHjU96LE7FzquLXnT2qeQ_z4-B8HXA",Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
  const d=await r.json();if(!r.ok||d.test_only!==true)throw Error(d.error||"Controlled sandbox checkout unavailable.");
  if(attemptKey){
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.attempt_id||""))throw Error("Checkout requires reconciliation.");
   try{if(d.state==="terminal")localStorage.removeItem(attemptKey);else localStorage.setItem(attemptKey,d.attempt_id);}
   catch{throw Error("Cannot save the checkout attempt. Do not retry an ambiguous attempt.");}
  }
  return d;
 };
 button.onclick=async()=>{
  if(button.disabled||!eligible())return;busy=true;update();status.textContent="Creating isolated sandbox order…";
  try{const d=await call({action:"checkout",mode:mode.value,items:window.copeStagingCheckoutItems?.()??[],confirm_test_only:true,policy_acknowledged:true,policy_version:"2026-12-21.prelaunch-v1",policy_language:document.documentElement.lang==="es-MX"?"es-MX":"en"});
   if(d.state==="terminal"){status.textContent="The previous test order is complete. Confirm the policies to start a new test order.";busy=false;ack.checked=false;update();return;}
   if(d.state==="retryable"){status.textContent="Product or shipping quote unavailable. Confirm the policies and retry this test attempt.";busy=false;ack.checked=false;update();return;}
   if(d.state!=="ready")throw Error("Checkout requires reconciliation.");
   const url=new URL(d.url);if(url.origin!=="https://checkout.stripe.com"||!url.pathname.includes("cs_test_"))throw Error("Unexpected test redirect; do not retry.");
   location.assign(url.href);
  }catch(e){status.textContent=e.message||"Sandbox checkout unavailable. Do not retry an ambiguous hold.";busy=false;ack.checked=false;update();}
 };
 call({action:"configuration"}).then(()=>{panel.hidden=false;update();}).catch(()=>{panel.remove();});
})();