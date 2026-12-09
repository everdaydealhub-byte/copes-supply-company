const site="https://shopcopessupply.com";
const brand="Cope's Supply Company";
const previewFiles=new Map(Object.entries({
  "jp- 50": "protectors-50",
  "jp- Bulk  – $0.9 each. Minimum  1000 pieces  ($89.99": "protectors-1000",
  "jp-100": "protectors-100",
  "jp-150": "protectors-150",
  "jp-500": "protectors-500",
  "sb cut off wheel for dewalt chop saw 9 inch blade  for metal cutting": "chop-saw-blade"
}));
const language=document.documentElement.lang==="es-MX"?"es-MX":"en";
const spanish=language==="es-MX";
const t=(en,es)=>spanish?es:en;
const element=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
function control(text){const button=element("button",text);button.type="button";return button;}

export function shareLink(sku){
    if(!sku)return site+(spanish?"/share/es.html":"/");
    if(previewFiles.has(sku))return site+"/share/"+previewFiles.get(sku)+(spanish?"-es":"")+".html";
    return site+"/reviews.html?"+new URLSearchParams({sku,lang:language});
}

function copyDialog(data,trigger){
    const dialog=element("dialog");
    dialog.className="store-share-dialog";
    const heading=element("h2",t("Share link","Compartir enlace"));
    heading.id="share-dialog-title";
    dialog.setAttribute("aria-labelledby",heading.id);
    const label=element("label",t("Public link","Enlace público"));
    const link=element("input");
    link.type="url";link.readOnly=true;link.value=data.url;
    link.addEventListener("focus",()=>link.select());
    label.append(link);
    const copy=control(t("Copy Link","Copiar enlace"));
    const close=control(t("Close","Cerrar"));
    const status=element("p");
    status.setAttribute("role","status");
    copy.onclick=async()=>{
        try{
            await navigator.clipboard.writeText(data.url);
            status.textContent=t("Link copied.","Enlace copiado.");
        }catch{
            link.focus();link.select();
            status.textContent=t("Select and copy the link.","Selecciona y copia el enlace.");
        }
    };
    close.onclick=()=>dialog.close();
    dialog.addEventListener("close",()=>{dialog.remove();trigger.focus({preventScroll:true});},{once:true});
    const actions=element("div");actions.className="store-share-actions";actions.append(copy,close);
    dialog.append(heading,label,actions,status);
    document.body.append(dialog);
    dialog.showModal();copy.focus();
}

async function share(data,trigger){
    try{
        if(typeof navigator.share==="function"&&(!navigator.canShare||navigator.canShare(data))){
            await navigator.share(data);
            return;
        }
    }catch(error){
        if(error.name==="AbortError")return;
    }
    copyDialog(data,trigger);
}
const home=document.getElementById("share-website");
if(home)home.addEventListener("click",()=>share({
    title:brand,text:t("Concrete finishing tools, blades, joint protectors, and equipment replacement parts from Cope’s Supply Company.","Herramientas para acabado de concreto, discos, protectores de juntas y refacciones para equipo de Cope’s Supply Company."),url:shareLink()
},home));
const productPanel=document.getElementById("productDetail");
function addProductShare(){
    const product=window.storeShareProduct;
    if(!productPanel||!product?.sku||productPanel.querySelector(".share-product"))return;
    const trigger=control(t("Share Product","Compartir producto"));
    trigger.className="store-share-button share-product";
    trigger.onclick=()=>share({title:product.title,text:product.description,url:shareLink(product.sku)},trigger);
    productPanel.append(trigger);
}
window.addEventListener("store-share-product-ready",addProductShare);
addProductShare();
