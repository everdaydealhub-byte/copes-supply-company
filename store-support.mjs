const api="https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/store-support";
const maxPhotos=10;
const key="sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9";
const language=document.documentElement.lang==="es-MX"?"es-MX":"en";
const t=(en,es)=>language==="es-MX"?es:en;
const el=id=>document.getElementById(id);
function node(tag,text,className){
    const element=document.createElement(tag);
    if(text!==undefined)element.textContent=text;
    if(className)element.className=className;
    return element;
}
function button(text,type="button"){
    const element=node("button",text);
    element.type=type;
    return element;
}
function label(text,input){
    const element=node("label",text);
    element.append(input);
    return element;
}
function status(){
    const element=node("p");
    element.setAttribute("role","status");
    return element;
}
const retentionTable="store_support_attachment_policy",holdsTable="store_support_attachment_holds";
const retentionChoices=[7,14,30];
function attachmentNotice(parent){
    const notice=node("p",t("Customer-uploaded photos normally expire in 7–30 days unless retained for a warranty, return or unresolved issue. Written messages are kept.","Las fotos enviadas por clientes normalmente caducan en 7–30 días, salvo si se conservan por una garantía, devolución o problema sin resolver. Se guardan los mensajes escritos."));
    parent.append(notice);
    fetch(api.split("/functions/")[0]+"/rest/v1/"+retentionTable+"?select=retention_days&singleton=eq.true",{headers:{apikey:key},cache:"no-store",referrerPolicy:"no-referrer"})
    .then(r=>r.ok?r.json():[]).then(rows=>{
        const days=rows[0]?.retention_days;
        if(retentionChoices.includes(days))notice.textContent=t(`Customer-uploaded photos are normally removed after ${days} days unless retained for a warranty, return or unresolved issue. Written messages are kept.`,`Las fotos enviadas por clientes normalmente se eliminan después de ${days} días, salvo si se conservan por una garantía, devolución o problema sin resolver. Se guardan los mensajes escritos.`);
    }).catch(()=>{});
}
async function request(action,details={},owner=false){
    const headers={apikey:key,"Content-Type":"application/json"};
    if(owner){
        const {data:{session}}=await db.auth.getSession();
        if(!session)throw Error("forbidden");
        headers.Authorization="Bearer "+session.access_token;
    }
    const response=await fetch(api,{method:"POST",headers,body:JSON.stringify({action,...details}),cache:"no-store",referrerPolicy:"no-referrer"});
    if(!response.ok){
        const result=await response.json().catch(()=>({}));
        throw Error(result.error||"unavailable");
    }
    return response.json();
}
function errorText(error){
    const messages={
        invalid:t("Check your email, question, and photo format.","Verifica tu correo, pregunta y formato de las fotos."),
        rate_limited:t("Too many recent requests. Please try again in an hour.","Hay demasiadas solicitudes recientes. Intenta nuevamente en una hora."),
        too_large:t("Photos are too large. Choose smaller photos.","Las fotos son demasiado grandes. Elige archivos más pequeños."),
        not_found:t("This support link is unavailable.","Este enlace de atención no está disponible."),
        photo:t("Choose up to 10 JPG, PNG, or WebP photos (15 MB or less each).","Elige hasta 10 fotos JPG, PNG o WebP de 15 MB o menos cada una.")
    };
    return messages[error?.message]||t("Support is temporarily unavailable. Try again later.","El servicio de atención no está disponible por el momento. Intenta más tarde.");
}
async function resize(file){
    if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>15*1024*1024)throw Error("photo");
    let image;
    try {image=await createImageBitmap(file);}
    catch {throw Error("photo");}
    const canvas=node("canvas");
    try {
        const scale=Math.min(1,1200/Math.max(image.width,image.height));
        canvas.width=Math.max(1,Math.round(image.width*scale));
        canvas.height=Math.max(1,Math.round(image.height*scale));
        const context=canvas.getContext("2d",{alpha:false});
        if(!context)throw Error("photo");
        context.fillStyle="white";
        context.fillRect(0,0,canvas.width,canvas.height);
        context.drawImage(image,0,0,canvas.width,canvas.height);
        // Rendering a new JPEG discards EXIF and location metadata.
        for(const quality of [.80,.70,.60,.50]){
            const jpeg=canvas.toDataURL("image/jpeg",quality).split(",")[1];
            if(jpeg?.length<=320000)return jpeg;
        }
        canvas.width=Math.max(1,Math.round(canvas.width*.75));
        canvas.height=Math.max(1,Math.round(canvas.height*.75));
        context.fillStyle="white";
        context.fillRect(0,0,canvas.width,canvas.height);
        context.drawImage(image,0,0,canvas.width,canvas.height);
        const jpeg=canvas.toDataURL("image/jpeg",.62).split(",")[1];
        if(jpeg?.length<=320000)return jpeg;
        throw Error("photo");
    } finally {
        image.close();
        canvas.width=canvas.height=0;
    }
}

