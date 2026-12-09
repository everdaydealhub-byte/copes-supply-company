(() => {
    "use strict";
    async function translate(text,sourceLanguage,targetLanguage){
        if(!globalThis.Translator)throw Error("On-device translation requires a supported version of Chrome.");
        const options={sourceLanguage,targetLanguage};
        if(await Translator.availability(options)==="unavailable")throw Error("This browser cannot download the translation model.");
        const translator=await Translator.create(options);
        try{return await translator.translate(text);}
        finally{translator.destroy();}
    }
    function button(label){
        const b=document.createElement("button");
        b.type="button";
        b.textContent=label;
        return b;
    }
    function action(b,status,run){
        b.onclick=async()=>{
            b.disabled=true;
            status.textContent="Preparing on-device translation…";
            try{await run();status.textContent="Machine translation. Check important details.";}
            catch(error){status.textContent=error.message;}
            finally{b.disabled=false;}
        };
    }
    function incoming(root,text){
        if(!text?.trim())return;
        const b=button("Translate Spanish to English");
        const status=document.createElement("p");
        status.setAttribute("role","status");
        const output=document.createElement("p");
        output.style.whiteSpace="pre-wrap";
        action(b,status,async()=>{output.textContent=await translate(text,"es","en");});
        root.append(b,status,output);
    }
    function reply(form,input){
        const b=button("Preview Spanish Translation");
        const status=document.createElement("p");
        status.setAttribute("role","status");
        const preview=document.createElement("textarea");
        preview.hidden=true;
        preview.rows=3;
        preview.maxLength=2000;
        preview.setAttribute("aria-label","Spanish translation preview");
        const use=button("Use This Spanish Reply");
        use.hidden=true;
        action(b,status,async()=>{
            const original=input.value.trim();
            if(!original)throw Error("Write a reply in English first.");
            const translated=await translate(original,"en","es");
            if(original!==input.value.trim())throw Error("The reply changed. Preview the current version.");
            preview.value=translated;
            preview.hidden=false;
            use.hidden=false;
        });
        input.addEventListener("input",()=>{preview.hidden=true;use.hidden=true;status.textContent="";});
        use.onclick=()=>{
            const ready=preview.value.trim();
            if(!ready||ready.length>input.maxLength){
                status.textContent="The translated reply must contain 1 to "+input.maxLength+" characters.";
                return;
            }
            input.value=ready;
            preview.hidden=true;
            use.hidden=true;
            status.textContent="Spanish reply is in the reply box. Review it and click Post Reply when ready.";
        };
        form.append(b,status,preview,use);
    }
    window.ownerLanguage={incoming,reply};
})();