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
function clear(){generation++;rows=[];el("labels").replaceChildren();el("workspace").hidden=true;el("signin").hidden=false;el("enroll").hidden=true;msg("");}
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
  el("signin").hidden=true;el("workspace").hidden=false;el("authStatus").textContent="Authorized staging owner.";await refresh();
 }catch(e){el("authStatus").textContent=e.message;el("password").value="";await db.auth.signOut({scope:"local"});clear();}finally{submit.disabled=false;}
};
db.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT")clear();});