function photoPicker(form,caption){
    const input=node("input"),list=node("div",undefined,"support-previews"),notice=status();
    const items=[];
    input.type="file";input.multiple=true;input.accept="image/jpeg,image/png,image/webp";
    input.onchange=()=>{
        notice.textContent="";
        for(const file of input.files){
            if(items.length===maxPhotos){
                notice.textContent=t("You can attach up to 10 photos.","Puedes adjuntar hasta 10 fotos.");
                break;
            }
            if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>15*1024*1024){
                notice.textContent=errorText(Error("photo"));
                continue;
            }
            const source=URL.createObjectURL(file);
            const card=node("div"),image=node("img"),remove=button(t("Remove photo","Quitar foto"));
            image.src=source;image.alt=file.name;
            remove.setAttribute("aria-label",t("Remove ","Quitar ")+file.name);
            const item={file,source,card,remove};
            remove.onclick=()=>{
                items.splice(items.indexOf(item),1);
                URL.revokeObjectURL(source);
                card.remove();notice.textContent="";
            };
            items.push(item);
            card.append(image,remove);list.append(card);
        }
        input.value="";
    };
    form.append(label(caption,input),list,notice);
    return {
        get count(){return items.length;},
        async encode(){
            const photos=[];
            for(const {file} of items)photos.push(await resize(file));
            return photos;
        },
        disabled(value){
            input.disabled=value;
            for(const {remove} of items)remove.disabled=value;
        },
        clear(){
            for(const {source} of items)URL.revokeObjectURL(source);
            items.length=0;list.replaceChildren();notice.textContent="";
        }
    };
}

function gallery(root,photos,caption){
    if(!photos?.length)return;
    root.append(node("h4",caption));
    const images=node("div",undefined,"support-photos");
    for(const [index,photo] of photos.entries()){
        const source="data:image/jpeg;base64,"+photo;
        const image=node("img"),open=button(t("Enlarge photo","Ampliar foto"));
        image.alt=t("Attachment ","Archivo adjunto ")+(index+1);
        image.src=source;image.loading="lazy";
        open.className="support-photo-open";
        open.setAttribute("aria-label",t("Enlarge photo ","Ampliar foto ")+(index+1));
        open.replaceChildren(image);
        open.onclick=()=>{
            const dialog=node("dialog",undefined,"support-photo-dialog"),large=node("img"),close=button(t("Close","Cerrar"));
            large.src=source;large.alt=image.alt;
            close.onclick=()=>dialog.close();
            dialog.append(close,large);
            dialog.addEventListener("close",()=>{dialog.remove();open.focus();},{once:true});
            document.body.append(dialog);dialog.showModal();close.focus();
        };
        images.append(open);
    }
    root.append(images);
}

