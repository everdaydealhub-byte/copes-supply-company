(() => {
    const key="copes-chatgpt-visit";
    const uuid=/^[0-9a-f-]{36}$/i;
    function read(){
        try { const id=sessionStorage.getItem(key);return uuid.test(id??"")?id:undefined; }
        catch { return undefined; }
    }
    window.storeChatGPTReferral=read;
    const tagged=["chatgpt","chatgpt.com"].includes(new URLSearchParams(location.search).get("utm_source")?.toLowerCase());
    let fromChatGPT=false;
    try { fromChatGPT=["chatgpt.com","www.chatgpt.com","chat.openai.com"].includes(new URL(document.referrer).hostname); }
    catch { /* The browser may omit the referrer. */ }
    if((!tagged&&!fromChatGPT)||read())return;
    let id;
    try {
        id=crypto.randomUUID();
        sessionStorage.setItem(key,id);
    } catch { return; }
    fetch("https://qpaygnrzcwtrcbumfhvi.supabase.co/rest/v1/rpc/record_shopping_referral",{
        method:"POST",headers:{apikey:"sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9","Content-Type":"application/json"},
        body:JSON.stringify({p_id:id}),referrerPolicy:"no-referrer"
    }).then(async response=>{
        if(!response.ok||await response.json()!==true)throw Error("Referral unavailable");
    }).catch(()=>{try { if(read()===id)sessionStorage.removeItem(key); } catch {}});
})();