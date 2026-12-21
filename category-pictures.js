(() => {
  "use strict";
  const table = "storefront_category_pictures";
  const max = 175000;
  const validImage = value => typeof value === "string" && value.length >= 30 && value.length <= max && /^data:image\/(?:jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
  async function compress(file) {
    if (!file || !["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 20000000)
      throw Error("Choose a JPG, PNG or WebP under 20 MB.");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image(); image.src = url; await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw Error("Invalid image.");
      let edge = 1000;
      for (let i=0; i<7; i++, edge=Math.floor(edge*.75)) {
        const scale = Math.min(1, edge/Math.max(image.naturalWidth,image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth*scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight*scale));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        for (const quality of [.84,.68,.52]) {
          let data = canvas.toDataURL("image/webp",quality);
          if (!data.startsWith("data:image/webp")) data = canvas.toDataURL("image/jpeg",quality);
          if (validImage(data)) return data;
        }
      }
      throw Error("Image exceeds the picture storage limit after compression.");
    } finally { URL.revokeObjectURL(url); }
  }
  function mountStore(api, options, grids) {
    const routeMap = new Map();
    for (const [key,id] of grids) {
      const grid = document.getElementById(id);
      if (grid) routeMap.set("#"+grid.closest("section").id,{key,grid});
    }
    const loaded = new Set();
    async function show() {
      const current = routeMap.get(location.hash);
      if (!current || loaded.has(current.key)) return;
      loaded.add(current.key);
      try {
        const res = await fetch(api+table+"?select=image_data&category_key=eq."+encodeURIComponent(current.key)+"&limit=1",options);
        if (!res.ok) throw Error("Category picture unavailable.");
        const rows = await res.json();
        if (!validImage(rows?.[0]?.image_data)) return;
        const img = document.createElement("img");
        img.className="category-picture";
        // Decorative photograph; the category heading provides the accessible name.
        img.alt=""; img.decoding="async"; img.loading="lazy";
        img.src=rows[0].image_data;
        img.onerror=()=>img.remove();
        current.grid.before(img);
      } catch { loaded.delete(current.key); }
    }
    addEventListener("hashchange",show);
    void show();
  }
  window.categoryPictures = {compress, validImage, mountStore};
})();