function publicList(parent,product){
    const list=node("div",undefined,"support-list");
    const result=status();
    parent.append(node("h3",t("Answered questions","Preguntas respondidas")),result,list);
    request("list",{product_id:product}).then(({rows})=>{
        if(!rows.length)result.textContent=t("No published answers yet.","Aún no hay respuestas publicadas.");
        for(const row of rows){
            const article=node("article");
            article.lang=row.language;
            article.append(node("h4",row.public_question),node("p",row.reply));
            list.append(article);
        }
    }).catch(error=>{result.textContent=errorText(error);});
}

function newRequest(parent,product){
    const heading=product?t("Product Questions & Answers","Preguntas y respuestas del producto"):
        t("Ask a Concrete Professional","Consulta a un profesional del concreto");
    parent.append(node(product?"h2":"h1",heading));
    if(!product)document.title=heading+" | Cope’s Supply Company";
    parent.append(node("p",product?
        t("Ask about this product before or after buying. Approved answers may be published.","Pregunta sobre este producto antes o después de comprarlo. Podemos publicar las respuestas aprobadas."):
        t("Get help with maintenance, troubleshooting, tool selection, or replacement part compatibility.","Pide ayuda con mantenimiento, diagnóstico de fallas, selección de herramientas o compatibilidad de refacciones.")));
    parent.append(node("p",t("Your email and photos stay private. Leave personal details out of your question.","Tu correo y tus fotos son privados. Evita incluir datos personales en tu pregunta.")));
    const form=node("form"),email=node("input"),body=node("textarea"),send=button(t("Submit question","Enviar pregunta"),"submit");
    email.type="email";email.autocomplete="email";email.required=true;email.maxLength=254;
    body.required=true;body.minLength=10;body.maxLength=2000;body.rows=4;
    const trap=node("input");trap.autocomplete="off";trap.tabIndex=-1;
    const trapLabel=label("Leave empty",trap);trapLabel.className="support-honeypot";trapLabel.setAttribute("aria-hidden","true");
    form.append(label(t("Email address","Correo electrónico"),email),label(t("Your question","Tu pregunta"),body),trapLabel);
    const attachments=photoPicker(form,t("Equipment or part photos (optional, up to 10)","Fotos del equipo o la refacción (opcional, hasta 10)"));
    attachmentNotice(form);
    const result=status(),link=node("a");
    link.hidden=true;link.referrerPolicy="no-referrer";
    link.textContent=t("Open or bookmark your private reply link","Abre o guarda tu enlace privado de respuesta");
    form.append(send,result,link);
    parent.append(form);
    publicList(parent,product);
    form.onsubmit=async event=>{
        event.preventDefault();
        send.disabled=true;attachments.disabled(true);link.hidden=true;
        result.textContent=t("Submitting…","Enviando…");
        try{
            const photos=await attachments.encode();
            const data=await request("submit",{product_id:product,email:email.value,body:body.value,photos,website:trap.value,language});
            form.reset();attachments.clear();
            link.href="/support.html#"+data.ticket;link.hidden=false;
            result.textContent=t("Your question was received. We’ll email you when a response is available.","Recibimos tu pregunta. Te avisaremos por correo cuando haya una respuesta.");
        }catch(error){result.textContent=errorText(error);}
        finally{send.disabled=false;attachments.disabled(false);}
    };
}

