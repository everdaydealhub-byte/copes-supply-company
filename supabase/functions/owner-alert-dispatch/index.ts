import {createClient} from "npm:@supabase/supabase-js@2.49.4";

const site="https://shopcopessupply.com";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const table="owner_alerts";
const policy="owner_alert_preferences";
const fields="id,kind,target_id,title,message,created_at,email_status,phone_status,email_provider_id,phone_provider_id";
const emailKey=Deno.env.get("RESEND_API_KEY");
const pushToken=Deno.env.get("PUSHOVER_API_TOKEN");
const pushUser=Deno.env.get("PUSHOVER_USER_KEY");
const emailUrl="https://api.resend.com/emails";
const result=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const deadline=()=>new Date(Date.now()+65000).toISOString();
const flag=()=>new Date().toISOString();
async function matches(expected:string,provided:string){
    if(!/^[a-f0-9]{64}$/.test(provided))return false;
    const enc=new TextEncoder();
    const a=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(expected)));
    const b=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(provided)));
    let mismatch=0;
    for(let i=0;i<a.length;i++)mismatch|=a[i]^b[i];
    return mismatch===0;
}
async function provider(url:string,request:RequestInit){
    try{
        const response=await fetch(url,{...request,signal:AbortSignal.timeout(5500)});
        return {ok:response.ok,status:response.status,body:await response.json().catch(()=>({}))};
    }catch{return {ok:false,status:0,body:{}};}
}

Deno.serve(async req=>{
    if(req.method!=="POST")return result(405,{error:"method"});
    const header=req.headers.get("X-Alert-Worker")||"";
    if(!/^[a-f0-9]{64}$/.test(header))return result(403,{error:"forbidden"});
    const {data:config}=await db.from("owner_alert_worker_config").select("secret").eq("singleton",true).single();
    if(!config||!await matches(config.secret,header))return result(403,{error:"forbidden"});
    const {data:preferences,error:preferencesError}=await db.from(policy).select("kind,email,phone");
    if(preferencesError)return result(503,{error:"preferences unavailable"});
    const settings=new Map(preferences.map(p=>[p.kind,p]));
    const eligible="email_status.eq.pending,phone_status.eq.pending,email_status.eq.accepted";
    const ready=(q:any)=>q.or("lease_until.is.null,lease_until.lt."+flag());
    const {data:items,error}=await ready(db.from(table).select(fields).or(eligible).order("created_at").limit(12));
    if(error)return result(503,{error:"queue unavailable"});
    let processed=0;
    // Bound each run to less than the dispatch interval, even when either provider is slow.
    const started=Date.now();
    for(const item of items){
        if(Date.now()-started>30000)break;
        const {data:row}=await ready(db.from(table).update({lease_until:deadline()}).eq("id",item.id)
            .eq("email_status",item.email_status).eq("phone_status",item.phone_status)).select(fields).maybeSingle();
        if(!row)continue;
        const prefs=settings.get(row.kind)??{email:true,phone:true};
        const url=site+"/admin.html?alert_kind="+encodeURIComponent(row.kind)+"&alert_target="+encodeURIComponent(row.target_id);
        const patch:Record<string,unknown>={lease_until:null};
        if(row.email_status==="pending"){
            if(!prefs.email)patch.email_status="disabled";
            else if(!emailKey)patch.email_status="unconfigured";
            else{
                const send=await provider(emailUrl,{method:"POST",headers:{
                    Authorization:"Bearer "+emailKey,"Content-Type":"application/json","Idempotency-Key":"owner-alert-"+row.id
                },body:JSON.stringify({from:"Cope's Supply Notifications <quotes@notify.shopcopessupply.com>",to:["everdaydealhub@gmail.com"],subject:"Cope's Supply — "+row.title,text:row.message+"\n"+url})});
                if(send.ok&&typeof send.body.id==="string"){patch.email_status="accepted";patch.email_provider_id=send.body.id;patch.lease_until=deadline();}
                else patch.email_status=send.status>=400&&send.status<500&&send.status!==429?"failed":"pending";
            }
        }else if(row.email_status==="accepted"&&emailKey&&row.email_provider_id){
            const delivery=await provider(emailUrl+"/"+encodeURIComponent(row.email_provider_id),{headers:{Authorization:"Bearer "+emailKey}});
            const event=delivery.body.last_event;
            if(delivery.ok&&["delivered","opened","clicked"].includes(event))patch.email_status="delivered";
            else if(delivery.ok&&["bounced","complained","failed","suppressed"].includes(event))patch.email_status="failed";
            else if(Date.now()-Date.parse(row.created_at)>86400000)patch.email_status="unconfirmed";
            else patch.lease_until=new Date(Date.now()+180000).toISOString();
        }
        if(row.phone_status==="pending"){
            if(!prefs.phone)patch.phone_status="disabled";
            else if(!pushToken||!pushUser)patch.phone_status="unconfigured";
            else{
                const send=await provider("https://api.pushover.net/1/messages.json",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
                    body:new URLSearchParams({token:pushToken,user:pushUser,title:"Cope’s Supply — "+row.title,message:row.message,url,url_title:"Owner dashboard"})});
                if(send.ok&&send.body.status===1){patch.phone_status="accepted";patch.phone_provider_id=send.body.request??null;}
                else patch.phone_status=send.status===429||send.status>=500?"pending":send.status===0?"unconfirmed":"failed";
            }
        }
        const {error:save}=await db.from(table).update(patch).eq("id",row.id);
        if(!save)processed++;
    }
    return result(200,{processed});
});