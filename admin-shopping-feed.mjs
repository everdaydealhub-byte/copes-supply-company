const site="https://shopcopessupply.com";
const seller="Cope's Supply Company";
const bladeSku="sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting";
const el=id=>document.getElementById(id);
const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const columns=["item_id","title","description","url","brand","seller_name","image_url","availability","price","target_countries","store_country","is_eligible_search","is_eligible_checkout","is_ads_eligible"];

export async function previewProduct(product,sharedStock,brandOverride=""){
    if(!product.active||product.draft)return {error:"Product is hidden or in draft."};
    const sku=String(product.sku||"").trim(),name=String(product.name||"").trim(),description=String(product.description||"").trim();
    if(!sku||!name||!description||!product.id)return {error:"Add a product name, SKU and description."};
    // Use the same pack identification and per-item price as the storefront checkout.
    const joint=/joint.?protect/i.test([sku,name,product.category,description].join(" "))||/^jp[-_ ]/i.test(sku);
    const match=(name+" "+sku).match(/\b(50|100|150|200|300)\s*[- ]?\s*pack\b/i)||sku.match(/^jp[-_ ]?(50|100|150|200|300)$/i);
    const bulk=joint&&(/^jp-500$/i.test(sku)?500:/minimum purchase of 1000/i.test(name)?1000:0);
    const pack=bulk||(joint&&match?Number(match[1]):0);
    if(joint&&!pack)return {error:"Quote-only product."};
    const cents=bulk?bulk*(bulk===1000?9:10):Math.round(Number(product.price)*100);
    const stock=pack?(Number.isSafeInteger(sharedStock)&&sharedStock>=0?Math.floor(sharedStock/pack):null):product.stock_quantity;
    if(!Number.isSafeInteger(cents)||cents<=0||!Number.isSafeInteger(stock)||stock<0)return {error:"Price or inventory could not be validated."};
    const title=bulk?bulk+"-piece bulk joint protectors":name;
    const desc=bulk?"Bulk packs. Automatic pricing applies across all joint protectors in your cart.":description;
    let image=product.image_url||"";
    if(sku===bladeSku&&image.startsWith("data:image/jpeg;")){
        const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(image));
        const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
        if(hash==="8231834cceccc3346892568bdab2a24dd084ebb9815f2a327f5422c0a6893a8a")image=site+"/assets/share-chop-saw-blade.jpg";
    }
    const brand=brandOverride.trim() || (sku===bladeSku?"Diablo":joint?seller:"");
    if(!brand)return {error:"Confirm the product brand."};
    try {
        const parsed=new URL(image);
        if(parsed.protocol!=="https:"||parsed.username||parsed.password)throw Error();
        image=parsed.href;
    }catch {return {error:"Add a direct public HTTPS product photo."};}
    const url=site+"/reviews.html?"+new URLSearchParams({sku,utm_source:"chatgpt",utm_medium:"shopping",utm_campaign:"openai_product_feed"});
    return {row:{
        item_id:product.id,title,description:desc,url,brand,seller_name:seller,image_url:image,
        availability:!product.out_of_stock&&stock>0?"in_stock":"out_of_stock",
        price:(cents/100).toFixed(2)+" USD",target_countries:"US",store_country:"US",
        is_eligible_search:true,is_eligible_checkout:false,is_ads_eligible:false
    }};
}
export function encodeCSV(rows){
    const quote=value=>'"'+String(value??"").replaceAll('"','""')+'"';
    return [columns.join(","),...rows.map(row=>columns.map(key=>quote(row[key])).join(","))].join("\r\n")+"\r\n";
}