function privateReply(parent,hash){
    const heading=t("Your private support reply","Tu respuesta privada");
    document.title=heading+" | Cope’s Supply Company";
    const result=status(),content=node("p"),replyGallery=node("div"),refresh=button(t("Check for a reply","Consultar respuesta"));
    const form=node("form"),body=node("textarea"),trap=node("input"),send=button(t("Send follow-up","Enviar seguimiento"),"submit"),sent=status();
    body.rows=4;body.maxLength=2000;
    trap.autocomplete="off";trap.tabIndex=-1;
    const trapLabel=label("Leave empty",trap);trapLabel.className="support-honeypot";trapLabel.setAttribute("aria-hidden","true");
    form.append(node("h2",t("Add a private follow-up","Agregar seguimiento privado")),label(t("Message (optional with photos)","Mensaje (opcional con fotos)"),body),trapLabel);
    const picker=photoPicker(form,t("Add up to 10 photos","Agrega hasta 10 fotos"));
    attachmentNotice(form);
    form.append(send,sent);form.hidden=true;
    parent.append(node("h1",heading),result,content,replyGallery,refresh,form);
    const [id,token]=hash.split(".");
    refresh.onclick=async()=>{
        refresh.disabled=true;
        result.textContent=t("Checking…","Consultando…");
        try{
            const data=await request("ticket",{id,token});
            content.lang=data.language;
            content.textContent=data.reply??"";
            replyGallery.replaceChildren();gallery(replyGallery,data.photos,t("Reply photos","Fotos de la respuesta"));
            form.hidden=false;
            result.textContent=data.reply?"":t("A reply isn’t ready yet.","La respuesta aún no está lista.");
        }catch(error){content.textContent="";replyGallery.replaceChildren();form.hidden=true;result.textContent=errorText(error);}
        finally{refresh.disabled=false;}
    };
    form.onsubmit=async event=>{
        event.preventDefault();
        if(!body.value.trim()&&!picker.count){sent.textContent=t("Add a message or photo first.","Primero agrega un mensaje o una foto.");return;}
        send.disabled=true;picker.disabled(true);
        sent.textContent=t("Sending…","Enviando…");
        try{
            await request("follow_up",{id,token,body:body.value,photos:await picker.encode(),website:trap.value});
            form.reset();picker.clear();
            sent.textContent=t("Your follow-up was sent privately.","Tu seguimiento se envió de forma privada.");
        }catch(error){sent.textContent=errorText(error);}
        finally{send.disabled=false;picker.disabled(false);}
    };
    refresh.click();
}

