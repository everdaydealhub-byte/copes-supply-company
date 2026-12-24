(() => {
 "use strict";
 const project="https://bclnypsfhfmsgyoapjxt.supabase.co",key="sb_publishable_kvHjU96LE7FzquLXnT2qeQ_z4-B8HXA";
 if(location.hostname!=="staging-preview.copes-supply-company.pages.dev")return;
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const money=c=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format((Number(c)||0)/100);
 const cart=()=>{try{return Object.entries(JSON.parse(localStorage.getItem("copes-cart-v2")||"{}")).map(([sku,quantity])=>({sku,quantity}));}catch{return [];}};
 document.addEventListener("DOMContentLoaded",()=>{
  const db=window.supabase.createClient(project,key,{auth:{storageKey:"copes-owner-auth-v1",persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
  const panel=el("section",undefined,"panel"),title=el("h2","Mixed-cart staging checkout — TEST ONLY");panel.append(title,el("p","Uses Stripe TEST mode and Shippo test rates only. Public checkout and registration remain closed."));
  const status=el("p");status.setAttribute("role","status");panel.append(status);
  const form=el("form");form.className="order-columns";
  const fields={};
  for(const [name,label,value] of [["name","Name","STAGING TEST ONLY"],["line1","Street address","200 4th Ave N"],["line2","Apartment or suite",""],["city","City","Nashville"],["state","State","TN"],["postal_code","ZIP","37219"]]){
   const input=el("input");input.name=name;input.value=value;input.maxLength=name==="state"?2:150;input.required=name!=="line2";input.autocomplete="off";const labelNode=el("label",label);labelNode.append(input);form.append(labelNode);fields[name]=input;
  }
  const rates=el("div"),button=el("button","Calculate mixed-cart test rates");button.type="submit";form.append(button);panel.append(form,rates);
  let quote=null,rate=null;
  const request=async(body)=>{
   const {data:{session}}=await db.auth.getSession();if(!session?.access_token)throw Error("Sign in to the authorized staging account.");
   const response=await fetch(project+"/functions/v1/staging-controlled-checkout",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
   const result=await response.json();if(!response.ok||result.test_only!==true)throw Error(result.error||"Staging request failed.");return result;
  };
  form.onsubmit=async event=>{
   event.preventDefault();button.disabled=true;rates.replaceChildren();status.textContent="Calculating test shipping rates…";
   try{
    const items=cart();if(!items.length)throw Error("Add a mixed cart on the storefront first.");
    const address=Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,input.value.trim()]));address.country="US";
    const result=await request({action:"shipping-rates",items,address,confirm_test_only:true});quote=result.quote_id;rate=null;
    for(const row of result.rates){
     const choose=el("button",row.carrier+" "+row.service+" — "+money(row.cents));choose.type="button";choose.onclick=async()=>{
      rate=row.rate_id;status.textContent="Selected "+row.carrier+" "+row.service+". Creating one Stripe TEST checkout…";choose.disabled=true;
      try{
       const checkout=await request({action:"checkout-mixed",mode:"account",items,address,quote_id:quote,rate_id:rate,confirm_test_only:true,policy_acknowledged:true,policy_version:"2026-12-21.prelaunch-v1",policy_language:"en"});
       const url=new URL(checkout.url);if(url.origin!=="https://checkout.stripe.com"||!url.pathname.includes("cs_test_"))throw Error("Unexpected checkout URL.");location.assign(url.href);
      }catch(error){status.textContent=error.message||"Could not create test checkout.";choose.disabled=false;}
     };rates.append(choose);
    }
    status.textContent="Choose one Shippo test rate. No label or payment is created yet.";
   }catch(error){status.textContent=error.message||"Could not calculate test rates.";}finally{button.disabled=false;}
  };
  const orders=el("div"),refresh=el("button","Refresh staging test orders");refresh.type="button";panel.append(refresh,orders);
  refresh.onclick=async()=>{
   refresh.disabled=true;orders.replaceChildren();status.textContent="Loading staging test orders…";
   try{
    const result=await request({action:"orders"});if(!result.orders.length)orders.append(el("p","No staging test orders."));
    for(const order of result.orders){
     const card=el("article",undefined,"product");card.append(el("strong","TEST ONLY — "+order.status.toUpperCase()+" — "+money(order.total_cents)),el("p",new Date(order.created_at).toLocaleString()+" · "+order.items.length+" line item(s)"));
     for(const item of order.items)card.append(el("p",item.quantity+" × "+item.name+" — "+money(item.unit_cents)+" each"));
     card.append(el("p","Subtotal "+money(order.subtotal_cents)+" · Shipping "+money(order.shipping_cents)+" · Tax "+money(order.tax_cents)));
     if(order.status==="paid"&&!order.label_transaction_id){const label=el("button","Create Shippo test label");label.onclick=async()=>{label.disabled=true;try{await request({action:"label",order_id:order.id});await refresh.onclick();}catch(error){status.textContent=error.message;label.disabled=false;}};card.append(label);}
     if(order.label_transaction_id&&order.fulfillment_status!=="shipped"){const shipped=el("button","Mark test order shipped");shipped.onclick=async()=>{shipped.disabled=true;try{await request({action:"shipped",order_id:order.id});await refresh.onclick();}catch(error){status.textContent=error.message;shipped.disabled=false;}};card.append(shipped);}
     if(order.tracking_number)card.append(el("p","Test tracking: "+order.tracking_number));
     orders.append(card);
    }
    status.textContent="Staging test orders refreshed.";
   }catch(error){status.textContent=error.message||"Could not load staging test orders.";}finally{refresh.disabled=false;}
  };
  (document.querySelector(".owner-main")||document.body).append(panel);
 });
})();
