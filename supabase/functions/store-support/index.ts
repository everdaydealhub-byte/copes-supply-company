import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const site = "https://shopcopessupply.com";
const ownerId = "a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4";
const ownerEmail = "everdaydealhub@gmail.com";
const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, secret, {auth:{persistSession:false}});
const table = "store_support_requests";
const followups = "store_support_followups";
const maxPhotos = 10;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const privateText = /@|https?:|www\.|(?:\+?\d[\s().-]*){10,}/i;
const encoder = new TextEncoder();
const macKey = crypto.subtle.importKey("raw", encoder.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign","verify"]);
const cors = {"Access-Control-Allow-Origin":site,"Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS",Vary:"Origin"};
const replyFields = "id,product_id,kind,language,email,body,state,reply,public_question,created_at,notified_at,owner_notified_at";
const clean = (value:unknown) => typeof value==="string" ? value.trim() : "";
const out = (data:unknown,status=200) => new Response(JSON.stringify(data), {status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const validLength = (text:string,min:number,max:number) => text.length >= min && text.length <= max;

async function signature(context:string) {
    const signed = await crypto.subtle.sign("HMAC",await macKey,encoder.encode(context));
    return Array.from(new Uint8Array(signed),byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function access(id:string,token:string) {
    if (!/^[0-9a-f]{64}$/.test(token)) return false;
    const bytes = new Uint8Array(token.match(/../g)!.map(pair=>parseInt(pair,16)));
    return crypto.subtle.verify("HMAC",await macKey,bytes,encoder.encode("support-ticket:"+id));
}
async function mail(to:string,subject:string,text:string,key:string) {
    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) return false;
    try {
        const r=await fetch("https://api.resend.com/emails",{
            method:"POST",
            headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json","Idempotency-Key":key},
            body:JSON.stringify({from:"Cope's Supply Company <quotes@notify.shopcopessupply.com>",to:[to],subject,text}),
            signal:AbortSignal.timeout(6000)
        });
        return r.ok;
    } catch {
        return false;
    }
}
function validPhoto(value:unknown) {
    if (typeof value!=="string" || value.length>320000 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
    try {
        const bytes=atob(value);
        return bytes.length<=240000 && bytes.endsWith("\xff\xd9");
    } catch {
        return false;
    }
}
function validPhotos(value:unknown): value is string[] {
    return Array.isArray(value) && value.length<=maxPhotos && value.every(validPhoto);
}
async function owner(req:Request) {
    const token=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return false;
    const {data,error}=await db.auth.getUser(token);
    return !error && data.user?.id===ownerId;
}
async function readBody(req:Request) {
    const reader=req.body?.getReader();
    if (!reader) throw Error("invalid");
    const decoder=new TextDecoder();
    let length=0, text="";
    for (;;) {
        const {done,value}=await reader.read();
        if(done) break;
        length+=value.byteLength;
        if(length>3250000){await reader.cancel();throw Error("too_large");}
        text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
}

Deno.serve(async (req) => {
    if(req.headers.has("Origin") && req.headers.get("Origin")!==site) return out({error:"forbidden"},403);
    if(req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
    if(req.method!=="POST") return out({error:"method"},405);
    let input;
    try { input=await readBody(req); }
    catch(error) {const large=error instanceof Error && error.message==="too_large";return out({error:large?"too_large":"invalid"},large?413:400);}
    if(!input || typeof input!=="object") return out({error:"invalid"},400);

    try {
        if(input.action==="list") {
            const product=clean(input.product_id);
            if(product&&!uuid.test(product))return out({error:"invalid"},400);
            let query=db.from(table).select("id,language,public_question,reply").eq("state","public").order("created_at",{ascending:false}).limit(50);
            query=product?query.eq("kind","product").eq("product_id",product):query.eq("kind","technical");
            const {data,error}=await query;
            if(error)throw error;
            return out({rows:data});
        }
        if(input.action==="submit") {
            if(clean(input.website)) return out({error:"invalid"},400);
            const email=clean(input.email).toLowerCase(),body=clean(input.body);
            const product=clean(input.product_id);
            const photos=input.photos??[];
            if(!emailPattern.test(email)||email.length>254||!validLength(body,10,2000)||
                !validPhotos(photos)||(product&&!uuid.test(product))) return out({error:"invalid"},400);
            if(product){
                const {data,error}=await db.from("products").select("id").eq("id",product).eq("active",true).maybeSingle();
                if(error)throw error;
                if(!data)return out({error:"invalid"},400);
            }
            const ip=req.headers.get("cf-connecting-ip")||req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")?.split(",")[0].trim()||"unknown";
            const rate_key=await signature("support-rate:"+ip.slice(0,80));
            const language=input.language==="es-MX"?"es-MX":"en";
            const {data,error}=await db.from(table).insert({kind:product?"product":"technical",product_id:product||null,email,body,photos,language,rate_key}).select("id").single();
            if(error?.message==="support_rate_limited")return out({error:"rate_limited"},429);
            if(error)throw error;
            const ticket=data.id+"."+await signature("support-ticket:"+data.id);
            if(await mail(ownerEmail,product?"New product question":"New technical support request",
                "A customer submitted a new request. Sign in and open Product Q&A & Support to review it.\n"+site+"/admin.html","store-support-owner-"+data.id)){
                await db.from(table).update({owner_notified_at:new Date().toISOString()}).eq("id",data.id);
            }
            return out({ticket},201);
        }

        const id=clean(input.id);
        if(input.action==="ticket"||input.action==="follow_up"){
            if(!uuid.test(id)||!await access(id,clean(input.token)))return out({error:"not_found"},404);
            const {data,error}=await db.from(table).select("state,reply,language,reply_photos").eq("id",id).maybeSingle();
            if(error)throw error;
            if(!data||data.state==="rejected")return out({error:"not_found"},404);
            if(input.action==="follow_up"){
                const body=clean(input.body),photos=input.photos??[];
                if(clean(input.website)||body.length>2000||!validPhotos(photos)||(!body&&!photos.length))
                    return out({error:"invalid"},400);
                const {data:followup,error:writeError}=await db.from(followups)
                    .insert({request_id:id,body,photos}).select("id").single();
                if(writeError?.message==="support_rate_limited")return out({error:"rate_limited"},429);
                if(writeError)throw writeError;
                await mail(ownerEmail,"New support follow-up","A customer added a follow-up. In Product Q&A & Support, select Recent follow-ups.\n"+site+"/admin.html","store-support-followup-"+followup.id);
                return out({saved:true},201);
            }
            const answered=["private","public"].includes(data.state);
            return out({reply:answered?data.reply:null,photos:answered?data.reply_photos:[],language:data.language});
        }

        if(!await owner(req))return out({error:"forbidden"},403);
        if(input.action==="inbox"){
            let query=db.from(table).select(replyFields).order("created_at",{ascending:false}).limit(60);
            if(input.state==="followups"){
                const {data:recent,error:recentError}=await db.from(followups).select("request_id").order("created_at",{ascending:false}).limit(60);
                if(recentError)throw recentError;
                const ids=[...new Set(recent.map(item=>item.request_id))];
                if(!ids.length)return out({rows:[]});
                query=query.in("id",ids);
            } else if(["pending","private","public","rejected"].includes(input.state))query=query.eq("state",input.state);
            const {data,error}=await query;
            if(error)throw error;
            return out({rows:data});
        }
        if(!uuid.test(id))return out({error:"invalid"},400);
        if(input.action==="followups"){
            const {data,error}=await db.from(followups).select("id,body,created_at").eq("request_id",id).order("created_at",{ascending:false}).limit(50);
            if(error)throw error;
            return out({rows:data});
        }
        if(input.action==="photos"){
            const followup=clean(input.followup);
            if(followup&&!uuid.test(followup))return out({error:"invalid"},400);
            const query=followup?db.from(followups).select("photos").eq("id",followup).eq("request_id",id):
                db.from(table).select("photos,reply_photos").eq("id",id);
            const {data,error}=await query.single();
            if(error)throw error;
            return out(data);
        }
        if(input.action==="moderate"){
            const state=clean(input.state),reply=clean(input.reply),question=clean(input.public_question);
            if(state==="rejected"||state==="pending"){
                const {error}=await db.from(table).update({state,public_question:null,reply:null,reply_photos:[]}).eq("id",id);
                if(error)throw error;
                return out({saved:true});
            }
            if(!["public","private"].includes(state)||!validLength(reply,2,4000))return out({error:"invalid"},400);
            if(state==="public" && (input.redacted!==true||!validLength(question,10,2000)||privateText.test(question)||privateText.test(reply)))
                return out({error:"public_privacy"},400);
            const update: {state:string;reply:string;public_question:string|null;reply_photos?:string[]}={state,reply,public_question:state==="public"?question:null};
            if(input.photos!==undefined){
                if(!validPhotos(input.photos))return out({error:"invalid"},400);
                update.reply_photos=input.photos;
            }
            const {data,error}=await db.from(table).update(update).eq("id",id).select("email,language,notified_at").single();
            if(error)throw error;
            const {data:latest,error:followupError}=await db.from(followups).select("id,created_at").eq("request_id",id).order("created_at",{ascending:false}).limit(1).maybeSingle();
            if(followupError)return out({saved:true,notified:false});
            if(data.notified_at&&(!latest||Date.parse(data.notified_at)>=Date.parse(latest.created_at)))return out({saved:true,notified:true});
            const ticket=site+"/support.html#"+id+"."+await signature("support-ticket:"+id);
            const spanish=data.language==="es-MX";
            const notified=await mail(data.email,spanish?"Ya hay una respuesta de Cope's Supply":"Cope's Supply has replied",
                (spanish?"Consulta tu respuesta en este enlace privado. No compartas el enlace.\n":"Read your reply using this private link. Please keep the link private.\n")+ticket,"store-support-reply-"+(latest?.id||id));
            if(notified)await db.from(table).update({notified_at:new Date().toISOString()}).eq("id",id);
            return out({saved:true,notified});
        }
        return out({error:"invalid"},400);
    } catch {
        return out({error:"unavailable"},503);
    }
});
