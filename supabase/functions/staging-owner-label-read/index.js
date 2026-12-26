// Read-only proxy. Never sends a Shippo transaction request.
export const STAGE="https://bclnypsfhfmsgyoapjxt.supabase.co";
export const ORIGIN="https://staging-preview.copes-supply-company.pages.dev";
const headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Vary":"Origin"};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,"Content-Type":"application/json"}});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function safeLabel(value){
 try {const u=new URL(value);return u.origin==="https://deliver.goshippo.com"&&!u.username&&!u.password&&!u.hash&&/^\/[0-9a-f]{32}\.pdf$/i.test(u.pathname)&&u.searchParams.has("Signature")&&u.searchParams.has("Expires")&&u.searchParams.has("Key-Pair-Id");}catch{return false;}
}
export function handler(env,fetcher=fetch){return async req=>{
 if(env("SUPABASE_URL")!==STAGE||req.headers.get("origin")!==ORIGIN)return json({error:"Not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Not allowed"},405);
 const auth=req.headers.get("authorization")||"", key=env("SUPABASE_ANON_KEY");
 if(!key||!/^Bearer [^ ]+$/.test(auth))return json({error:"Sign in required"},401);
 try{
  const raw=await req.text();if(raw.length>300)return json({error:"Invalid request"},400);
  const data=JSON.parse(raw);
  if(!(data.action==="list"&&Object.keys(data).length===1)&&
     !(data.action==="pdf"&&Object.keys(data).length===3&&UUID.test(data.order_id||"")&&Number.isInteger(data.parcel_index)&&data.parcel_index>=0&&data.parcel_index<8))return json({error:"Invalid request"},400);
  // Forward the user's bearer token, not a service key. RPC enforces owner + AAL2.
  const rpc=await fetcher(STAGE+"/rest/v1/rpc/staging_owner_read_labels",{method:"POST",headers:{apikey:key,authorization:auth,"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(10000)});
  if(!rpc.ok)return json({error:"Authorized staging owner with MFA required"},403);
  const rows=await rpc.json();if(!Array.isArray(rows))return json({error:"Labels unavailable"},502);
  if(data.action==="list")return json({labels:rows.map(({order_id,parcel_index,tracking_number,created_at})=>({order_id,parcel_index,tracking_number,created_at}))});
  const row=rows.find(r=>r.order_id===data.order_id&&r.parcel_index===data.parcel_index);
  if(!row||!safeLabel(row.label_url))return json({error:"Existing label unavailable"},404);
  // Use the exact signed URL from the journal. Do not modify it, redirect, or buy another label.
  const pdf=await fetcher(row.label_url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!pdf.ok||!/^application\/pdf(?:;|$)/i.test(pdf.headers.get("content-type")||""))return json({error:"Existing PDF unavailable; do not purchase a replacement"},502);
  const limit=2*1024*1024;
  if(Number(pdf.headers.get("content-length"))>limit||!pdf.body)return json({error:"Unexpected PDF response"},502);
  const reader=pdf.body.getReader();let size=0;const chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();return json({error:"Unexpected PDF size"},502);}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  if(new TextDecoder().decode(bytes.subarray(0,5))!=="%PDF-")return json({error:"Invalid PDF response"},502);
  return new Response(bytes,{headers:{...headers,"Content-Type":"application/pdf"}});
 }catch{return json({error:"Existing labels unavailable; no postage requested"},502);}
};}
if(typeof Deno!=="undefined")Deno.serve(handler(k=>Deno.env.get(k)));
