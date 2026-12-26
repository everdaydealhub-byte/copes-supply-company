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
 let busy=false,mixedUpdate=null;
 const eligible=()=>{try{const list=window.copeStagingCheckoutItems?.()??[];return list.length===1&&list[0].sku==="jp-100"&&list[0].quantity===1;}catch{return false;}};
 const update=()=>{if(mixedUpdate)return mixedUpdate();button.disabled=busy||!ack.checked||!consent.checked||!eligible();};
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
 async function setupMixed(){
  const a=await window.copeCustomer.open();if(!a.user)throw Error("Sign in again.");
  const key="cope-staging-mixed:"+a.user.id;
  const read=()=>{try{return JSON.parse(localStorage.getItem(key)||"null");}catch{throw Error("Stored test checkout requires reconciliation.");}};
  const write=v=>{const serialized=JSON.stringify(v);localStorage.setItem(key,serialized);if(localStorage.getItem(key)!==serialized)throw Error("Test checkout requires persistent browser storage.");};
  let record=read();
  const legacy=()=>!!localStorage.getItem("cope-staging-attempt:"+a.user.id+":guest")||!!localStorage.getItem("cope-staging-attempt:"+a.user.id+":account");
  if(legacy()&&!record){status.textContent="Recover the previous fixed-cart test first; reload after settlement to use mixed checkout.";return;}
  copy.textContent="Invited sandbox checkout. Use measured catalog products, choose a synthetic delivery destination and a test shipping rate. No real payment or shipment. Guest mode does not attach the order to your account.";
  const cartItems=()=>window.copeStagingCheckoutItems?.()??[];
  const cartKey=()=>JSON.stringify(cartItems().map(i=>[i.sku,i.quantity]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
  const active=()=>record?.state==="creating"||record?.state==="ready";
  const destination=document.createElement("select");destination.className="quote-field";destination.setAttribute("aria-label","Synthetic test destination");
  for(const [v,label] of [["tn","Tennessee test address"],["interstate","California test address"]]){const o=document.createElement("option");o.value=v;o.textContent=label;destination.append(o);}
  destination.value=record?.destination||"tn";
  const quoteButton=document.createElement("button");quoteButton.type="button";quoteButton.className="button";quoteButton.textContent="Get TEST shipping rates";
  const rates=document.createElement("select");rates.className="quote-field";rates.setAttribute("aria-label","Test shipping service");
  panel.insertBefore(destination,button);panel.insertBefore(quoteButton,button);panel.insertBefore(rates,button);
  const selectRates=()=>{
   rates.replaceChildren();
   for(const r of record?.quote?.rates??[]){const o=document.createElement("option");o.value=r.rate_id;o.textContent=r.carrier+" "+r.service+" — $"+(r.cents/100).toFixed(2);rates.append(o);}
   if(record?.rate_id)rates.value=record.rate_id;
   else if(record?.quote?.rates?.length)rates.value=record.quote.rates[0].rate_id;
  };
  if(active())mode.value=record.mode;
  selectRates();
  const matches=()=>record?.cart===cartKey()&&record?.destination===destination.value&&record?.quote?.rates?.some(r=>r.rate_id===rates.value);
  mixedUpdate=()=>{
   let locked=false;try{locked=legacy();}catch{locked=true;}
   destination.disabled=busy||active()||locked;mode.disabled=busy||active()||locked;rates.disabled=busy||active()||locked;
   quoteButton.disabled=busy||active()||locked||!consent.checked||!cartItems().length;
   button.disabled=busy||locked||!ack.checked||!consent.checked||!matches();
   if(locked)status.textContent="A previous fixed-cart attempt must be reconciled before starting mixed checkout.";
   else if(active()&&!matches())status.textContent="Restore your original test cart to recover the existing attempt; do not start a new one.";
  };
  destination.onchange=()=>{ack.checked=false;update();};
  rates.onchange=()=>{ack.checked=false;update();};
  quoteButton.onclick=async()=>{
   if(quoteButton.disabled)return;
   busy=true;update();status.textContent="Getting sandbox shipping rates…";
   try{
    const original=cartKey(),dest=destination.value;
    const q=await call({action:"mixed-quote",destination:dest,confirm_test_only:true,items:cartItems()});
    if(original!==cartKey()||dest!==destination.value||!q.quote_id||!q.cart_fingerprint||!Array.isArray(q.rates)||!q.rates.length)throw Error("Cart changed or no test rates returned.");
    record={state:"quoted",cart:original,destination:dest,quote:q,attempt_id:record?.attempt_id};write(record);selectRates();
    ack.checked=false;status.textContent="Select a test shipping service and confirm the policies.";
   }catch(e){status.textContent=e.message||"Test rates unavailable.";}
   finally{busy=false;update();}
  };
  button.onclick=async()=>{
   if(button.disabled||!matches())return;
   busy=true;update();status.textContent="Creating or recovering sandbox checkout…";
   try{
    if(!active()){
     record={...record,attempt_id:record.attempt_id||crypto.randomUUID(),state:"creating",mode:mode.value,rate_id:rates.value};write(record);
    }
    const d=await call({action:"mixed-checkout",attempt_id:record.attempt_id,quote_id:record.quote.quote_id,cart_fingerprint:record.quote.cart_fingerprint,rate_id:record.rate_id,mode:record.mode,confirm_test_only:true,policy_acknowledged:true,policy_version:"2026-12-21.prelaunch-v1",policy_language:document.documentElement.lang==="es-MX"?"es-MX":"en"});
    if(d.attempt_id!==record.attempt_id)throw Error("Test checkout requires reconciliation.");
    if(d.state==="terminal"){localStorage.removeItem(key);record=null;selectRates();status.textContent="Previous test order settled. Get new shipping rates.";return;}
    if(d.state==="retryable"){record={...record,state:"retryable"};write(record);status.textContent="No reservation exists. Get fresh test shipping rates and retry.";return;}
    if(d.state!=="ready")throw Error("Test checkout requires reconciliation.");
    const url=new URL(d.url);if(url.origin!=="https://checkout.stripe.com"||!url.pathname.includes("cs_test_"))throw Error("Unexpected test redirect.");
    record={...record,state:"ready"};write(record);location.assign(url.href);
   }catch(e){status.textContent=e.message||"Test checkout requires reconciliation.";}
   finally{busy=false;ack.checked=false;update();}
  };
 }
 call({action:"configuration"}).then(async d=>{if(d.mixed_checkout_enabled===true)await setupMixed();panel.hidden=false;update();}).catch(()=>{panel.remove();});
})();