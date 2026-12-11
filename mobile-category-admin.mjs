const form = document.getElementById("mobile-category-layout");
const choice = document.getElementById("mobile-category-choice");
const status = document.getElementById("mobile-category-status");
const button = form.querySelector("button");
const table = "storefront_category_appearance";

async function load() {
  const {data,error} = await db.from(table).select("mobile_trowel").eq("id",true).single();
  if (error || !data) {
    status.textContent = "The published-layout setting is not available yet.";
    return;
  }
  choice.value = data.mobile_trowel ? "trowel" : "original";
  choice.disabled = button.disabled = false;
}

form.addEventListener("submit",async event=>{
  event.preventDefault();
  if(button.disabled)return;
  button.disabled=true;
  const {data,error} = await db.from(table)
    .update({mobile_trowel:choice.value==="trowel"}).eq("id",true).select("mobile_trowel").single();
  status.textContent = error||!data ? "Could not save the layout. Check your admin session and try again." : "Mobile layout saved.";
  button.disabled=false;
});
load().catch(()=>{status.textContent="Could not load the mobile layout setting.";});
