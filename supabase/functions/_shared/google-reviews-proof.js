// Purpose-specific, short-lived purchase capability. Never put it in a URL or log.
const encoder=new TextEncoder();
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const key=secret=>crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
export const configured=secret=>typeof secret==="string"&&secret.length>=32;
export async function issueReviewProof(orderId,secret,now=Date.now()){
 if(!configured(secret)||!uuid.test(orderId))return null;
 const body=orderId+"."+Math.floor(now/1000+7200);
 const signature=await crypto.subtle.sign("HMAC",await key(secret),encoder.encode("copes-gcr-v1:"+body));
 return body+"."+Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function verifyReviewProof(proof,secret,now=Date.now()){
 if(!configured(secret)||typeof proof!=="string"||proof.length>120)return null;
 const [id,expiry,mac,...extra]=proof.split(".");
 if(extra.length||!uuid.test(id)||!/^\d{10}$/.test(expiry)||!/^[a-f0-9]{64}$/.test(mac))return null;
 const ttl=Number(expiry)-Math.floor(now/1000);
 if(ttl<=0||ttl>7200)return null;
 const bytes=Uint8Array.from(mac.match(/../g),b=>parseInt(b,16));
 return await crypto.subtle.verify("HMAC",await key(secret),bytes,encoder.encode("copes-gcr-v1:"+id+"."+expiry))?id:null;
}