function ownerPanel(root){
    const filter=node("select"),refresh=button("Refresh Requests"),result=status(),rows=node("div",undefined,"support-list");
    const drafts=[];
    for(const [value,name] of [["pending","Pending"],["followups","Recent follow-ups"],["private","Private replies"],["public","Published"],["rejected","Rejected"],["all","All"]]){
        filter.append(new Option(name,value));
    }
    const policy=node("select"),savePolicy=button("Save Attachment Retention"),policyResult=status();
    for(const days of retentionChoices)policy.append(new Option(`${days} days`,String(days)));
    policy.disabled=savePolicy.disabled=true;
    const settings=node("div");settings.append(node("h3","Customer photo retention"),label("Remove unretained customer photos after",policy),savePolicy,policyResult);
    root.append(node("h2","Product Q&A & Support"),settings,label("Show requests",filter),refresh,result,rows);
    async function loadPolicy(){
        policy.disabled=savePolicy.disabled=true;
        try{
            const {data,error}=await db.from(retentionTable).select("retention_days").eq("singleton",true).single();
            if(error||!retentionChoices.includes(data?.retention_days))throw Error("Unavailable");
            policy.value=String(data.retention_days);policyResult.textContent="Written messages and owner reply photos are not removed.";
            policy.disabled=savePolicy.disabled=false;
        }catch{policyResult.textContent="Attachment retention settings are not available.";}
    }
    savePolicy.onclick=async()=>{
        const days=Number(policy.value);if(!retentionChoices.includes(days))return;
        if(!confirm(`Change the retention period to ${days} days? Unretained older customer photos may expire at the next cleanup.`))return;
        policy.disabled=savePolicy.disabled=true;
        try{
            const {data,error}=await db.from(retentionTable).update({retention_days:days}).eq("singleton",true).select("retention_days").single();
            if(error||data?.retention_days!==days)throw Error("Unavailable");
            policyResult.textContent="Retention period saved.";
        }catch{policyResult.textContent="Could not save retention. Check your owner MFA session.";}
        finally{policy.disabled=savePolicy.disabled=false;}
    };

    function card(row,productName,held){
        const article=node("article");
        article.dataset.alertSupport=row.id;
        article.append(node("h3",row.kind==="product"?"Product question · "+(productName||"Product unavailable"):"Technical support"),
            node("p",row.email+" · "+row.language+" · "+new Date(row.created_at).toLocaleString()),
            node("p","Owner email: "+(row.owner_notified_at?"accepted by provider":"see Notifications")+" · Customer email: "+(row.notified_at?"accepted by provider":"pending")));
        const original=node("p",row.body);original.lang=row.language;article.append(original);
        if(row.language==="es-MX")window.ownerLanguage?.incoming(article,row.body);
        const feedback=status();
        const hold=button(held?"Release retention hold":"Keep customer photos");
        hold.disabled=held===null;
        const holdStatus=status();
        holdStatus.textContent=held===null?"Attachment hold unavailable.":held?"Photos retained for this conversation.":"Normal photo retention applies.";
        hold.onclick=async()=>{
            if(held&&!confirm("Release this hold? Older customer photos may be removed at the next cleanup."))return;
            hold.disabled=true;
            try{
                const response=held?await db.from(holdsTable).delete().eq("request_id",row.id).select("request_id").single():
                    await db.from(holdsTable).insert({request_id:row.id}).select("request_id").single();
                if(response.error||response.data?.request_id!==row.id)throw Error("Unavailable");
                held=!held;hold.textContent=held?"Release retention hold":"Keep customer photos";
                holdStatus.textContent=held?"Photos retained for this conversation, including follow-ups.":"Normal photo retention applies.";
            }catch{holdStatus.textContent="Could not update hold. Check your owner MFA session.";}
            finally{hold.disabled=false;}
        };
        article.append(hold,holdStatus);
        const photos=node("div"),show=button("View Private Photos"),activity=node("div"),followups=button("View Customer Follow-ups");
        followups.dataset.alertFollowups="";
        show.onclick=async()=>{
            show.disabled=true;
            try{
                const data=await request("photos",{id:row.id},true);
                if(!data.photos.length&&!data.reply_photos?.length)photos.textContent="No photos attached.";
                gallery(photos,data.photos,"Customer photos");
                gallery(photos,data.reply_photos,"Saved reply photos");
            }catch{feedback.textContent="Could not load photos.";show.disabled=false;}
        };
        followups.onclick=async()=>{
            followups.disabled=true;activity.replaceChildren();
            try{
                const data=await request("followups",{id:row.id},true);
                if(!data.rows.length)activity.textContent="No follow-ups yet.";
                for(const entry of data.rows){
                    const line=node("article"),showPhotos=button("View Follow-up Photos");
                    line.append(node("p",new Date(entry.created_at).toLocaleString()),node("p",entry.body));
                    if(row.language==="es-MX")window.ownerLanguage?.incoming(line,entry.body);
                    showPhotos.onclick=async()=>{
                        showPhotos.disabled=true;
                        try{
                            const response=await request("photos",{id:row.id,followup:entry.id},true);
                            if(!response.photos.length)line.append(node("p","No photos attached."));
                            gallery(line,response.photos,"Follow-up photos");
                        }catch{feedback.textContent="Could not load follow-up photos.";showPhotos.disabled=false;}
                    };
                    line.append(showPhotos);activity.append(line);
                }
            }catch{feedback.textContent="Could not load follow-ups.";followups.disabled=false;}
        };
        article.append(show,photos,followups,activity);

        const form=node("form"),question=node("textarea"),reply=node("textarea"),verified=node("input"),actions=node("div",undefined,"support-actions");
        question.maxLength=2000;question.rows=3;question.value=row.public_question||"";
        reply.maxLength=4000;reply.rows=4;reply.value=row.reply||"";
        verified.type="checkbox";
        form.append(label("Question to publish, with personal details removed",question),label("Your reply",reply));
        if(row.language==="es-MX")window.ownerLanguage?.reply(form,reply);
        const replyPicker=photoPicker(form,"Private reply photos (up to 10, replaces the existing reply photos)");
        drafts.push(replyPicker);
        const clearPhotos=node("input");clearPhotos.type="checkbox";
        form.append(label("Remove saved reply photos if no new photos are selected",clearPhotos));
        form.append(label("I checked the public question and answer for personal information.",verified));
        for(const [state,labelText] of [["private","Send Private Reply"],["public","Publish & Notify"],["pending","Return to Moderation"],["rejected","Reject"]]){
            const control=button(labelText);
            control.onclick=async()=>{
                if(state==="public"&&!verified.checked){feedback.textContent="Review and confirm the public text first.";return;}
                if(["pending","rejected"].includes(state)&&!confirm("Remove any published answer and clear its reply?"))return;
                for(const item of actions.children)item.disabled=true;
                feedback.textContent="Saving…";replyPicker.disabled(true);
                try{
                    const details={id:row.id,state,reply:reply.value,public_question:question.value,redacted:verified.checked};
                    if(state==="private"||state==="public"){
                        if(replyPicker.count)details.photos=await replyPicker.encode();
                        else if(clearPhotos.checked)details.photos=[];
                    }
                    const data=await request("moderate",details,true);
                    replyPicker.clear();
                    await load();
                    result.textContent=data.saved&&["public","private"].includes(state)&&!data.notified?
                        "Saved. Email delivery could not be confirmed. Open this request and save again to retry.":"Saved.";
                }catch(error){
                    feedback.textContent=error.message==="public_privacy"?"Remove contact information and check that both public fields are complete.":"Unable to save. Check the fields and your sign-in.";
                    for(const item of actions.children)item.disabled=false;
                    replyPicker.disabled(false);
                }
            };
            actions.append(control);
        }
        form.addEventListener("submit",event=>event.preventDefault());
        form.append(actions,feedback);article.append(form);
        return article;
    }
    async function load(){
        refresh.disabled=true;
        result.textContent="Loading requests…";
        for(const draft of drafts.splice(0))draft.clear();
        rows.replaceChildren();
        try{
            const data=await request("inbox",{state:filter.value,id:window.ownerAlertSupport||""},true);
            const ids=[...new Set(data.rows.map(row=>row.product_id).filter(Boolean))];
            const products=ids.length?(await db.from("products").select("id,name").in("id",ids)).data:[];
            const names=new Map((products||[]).map(product=>[product.id,product.name]));
            let heldIds=null;
            if(data.rows.length){
                const {data:holds,error}=await db.from(holdsTable).select("request_id").in("request_id",data.rows.map(row=>row.id));
                if(!error)heldIds=new Set((holds||[]).map(row=>row.request_id));
            }
            for(const row of data.rows)rows.append(card(row,names.get(row.product_id),heldIds===null?null:heldIds.has(row.id)));
            result.textContent=data.rows.length?"":"No requests in this view.";
        }catch{result.textContent="Could not load requests. Check that you’re signed in as the owner.";}
        finally{refresh.disabled=false;}
    }
    refresh.onclick=load;filter.onchange=()=>{window.ownerAlertSupport="";load();};
    document.querySelector('[data-owner-tab="product-support"]').addEventListener("click",()=>{void loadPolicy();void load();});
}

if(el("owner-support"))ownerPanel(el("owner-support"));
if(el("technical-support")){
    const hash=location.hash.slice(1);
    if(hash)privateReply(el("technical-support"),hash);
    else newRequest(el("technical-support"),"");
}
const productSection=el("product-questions");
if(productSection){
    const start=()=>{
        if(!window.productSupportId||!productSection.hidden)return;
        productSection.hidden=false;
        newRequest(productSection,window.productSupportId);
    };
    window.addEventListener("product-support-ready",start);
    start();
}

