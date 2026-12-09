const api="https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/store-support";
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
        photo:t("Choose up to two JPG, PNG, or WebP photos (15 MB or less each).","Elige hasta dos fotos JPG, PNG o WebP de 15 MB o menos cada una.")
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
        for(const quality of [.78,.62,.46]){
            const jpeg=canvas.toDataURL("image/jpeg",quality).split(",")[1];
            if(jpeg?.length<=800000)return jpeg;
        }
        throw Error("photo");
    } finally {
        image.close();
        canvas.width=canvas.height=0;
    }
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
    const attachments=node("input");
    if(!product){
        attachments.type="file";attachments.multiple=true;attachments.accept="image/jpeg,image/png,image/webp";
        form.append(label(t("Equipment or part photos (optional, up to two)","Fotos del equipo o la refacción (opcional, hasta dos)"),attachments));
    }
    const result=status(),link=node("a");
    link.hidden=true;link.referrerPolicy="no-referrer";
    link.textContent=t("Open or bookmark your private reply link","Abre o guarda tu enlace privado de respuesta");
    form.append(send,result,link);
    parent.append(form);
    publicList(parent,product);
    form.onsubmit=async event=>{
        event.preventDefault();
        send.disabled=true;link.hidden=true;
        result.textContent=t("Submitting…","Enviando…");
        try{
            const files=product?[]:[...attachments.files];
            if(files.length>2)throw Error("photo");
            const photos=[];
            for(const file of files)photos.push(await resize(file));
            const data=await request("submit",{product_id:product,email:email.value,body:body.value,photos,website:trap.value,language});
            form.reset();
            link.href="/support.html#"+data.ticket;link.hidden=false;
            result.textContent=t("Your question was received. We’ll email you when a response is available.","Recibimos tu pregunta. Te avisaremos por correo cuando haya una respuesta.");
        }catch(error){result.textContent=errorText(error);}
        finally{send.disabled=false;}
    };
}

function privateReply(parent,hash){
    const heading=t("Your private support reply","Tu respuesta privada");
    document.title=heading+" | Cope’s Supply Company";
    const result=status(),content=node("p"),refresh=button(t("Check for a reply","Consultar respuesta"));
    parent.append(node("h1",heading),result,content,refresh);
    const [id,token]=hash.split(".");
    refresh.onclick=async()=>{
        refresh.disabled=true;
        result.textContent=t("Checking…","Consultando…");
        try{
            const data=await request("ticket",{id,token});
            content.lang=data.language;
            content.textContent=data.reply??"";
            result.textContent=data.reply?"":t("A reply isn’t ready yet.","La respuesta aún no está lista.");
        }catch(error){content.textContent="";result.textContent=errorText(error);}
        finally{refresh.disabled=false;}
    };
    refresh.click();
}

function ownerPanel(root){
    const filter=node("select"),refresh=button("Refresh Requests"),result=status(),rows=node("div",undefined,"support-list");
    for(const [value,name] of [["pending","Pending"],["private","Private replies"],["public","Published"],["rejected","Rejected"],["all","All"]]){
        filter.append(new Option(name,value));
    }
    root.append(node("h2","Product Q&A & Support"),label("Show requests",filter),refresh,result,rows);

    function card(row,productName){
        const article=node("article");
        article.append(node("h3",row.kind==="product"?"Product question · "+(productName||"Product unavailable"):"Technical support"),
            node("p",row.email+" · "+row.language+" · "+new Date(row.created_at).toLocaleString()),
            node("p","Owner email: "+(row.owner_notified_at?"accepted by provider":"unconfirmed")+" · Customer email: "+(row.notified_at?"accepted by provider":"pending")));
        const original=node("p",row.body);original.lang=row.language;article.append(original);
        if(row.language==="es-MX")window.ownerLanguage?.incoming(article,row.body);
        const feedback=status();
        if(row.kind==="technical"){
            const show=button("View Private Photos"), photos=node("div",undefined,"support-photos");
            show.onclick=async()=>{
                show.disabled=true;
                try{
                    const data=await request("photos",{id:row.id},true);
                    if(!data.photos.length)photos.textContent="No photos attached.";
                    for(const photo of data.photos){
                        const image=node("img");image.alt="Private equipment attachment";image.src="data:image/jpeg;base64,"+photo;photos.append(image);
                    }
                }catch{feedback.textContent="Could not load photos.";show.disabled=false;}
            };
            article.append(show,photos);
        }

        const form=node("form"),question=node("textarea"),reply=node("textarea"),verified=node("input"),actions=node("div",undefined,"support-actions");
        question.maxLength=2000;question.rows=3;question.value=row.public_question||"";
        reply.maxLength=4000;reply.rows=4;reply.value=row.reply||"";
        verified.type="checkbox";
        form.append(label("Question to publish, with personal details removed",question),label("Your reply",reply));
        if(row.language==="es-MX")window.ownerLanguage?.reply(form,reply);
        form.append(label("I checked the public question and answer for personal information.",verified));
        for(const [state,labelText] of [["private","Send Private Reply"],["public","Publish & Notify"],["pending","Return to Moderation"],["rejected","Reject"]]){
            const control=button(labelText);
            control.onclick=async()=>{
                if(state==="public"&&!verified.checked){feedback.textContent="Review and confirm the public text first.";return;}
                if(["pending","rejected"].includes(state)&&!confirm("Remove any published answer and clear its reply?"))return;
                for(const item of actions.children)item.disabled=true;
                feedback.textContent="Saving…";
                try{
                    const data=await request("moderate",{id:row.id,state,reply:reply.value,public_question:question.value,redacted:verified.checked},true);
                    await load();
                    result.textContent=data.saved&&["public","private"].includes(state)&&!data.notified?
                        "Saved. Email delivery could not be confirmed. Open this request and save again to retry.":"Saved.";
                }catch(error){
                    feedback.textContent=error.message==="public_privacy"?"Remove contact information and check that both public fields are complete.":"Unable to save. Check the fields and your sign-in.";
                    for(const item of actions.children)item.disabled=false;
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
        rows.replaceChildren();
        try{
            const data=await request("inbox",{state:filter.value},true);
            const ids=[...new Set(data.rows.map(row=>row.product_id).filter(Boolean))];
            const products=ids.length?(await db.from("products").select("id,name").in("id",ids)).data:[];
            const names=new Map((products||[]).map(product=>[product.id,product.name]));
            for(const row of data.rows)rows.append(card(row,names.get(row.product_id)));
            result.textContent=data.rows.length?"":"No requests in this view.";
        }catch{result.textContent="Could not load requests. Check that you’re signed in as the owner.";}
        finally{refresh.disabled=false;}
    }
    refresh.onclick=load;filter.onchange=load;
    document.querySelector('[data-owner-tab="product-support"]').addEventListener("click",load);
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
