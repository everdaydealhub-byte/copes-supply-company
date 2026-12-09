const dashboard=document.getElementById("dashboard");
const el=id=>document.getElementById(id);
const names={question:"Product questions and support requests",followup:"Support replies",review:"New reviews",order:"Paid orders",stock:"Low stock"};
const tabs={question:"product-support",followup:"product-support",review:"reviews",order:"orders",stock:"inventory"};
const attributes={question:"data-alert-support",followup:"data-alert-support",review:"data-alert-review",order:"data-alert-order",stock:"data-alert-stock"};
const list=el("owner-alert-list"),status=el("owner-alert-status"),prefs=el("owner-alert-prefs"),panel=el("owner-alerts");
let loading=false,settingsLoaded=false,closed=true,focusObserver,focusTimer;
const make=(tag,text)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;return element;};
const button=text=>{const b=make("button",text);b.type="button";return b;};
const path=(kind,target)=>"admin.html?"+new URLSearchParams({alert_kind:kind,alert_target:target});

function follow(kind,target){
    if(!Object.hasOwn(tabs,kind)||!target||target.length>150)return;
    if(kind!=="stock"&&!/^[0-9a-f-]{36}$/i.test(target))return;
    const tab=document.querySelector('[data-owner-tab="'+tabs[kind]+'"]');
    if(!tab)return;
    panel.open=false;
    window.ownerAlertSupport=kind==="question"||kind==="followup"?target:"";
    if(kind==="order"){
        el("liveSearch").value=target;
        el("liveFilter").selectedIndex=0;
    }
    if(kind==="stock"){
        const stockSearch=el("search");
        stockSearch.value=target==="joint-protectors"?"":target;
        stockSearch.dispatchEvent(new Event("input"));
    }
    focusObserver?.disconnect();
    clearTimeout(focusTimer);
    document.querySelectorAll(".alert-focus").forEach(card=>card.classList.remove("alert-focus"));
    const selector="["+attributes[kind]+'="'+CSS.escape(target)+'"]';
    const reveal=()=>{
        const card=document.querySelector(selector);
        if(!card||card.closest("[hidden]"))return;
        focusObserver?.disconnect();
        clearTimeout(focusTimer);
        card.classList.add("alert-focus");
        card.tabIndex=-1;
        card.focus({preventScroll:true});
        card.scrollIntoView({block:"center"});
        if(kind==="followup")card.querySelector('[data-alert-followups]')?.click();
    };
    focusObserver=new MutationObserver(reveal);
    focusObserver.observe(dashboard,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});
    focusTimer=setTimeout(()=>focusObserver.disconnect(),15000);
    tab.click();
    reveal();
}

function notification(row){
    const card=make("article");
    if(!row.read_at)card.dataset.unread="";
    const heading=make("strong",row.title);
    if(Object.hasOwn(tabs,row.kind)){
        const link=make("a");
        link.href=path(row.kind,row.target_id);
        link.append(heading);
        link.onclick=e=>{
            if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
            e.preventDefault();
            history.replaceState(null,"",link.href);
            follow(row.kind,row.target_id);
            if(!row.read_at)mark(row.id);
        };
        card.append(link);
    }else card.append(heading);
    const date=new Date(row.created_at).toLocaleString();
    card.append(make("p",row.message),make("small",date+" · Email "+row.email_status+" · Phone "+row.phone_status));
    if(!row.read_at){
        const read=button("Mark Read");
        read.onclick=()=>mark(row.id);
        card.append(make("br"),read);
    }
    return card;
}

async function refresh(force=false){
    if(loading||dashboard.hidden)return;
    loading=true;
    try{
        const queries=[db.from("owner_alerts").select("id",{count:"exact",head:true}).is("read_at",null)];
        if(panel.open||force)queries.push(db.from("owner_alerts").select("id,kind,target_id,title,message,created_at,read_at,email_status,phone_status").order("created_at",{ascending:false}).limit(50));
        const [unread,rows]=await Promise.all(queries);
        if(unread.error||rows?.error)throw Error("Notifications could not be loaded.");
        if(dashboard.hidden)return;
        const count=unread.count||0;
        el("owner-alert-count").textContent=count>99?"99+":String(count);
        el("owner-alert-count").setAttribute("aria-label",count+" unread notifications");
        if(rows){
            list.replaceChildren(...rows.data.map(notification));
            if(!rows.data.length)list.textContent="No notifications yet.";
        }
        status.textContent="";
    }catch(error){status.textContent=error.message;}
    finally{loading=false;}
}

async function mark(id){
    let query=db.from("owner_alerts").update({read_at:new Date().toISOString()}).is("read_at",null);
    if(id)query=query.eq("id",id);
    const {error}=await query;
    if(error){status.textContent="Could not mark notifications as read.";return;}
    await refresh(true);
}

async function preferences(){
    if(settingsLoaded)return;
    const {data,error}=await db.from("owner_alert_preferences").select("kind,email,phone").order("kind");
    if(error){status.textContent="Could not load alert preferences.";return;}
    const entries=[];
    for(const row of data){
        const group=make("fieldset");
        group.append(make("legend",names[row.kind]||row.kind));
        const controls={};
        for(const [key,text] of [["email","Email"],["phone","Phone"]]){
            const input=make("input");input.type="checkbox";input.checked=row[key];controls[key]=input;
            const label=make("label");label.append(input,document.createTextNode(text));group.append(label);
        }
        entries.push({kind:row.kind,controls});prefs.append(group);
    }
    const save=make("button","Save Alert Preferences");save.type="submit";prefs.append(save);
    prefs.onsubmit=async event=>{
        event.preventDefault();save.disabled=true;
        try{
            const updates=await Promise.all(entries.map(({kind,controls})=>db.from("owner_alert_preferences")
                .update({email:controls.email.checked,phone:controls.phone.checked}).eq("kind",kind)));
            status.textContent=updates.some(r=>r.error)?"Some preferences could not be saved.":"Alert preferences saved.";
        }finally{save.disabled=false;}
    };
    settingsLoaded=true;
}

el("owner-alert-refresh").onclick=()=>refresh(true);
el("owner-alert-read-all").onclick=()=>mark();
panel.addEventListener("toggle",()=>{if(panel.open)refresh(true);});
el("owner-alert-settings").addEventListener("toggle",event=>{if(event.target.open)preferences();});
function sessionChanged(){
    if(dashboard.hidden){
        closed=true;list.replaceChildren();prefs.replaceChildren();settingsLoaded=false;
        el("owner-alert-count").textContent="0";panel.open=false;
        focusObserver?.disconnect();clearTimeout(focusTimer);
        return;
    }
    if(!closed)return;
    closed=false;
    refresh();
    const params=new URLSearchParams(location.search);
    follow(params.get("alert_kind"),params.get("alert_target"));
}
new MutationObserver(sessionChanged).observe(dashboard,{attributes:true,attributeFilter:["hidden"]});
sessionChanged();
setInterval(()=>{if(!dashboard.hidden&&!document.hidden)refresh();},30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});