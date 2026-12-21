import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(process.argv[2]||new URL("../customer-account.js",import.meta.url),"utf8");
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.value="";this.textContent="";this.hidden=false;this.disabled=false;}
 append(...items){this.children.push(...items);}
 replaceChildren(...items){this.children=items;}
 setAttribute(key,val){this[key]=val;}
 remove(){}
}
const find=(el,p)=>p(el)?el:el.children.map(c=>find(c,p)).find(Boolean);
const settle=()=>new Promise(r=>setImmediate(r));
const fakeUser={id:"synthetic-stage-user",email:"test@example.invalid"};
async function build({mode="",allowed=true,codeOkay=true,responseId=fakeUser.id,language="en"}={}){
 const sections={"customer-auth":new Element("div"),"customer-dashboard":new Element("div"),"customer-status":new Element("p")};
 const calls=[];let verified=false;
 const db={auth:{
  resetPasswordForEmail:async(email,opts)=>{calls.push(["request",email,opts.redirectTo]);return {error:null};},
  verifyOtp:async(params)=>{calls.push(["verify",params.type,params.email,params.token.length]);if(!codeOkay)return {error:{code:"otp_expired"},data:{session:null,user:null}};verified=true;return {error:null,data:{session:{},user:{id:responseId}}};},
  updateUser:async({password})=>{calls.push(["update",password.length]);return {error:null};},
  signOut:async({scope})=>{calls.push(["signout",scope]);verified=false;return {error:null};},
 }};
 const api={client:async()=>db,verify:async()=>allowed&&verified?fakeUser:null};
 const ctx={window:{copeCustomer:api,addEventListener(){}},document:{documentElement:{lang:language},getElementById:k=>sections[k],querySelector:()=>new Element("h1"),createElement:k=>new Element(k)},location:{href:"https://staging-preview.copes-supply-company.pages.dev/account"+(mode?"?mode="+mode:"")},history:{replaceState(){}},URL,URLSearchParams,TextEncoder};
 vm.runInNewContext(source,ctx);await settle();
 const root=sections["customer-auth"],heading=()=>find(root,e=>e.tagName==="h2")?.textContent;
 const input=(type)=>find(root,e=>e.tagName==="input"&&e.type===type);
 const click=(label)=>find(root,e=>e.tagName==="button"&&e.textContent===label).onclick();
 const submit=async()=>{await find(root,e=>e.tagName==="form").onsubmit({preventDefault(){}});await settle();};
 return {calls,heading,input,click,submit,status:sections["customer-status"]};
}
let c=await build({mode:"recovery-code"});assert.equal(c.heading(),"Enter your recovery code");assert.equal(c.calls.length,0);assert.equal(c.input("text").autocomplete,"one-time-code");assert.equal(c.input("password"),undefined);
c.input("email").value=fakeUser.email;c.input("text").value="123456";await c.submit();assert.equal(c.heading(),"Choose a new password");assert.deepEqual(c.calls[0],["verify","recovery",fakeUser.email,6]);assert.equal(c.calls.some(x=>x[0]==="update"),false);
c.input("password").value="short";await c.submit();assert.equal(c.calls.some(x=>x[0]==="update"),false);c.input("password").value="synthetic-test-password";await c.submit();assert.equal(c.heading(),"Sign in");assert.deepEqual(c.calls.slice(-2),[["update",23],["signout","local"]]);assert.match(c.status.textContent,/Password updated/);
let deny=await build({mode:"recovery-code",allowed:false});deny.input("email").value=fakeUser.email;deny.input("text").value="123456";await deny.submit();assert.equal(deny.heading(),"Enter your recovery code");assert.deepEqual(deny.calls.slice(-1),[["signout","local"]]);assert.equal(deny.calls.some(x=>x[0]==="update"),false);
let mismatch=await build({mode:"recovery-code",responseId:"different-user"});mismatch.input("email").value=fakeUser.email;mismatch.input("text").value="123456";await mismatch.submit();assert.equal(mismatch.heading(),"Enter your recovery code");assert.deepEqual(mismatch.calls.slice(-1),[["signout","local"]]);
let invalid=await build({mode:"recovery-code",codeOkay:false});invalid.input("email").value=fakeUser.email;invalid.input("text").value="wrong";await invalid.submit();assert.equal(invalid.calls.length,0);invalid.input("text").value="123456";await invalid.submit();assert.equal(invalid.heading(),"Enter your recovery code");assert.equal(invalid.calls.some(x=>x[0]==="update"),false);
let start=await build();assert.equal(start.heading(),"Sign in");start.click("Forgot password?");assert.equal(start.heading(),"Reset your password");start.input("email").value=fakeUser.email;await start.submit();assert.equal(start.heading(),"Enter your recovery code");assert.equal(start.input("email").value,fakeUser.email);assert.equal(start.calls[0][0],"request");assert.match(start.status.textContent,/If the account exists/);start.click("Request a new code");assert.equal(start.heading(),"Reset your password");assert.equal(start.input("email").value,fakeUser.email);
let es=await build({mode:"recovery-code",language:"es"});assert.equal(es.heading(),"Introduce tu código de recuperación");
console.log("PASS: staged recovery code route, no automatic verification, validated input, one-time recovery verification, allowlist/identity guards, short password rejection, password update & local sign-out, expired code, non-enumerating request & retry, Spanish label.");
