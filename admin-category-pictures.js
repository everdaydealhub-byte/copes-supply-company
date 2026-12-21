(() => {
  "use strict";
  const form = document.getElementById("category-picture-form");
  if (!form) return;
  const choice = form.querySelector("select");
  const file = form.querySelector("input[type=file]");
  const preview = form.querySelector("img");
  const status = form.querySelector("[role=status]");
  const save = form.querySelector("button[type=submit]");
  const remove = form.querySelector("[data-remove-category-picture]");
  const table = "storefront_category_pictures";
  let pending = "", saved = "", busy = false, loaded = false;
  function image(data) {
    preview.hidden = !data;
    if(data) preview.src = data; else preview.removeAttribute("src");
  }
  function controls() {
    choice.disabled = busy;
    file.disabled = busy || !loaded;
    save.disabled = busy || !loaded || !pending || pending === saved;
    remove.disabled = busy || !loaded || !saved;
  }
  async function load() {
    if (busy) return;
    busy = true; loaded = false; saved = pending = ""; image(""); controls();
    status.textContent = "Loading category picture…";
    try {
      const {data,error} = await db.from(table).select("image_data").eq("category_key",choice.value).maybeSingle();
      if (error) throw error;
      saved = pending = window.categoryPictures.validImage(data?.image_data) ? data.image_data : "";
      image(saved); loaded = true; status.textContent = saved ? "Current published picture." : "No picture published for this category.";
    } catch { status.textContent = "Category picture storage is not ready. Try again after setup."; }
    finally { busy=false; controls(); }
  }
  function open() {
    if (busy) return;
    const old = choice.value;
    choice.replaceChildren();
    for (const [key,label] of window.catalogDisplayOrder.categories(products)) {
      const option = document.createElement("option"); option.value=key; option.textContent=label; choice.append(option);
    }
    if ([...choice.options].some(o=>o.value===old)) choice.value=old;
    void load();
  }
  document.querySelector('[data-owner-tab="appearance"]').addEventListener("click",open);
  choice.addEventListener("change",load);
  file.addEventListener("change",async()=>{
    const input=file.files[0]; if(!input||busy||!loaded)return;
    busy=true;controls();status.textContent="Compressing picture…";
    try {
      pending=await window.categoryPictures.compress(input);
      image(pending);status.textContent="Picture ready. Click Save Category Picture to publish.";
    } catch(e){status.textContent=e.message;pending=saved;image(saved);}
    finally {busy=false;file.value="";controls();}
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();if(busy||!loaded||!window.categoryPictures.validImage(pending))return;
    busy=true;controls();status.textContent="Saving…";
    try {
      const {data,error}=await db.from(table).upsert({category_key:choice.value,image_data:pending},{onConflict:"category_key"}).select("category_key").single();
      if(error||!data)throw Error("Save failed.");
      saved=pending;status.textContent="Category picture published.";
    } catch {status.textContent="Could not save picture. Check your owner MFA session and try again.";}
    finally {busy=false;controls();}
  });
  remove.addEventListener("click",async()=>{
    if(busy||!loaded||!saved||!confirm("Remove only the published picture for this category? Products and inventory will not change."))return;
    busy=true;controls();status.textContent="Removing…";
    try {
      const {data,error}=await db.from(table).delete().eq("category_key",choice.value).select("category_key");
      if(error||!data?.length)throw Error("Remove failed.");
      saved=pending="";image("");status.textContent="Category picture removed.";
    } catch {status.textContent="Could not remove picture. Check your owner MFA session.";}
    finally {busy=false;controls();}
  });
  controls();
})();