if(typeof document!=="undefined"&&el("shopping-master")){
    const master=el("shopping-master"),state=el("shopping-state"),validation=el("shopping-validation");
    const refresh=el("shopping-validate"),download=el("shopping-download"),list=el("shopping-products");
    const stats=el("shopping-attribution"),tab=document.querySelector('[data-owner-tab="chatgpt-shopping"]');
    let rows=[],loaded=false;

    function showState(enabled){
        state.textContent=(enabled?"Test switch enabled.":"Master switch is off.")+" No feed is connected to OpenAI.";
    }
    async function referrals(){
        const results=await Promise.all([
            db.from("shopping_referral_visits").select("id",{count:"exact",head:true}),
            db.from("shopping_referral_orders").select("order_id,live_orders!inner(status)",{count:"exact",head:true}).eq("live_orders.status","paid")
        ]);
        stats.textContent=results.some(r=>r.error)?"Referral totals unavailable.":(results[0].count||0)+" referred visits · "+(results[1].count||0)+" paid referred orders";
    }
    async function validate(){
        if(refresh.disabled)return;
        refresh.disabled=true;master.disabled=true;download.disabled=true;
        list.replaceChildren();validation.textContent="Checking the current Supabase catalog…";
        rows=[];
        try{
            const [catalog,opted,settings,shared]=await Promise.all([
                pageOwnerRows("products","id,sku,name,category,description,price,stock_quantity,image_url,active,draft,out_of_stock","id"),
                pageOwnerRows("shopping_feed_products","product_id,listed,brand","product_id"),
                db.from("shopping_feed_settings").select("enabled,validated_at").eq("id",true).single(),
                db.from("shared_inventory").select("stock_quantity").eq("sku","joint-protectors").single()
            ]);
            if(settings.error||shared.error)throw Error("Could not read the current feed settings or inventory.");
            master.checked=settings.data.enabled;master.disabled=false;showState(master.checked);
            const flags=new Map(opted.map(row=>[row.product_id,row]));
            let rejected=0;
            for(const product of catalog.sort((a,b)=>a.name.localeCompare(b.name))){
                const settings=flags.get(product.id);
                const listed=settings?.listed===true;
                const entry=await previewProduct(product,shared.data.stock_quantity,settings?.brand??"");
                if(listed){
                    if(entry.row)rows.push(entry.row);
                    else rejected++;
                }
                const card=node("article");card.className="product";
                const toggle=node("input");toggle.type="checkbox";toggle.checked=listed;toggle.style.width="auto";
                const label=node("label");label.append(toggle,document.createTextNode(" List on ChatGPT Shopping"));
                const note=node("p",entry.error||entry.row.price+" · "+entry.row.availability.replaceAll("_"," "));
                const brand=node("input");brand.type="text";brand.maxLength=100;brand.value=settings?.brand??"";
                const brandLabel=node("label","Brand override");brandLabel.append(brand);
                const saveBrand=node("button","Save Brand");saveBrand.type="button";
                card.append(node("h4",product.name),label,brandLabel,saveBrand,note);
                async function save(){
                    toggle.disabled=saveBrand.disabled=true;
                    const values={listed:toggle.checked,brand:brand.value.trim()};
                    try{
                        const query=db.from("shopping_feed_products");
                        const r=flags.has(product.id)
                            ? await query.update(values).eq("product_id",product.id).select("product_id").single()
                            : await query.insert({product_id:product.id,...values}).select("product_id").single();
                        if(r.error)throw Error("Could not save the product preference.");
                        await validate();
                    }catch(error){validation.textContent=error.message;toggle.checked=listed;toggle.disabled=saveBrand.disabled=false;}
                }
                toggle.onchange=save;
                saveBrand.onclick=save;
                list.append(card);
            }
            const time=new Date().toISOString();
            const saved=await db.from("shopping_feed_settings").update({
                validated_at:time,valid_products:rows.length,rejected_products:rejected
            }).eq("id",true).select("id").single();
            if(saved.error)throw Error("Preview generated, but the validation timestamp could not be saved.");
            validation.textContent="Last private synchronization: "+new Date(time).toLocaleString()+
                " · "+rows.length+" ready · "+rejected+" flagged locally. OpenAI import: not connected.";
            loaded=true;
            download.disabled=!rows.length;
        }catch(error){validation.textContent=error.message;master.disabled=!loaded;}
        finally{refresh.disabled=false;referrals().catch(()=>{stats.textContent="Referral totals unavailable.";});}
    }
    master.onchange=async()=>{
        master.disabled=true;
        const enabled=master.checked;
        try{
            const {error}=await db.from("shopping_feed_settings").update({enabled}).eq("id",true).select("id").single();
            if(error)throw Error("Could not save the master switch.");
            showState(enabled);
        }catch(error){master.checked=!enabled;state.textContent=error.message;}
        finally{master.disabled=false;}
    };
    download.onclick=()=>{
        if(!rows.length)return;
        const link=node("a");
        link.href=URL.createObjectURL(new Blob([encodeCSV(rows)],{type:"text/csv;charset=utf-8"}));
        link.download="copes-chatgpt-shopping-private-preview.csv";
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
    refresh.onclick=validate;
    tab.addEventListener("click",validate);
}
