import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
const origin="https://shopcopessupply.com";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST"||req.headers.get("origin")!==origin)return out({error:"Forbidden"},403);
    try{
        const base=Deno.env.get("SUPABASE_URL")!;
        const auth={apikey:Deno.env.get("SUPABASE_ANON_KEY")!,Authorization:req.headers.get("Authorization")||""};
        const user=await fetch(base+"/auth/v1/user",{headers:auth});
        if(!user.ok||(await user.json()).id!=="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4" || !hasOwnerAal2Claim(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""))return out({error:"Owner login required"},403);
        const response=await fetch(base+"/rest/v1/owner_alerts?kind=eq.stock&select=email_status,phone_status&order=created_at.desc&limit=20",{headers:auth});
        if(!response.ok)throw Error("Inventory alerts unavailable");
        const rows=await response.json();
        const pending=rows.filter(row=>row.email_status==="pending"||row.phone_status==="pending").length;
        const failed=rows.filter(row=>["failed","unconfigured","unconfirmed"].includes(row.email_status)||["failed","unconfigured","unconfirmed"].includes(row.phone_status)).length;
        return out({pending,failed,sent:0});
    }catch{return out({error:"Inventory notification check failed"},503);}
});