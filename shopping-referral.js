(() => {
    const key = "copes-chatgpt-referral-v2";
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const day = 86400000;
    function read() {
        for (const storage of [() => localStorage, () => sessionStorage]) {
            try {
                const value = JSON.parse(storage().getItem(key));
                if (uuid.test(value?.id ?? "") && Number.isSafeInteger(value.expires) &&
                    value.expires > Date.now() && value.expires <= Date.now() + day) return value;
            } catch {}
        }
        return undefined;
    }
    function remember(value) {
        try { localStorage.setItem(key, JSON.stringify(value)); return; } catch {}
        try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {}
    }
    window.storeChatGPTReferral = () => {
        const value = read();
        return value?.confirmed === true ? value.id : undefined;
    };
    const tagged = ["chatgpt", "chatgpt.com"].includes(new URLSearchParams(location.search).get("utm_source")?.toLowerCase());
    let fromChatGPT = false;
    try { fromChatGPT = ["chatgpt.com", "www.chatgpt.com", "chat.openai.com"].includes(new URL(document.referrer).hostname); }
    catch {}
    async function record() {
        const saved = read();
        if (saved?.confirmed || (!saved && !tagged && !fromChatGPT)) return;
        const value = saved || {id:crypto.randomUUID(), expires:Date.now()+day};
        remember(value);
        const response = await fetch("https://qpaygnrzcwtrcbumfhvi.supabase.co/rest/v1/rpc/record_shopping_referral", {
            method:"POST", headers:{apikey:"sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9", "Content-Type":"application/json"},
            body:JSON.stringify({p_id:value.id}), referrerPolicy:"no-referrer"
        });
        if (response.ok && await response.json() === true) remember({...value,confirmed:true});
    }
    const task = () => record().catch(() => {});
    if (navigator.locks) navigator.locks.request(key, task).catch(() => {});
    else task();
})();
