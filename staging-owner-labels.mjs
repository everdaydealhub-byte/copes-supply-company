const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
const publicKey="__COPE_STAGING_SUPABASE_ANON_KEY__";
const el=id=>document.getElementById(id);
const db=window.supabase.createClient(STAGE,publicKey,{auth:{storageKey:"copes-staging-owner-label-auth-v1",persistSession:false,autoRefreshToken:true,detectSessionInUrl:false}});
let busy=false, rows=[], generation=0;
const labelKey=r=>r.order_id+":"+r.parcel_index;
const msg=s=>el("jobStatus").textContent=s;
async function request(action,r){
 const {data:{session}}=await db.auth.getSession();
 if(!session)throw Error("Sign in again.");
 const response=await fetch(STAGE+"/functions/v1/staging-owner-label-read",{method:"POST",headers:{apikey:publicKey,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify(action==="list"?{action}:{action,order_id:r.order_id,parcel_index:r.parcel_index}),cache:"no-store"});
 if(!response.ok){let error;try{error=(await response.json()).error;}catch{}throw Error(error||"Existing labels unavailable.");}
 return action==="pdf"?response.blob():response.json();
}
function buttons(){
 el("batch").disabled=busy||!el("labels").querySelector("input:checked");
 el("refresh").disabled=busy;el("logoutButton").disabled=busy;
 for(const b of el("labels").querySelectorAll("button,input"))b.disabled=busy;
}
function clear(){generation++;rows=[];el("labels").replaceChildren();el("workspace").hidden=true;el("signin").hidden=false;el("enroll").hidden=true;msg("");clearDashboard();}
async function refresh(){
 if(busy)return;busy=true;buttons();msg("Loading existing test labels…");
 const current=generation;
 try{
  const {labels}=await request("list");if(current!==generation)return;
  rows=labels;const root=el("labels");root.replaceChildren();
  for(const r of rows){
   const card=document.createElement("article"), title=document.createElement("strong"), label=document.createElement("label"), check=document.createElement("input"), print=document.createElement("button");
   title.textContent="Order "+r.order_id+" — Parcel "+(r.parcel_index+1);
   const track=document.createElement("p");track.textContent="Tracking: "+r.tracking_number;
   check.type="checkbox";check.value=labelKey(r);check.addEventListener("change",buttons);
   label.append(check,document.createTextNode("Select label"));
   print.type="button";print.textContent="Print Wirelessly";print.onclick=()=>printLabels([r]);card.append(title,track,label,print);root.append(card);
  }
  msg(rows.length?rows.length+" existing test label(s).":"No existing mixed-cart labels found.");
 }catch(e){rows=[];el("labels").replaceChildren();msg(e.message);}finally{busy=false;buttons();}
}
async function printLabels(selected){
 if(busy||!selected.length)return;
 if(selected.length>20){msg("Select no more than 20 labels at a time.");return;}
 busy=true;buttons();let sent=0;const current=generation;
 try{
  // Retrieve the complete set before printing any label; stop on failure.
  const blobs=[];for(const r of selected)blobs.push(await request("pdf",r));
  if(!window.storeBluetoothLabels)throw Error("Wireless printer controls not ready.");
  for(const blob of blobs){if(current!==generation)throw Error("Owner session ended.");msg("Sending label "+(sent+1)+" of "+blobs.length+"…");await window.storeBluetoothLabels.print(()=>Promise.resolve(blob));sent++;}
  msg("Sent "+sent+" label(s). Check your printer.");
 }catch(e){msg("Stopped after "+sent+" completed send(s). "+e.message+" Check the printer before retrying.");}finally{busy=false;buttons();}
}
el("refresh").onclick=refresh;el("batch").onclick=()=>{const keys=new Set([...el("labels").querySelectorAll("input:checked")].map(x=>x.value));return printLabels(rows.filter(r=>keys.has(labelKey(r))));};
el("logoutButton").onclick=async()=>{clear();await db.auth.signOut({scope:"local"});};
el("login").onsubmit=async e=>{
 e.preventDefault();const submit=e.submitter;submit.disabled=true;el("authStatus").textContent="Signing in…";
 try{
  const {error}=await db.auth.signInWithPassword({email:el("email").value.trim(),password:el("password").value});
  el("password").value="";if(error)throw Error("Staging sign-in failed.");
  const assurance=await db.auth.mfa.getAuthenticatorAssuranceLevel();if(assurance.error)throw assurance.error;
  if(assurance.data.nextLevel!=="aal2"){
   // Enrollment is self-service; it does not grant owner access. Server mapping still required.
   el("enroll").hidden=false;window.ownerMfa.mount(db,el("enroll"));
   el("authStatus").textContent="Enroll your staging authenticator, then sign in again.";return;
  }
  await window.ownerMfa.confirmSignIn(db);
  const {data,error:gateError}=await db.rpc("staging_owner_authorized");if(gateError||data!==true)throw Error("This staging account is not mapped to the owner.");
  el("signin").hidden=true;el("workspace").hidden=false;el("authStatus").textContent="Authorized staging owner.";await Promise.all([refresh(),loadCatalog()]);
 }catch(e){el("authStatus").textContent=e.message;el("password").value="";await db.auth.signOut({scope:"local"});clear();}finally{submit.disabled=false;}
};
db.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT")clear();});

// Staging-only management, using the existing authenticated owner session.
const field=(form,name)=>form.elements.namedItem(name);
const val=(form,name)=>field(form,name).value.trim();
const numberOrNull=(form,name)=>val(form,name)===""?null:Number(val(form,name));
const productEditor=el("productEditor"),boxEditor=el("boxEditor");
let editingProduct=null,editingBox=null,sharedExpected=null,managementBusy=false,pictureVersion=0;
const joint=p=>/joint.?protect/i.test([p.sku,p.name,p.category,p.description].join(" "))||/^jp[-_ ]/i.test(p.sku);
const money=n=>"$"+(Number(n)/100).toFixed(2);
const text=(tag,value)=>{const x=document.createElement(tag);x.textContent=value;return x};
function button(label,fn){const x=text("button",label);x.type="button";x.onclick=fn;return x;}
function setStatus(id,value){el(id).textContent=value;}
function clearDashboard(){
 pictureVersion++;editingProduct=editingBox=null;sharedExpected=null;
 for(const id of ["catalogList","orderList","boxList","sharedStock","catalogStatus","boxStatus","orderStatus"])el(id).replaceChildren();
 for(const f of [productEditor,boxEditor,el("sharedForm")])f.reset();productEditor.querySelector("button[type=submit]").disabled=false;
 productEditor.hidden=boxEditor.hidden=true;el("productPreview").hidden=true;el("productPreview").removeAttribute("src");
}
async function ownerRequest(status,fn){
 if(managementBusy||el("workspace").hidden)return;
 managementBusy=true;const current=generation;
 try {const {data,error}=await db.rpc("staging_owner_authorized");if(error||data!==true)throw Error("Sign in with owner MFA again.");
  if(current!==generation)return;await fn(current);}
 catch(e){if(current===generation)setStatus(status,e.message||"Operation failed.");}
 finally{managementBusy=false;}
}
async function catalogData(current){
 const [p,s]=await Promise.all([db.from("products").select("*").order("name"),db.rpc("staging_owner_shared_stock")]);
 if(p.error||s.error)throw p.error||s.error;
 if(current!==generation)return;
 const root=el("catalogList");root.replaceChildren();
 for(const row of p.data){const item=document.createElement("article");item.append(text("strong",row.name),text("p",row.sku+" · $"+Number(row.price).toFixed(2)+" · "+(joint(row)?"Shared stock":row.stock_quantity+" in stock")+" · "+(!row.active?"Hidden":row.out_of_stock?"Out of stock":"Active")),button("Edit product",()=>openProduct(row)));root.append(item);}
 const stock=s.data?.[0];if(!stock)throw Error("Shared inventory unavailable.");
 sharedExpected=stock.on_hand;el("sharedQty").value=stock.on_hand;setStatus("sharedStock",stock.on_hand+" pieces on hand · "+stock.reserved+" reserved");
}
const loadCatalog=()=>ownerRequest("catalogStatus",async current=>{await catalogData(current);if(current===generation)setStatus("catalogStatus","Test catalog loaded.");});
const packageFields=["packed_weight_oz","box_length_in","box_width_in","box_height_in","bagged_weight_oz"];
function safePicture(value){return !value||window.categoryPictures?.validImage(value)||/^\/staging-assets\/product-[12]\.jpg$/.test(value)||(/^https:\/\//i.test(value)&&value.length<=2048);}
function previewPicture(){const v=val(productEditor,"image_url"),img=el("productPreview");img.hidden=!v||!safePicture(v);if(img.hidden)img.removeAttribute("src");else img.src=v;}
function openProduct(p=null){
 if(managementBusy||el("workspace").hidden)return;pictureVersion++;editingProduct=p;productEditor.reset();productEditor.querySelector("button[type=submit]").disabled=false;
 for(const key of ["sku","name","category","description","price","stock_quantity","image_url",...packageFields])field(productEditor,key).value=p?.[key]??(key==="stock_quantity"?0:"");
 field(productEditor,"sku").readOnly=!!p;
 field(productEditor,"stock_quantity").readOnly=!!p&&joint(p);
 field(productEditor,"listing").value=p?.active?(p.out_of_stock?"out":"active"):"hidden";
 setStatus("productHeading",p?"Edit product":"Add product");productEditor.hidden=false;previewPicture();productEditor.scrollIntoView({block:"nearest"});
}
el("newProduct").onclick=()=>openProduct();
el("cancelProduct").onclick=()=>{pictureVersion++;productEditor.hidden=true;editingProduct=null;};
el("catalogRefresh").onclick=loadCatalog;
field(productEditor,"image_url").addEventListener("change",previewPicture);
el("productFile").onchange=async e=>{
 const f=e.target.files?.[0];if(!f)return;const version=++pictureVersion,current=generation,submit=productEditor.querySelector('button[type=submit]');submit.disabled=true;
 try{const data=await window.categoryPictures.compress(f);if(version!==pictureVersion||current!==generation)return;field(productEditor,"image_url").value=data;previewPicture();setStatus("catalogStatus","Picture ready. Save the product to keep it.");}
 catch(err){if(version===pictureVersion&&current===generation)setStatus("catalogStatus",err.message);}
 finally{if(version===pictureVersion)submit.disabled=false;e.target.value="";}
};
productEditor.onsubmit=e=>{e.preventDefault();const previous=editingProduct;return ownerRequest("catalogStatus",async current=>{
 const row={};for(const k of ["sku","name","category","description","image_url"])row[k]=val(productEditor,k);
 row.price=Number(val(productEditor,"price"));row.stock_quantity=Number(val(productEditor,"stock_quantity"));
 for(const k of packageFields)row[k]=numberOrNull(productEditor,k);
 row.active=val(productEditor,"listing")!=="hidden";row.out_of_stock=val(productEditor,"listing")==="out";
 if(!row.sku||!row.name||!row.category||!row.description||!safePicture(row.image_url)||!Number.isSafeInteger(row.stock_quantity)||row.stock_quantity<0||!Number.isFinite(row.price)||row.price<=0)throw Error("Check product fields.");
 if(row.image_url==="")row.image_url=null;
 if(joint(row))row.stock_quantity=previous?.stock_quantity??0;
 let result;if(previous){delete row.sku;result=await db.from("products").update(row).eq("id",previous.id).eq("stock_quantity",previous.stock_quantity).select("id");}
 else result=await db.from("products").insert({...row,id:crypto.randomUUID()}).select("id");
 if(result.error)throw result.error;if(!result.data?.length)throw Error("Inventory changed elsewhere. Refresh before saving.");
 if(current!==generation)return;productEditor.hidden=true;editingProduct=null;await catalogData(current);if(current===generation)setStatus("catalogStatus","Test product saved.");
});};
el("sharedForm").onsubmit=e=>{e.preventDefault();const expected=sharedExpected,n=Number(el("sharedQty").value);if(expected===null)return;return ownerRequest("catalogStatus",async current=>{
 if(!Number.isSafeInteger(n)||n<0||n>1000000)throw Error("Enter a whole number of pieces.");
 const {error}=await db.rpc("staging_owner_set_shared_stock",{p_expected:expected,p_new:n});if(error)throw error;
 await catalogData(current);if(current===generation)setStatus("catalogStatus","Test shared stock saved.");});};
const boxFields=["length_in","width_in","height_in","inner_length_in","inner_width_in","inner_height_in","empty_oz","max_packed_oz","protector_capacity"];
function openBox(b=null){if(managementBusy||el("workspace").hidden)return;editingBox=b;boxEditor.reset();field(boxEditor,"name").value=b?.name??"";field(boxEditor,"package_type").value=b?.package_type??"box";for(const k of boxFields)field(boxEditor,k).value=b?.[k]??"";boxEditor.hidden=false;}
async function boxData(current){const {data,error}=await db.from("shipping_boxes").select("*").order("name");if(error)throw error;if(current!==generation)return;const root=el("boxList");root.replaceChildren();for(const b of data){const a=document.createElement("article");a.append(text("strong",b.name),text("p",b.length_in+" × "+b.width_in+" × "+b.height_in+" in · "+b.empty_oz+" oz empty · "+b.max_packed_oz+" oz max"),button("Edit package",()=>openBox(b)));root.append(a);}setStatus("boxStatus",data.length?data.length+" shipping packages":"No shipping packages saved.");}
el("newBox").onclick=()=>openBox();el("cancelBox").onclick=()=>{boxEditor.hidden=true;editingBox=null;};el("boxRefresh").onclick=()=>ownerRequest("boxStatus",boxData);
boxEditor.onsubmit=e=>{e.preventDefault();const previous=editingBox;return ownerRequest("boxStatus",async current=>{
 const row={name:val(boxEditor,"name"),package_type:val(boxEditor,"package_type")};for(const k of boxFields)row[k]=numberOrNull(boxEditor,k);
 const r=previous?await db.from("shipping_boxes").update(row).eq("id",previous.id).select("id"):await db.from("shipping_boxes").insert(row).select("id");if(r.error)throw r.error;if(!r.data?.length)throw Error("Shipping package not saved.");
 if(current!==generation)return;boxEditor.hidden=true;editingBox=null;await boxData(current);if(current===generation)setStatus("boxStatus","Test shipping package saved.");
});};
el("orderRefresh").onclick=()=>ownerRequest("orderStatus",async current=>{
 const {data,error}=await db.rpc("staging_owner_orders");if(error)throw error;if(current!==generation)return;const root=el("orderList");root.replaceChildren();
 for(const o of data){const a=document.createElement("article");a.append(text("strong",o.status.toUpperCase()+" · "+money(o.subtotal_cents+o.shipping_cents+o.tax_cents)),text("p",new Date(o.created_at).toLocaleString()+" · "+(o.user_id?"Registered":"Guest")+" · "+o.id),text("p","Items: "+(Array.isArray(o.items)?o.items.map(i=>(i.name||i.sku)+" × "+i.quantity).join(", "):"Unavailable")),text("p","Merchandise "+money(o.subtotal_cents)+" · Shipping "+money(o.shipping_cents)+" · Tax "+money(o.tax_cents)),text("p","Fulfillment: "+(o.fulfillment_status||"Not shipped")+(o.tracking_number?" · "+o.tracking_number:"")));root.append(a);}
 setStatus("orderStatus",data.length+" test orders. Existing labels are printed below.");
});
