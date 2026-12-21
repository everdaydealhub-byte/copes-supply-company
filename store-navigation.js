(() => {
  "use strict";
  const button = document.getElementById("store-back");
  if (!button) return;
  const storefront = Boolean(document.getElementById("store-nav"));
  const key = "copeStoreNavV2";
  const category = hash => /^#(?:joint-protectors|chop-saw-blades|catalog-[^#]+)$/.test(hash);
  const home = hash => !hash || hash === "#home" || hash === "#categories";
  const current = () => history.state?.[key]?.hash === location.hash ? history.state[key] : null;
  const replace = data => history.replaceState({...history.state,[key]:{...current(),...data,hash:location.hash}},"");
  const selected = () => document.querySelector("#categories .appearance-link[aria-current=true]")?.hash;
  const getSession = suffix => { try { return JSON.parse(sessionStorage.getItem(key+suffix)); } catch { return null; } };
  const putSession = (suffix,value) => { try { sessionStorage.setItem(key+suffix,JSON.stringify(value)); } catch {} };
  function remember() {
    if (!storefront) return;
    const blade = selected() || getSession("-blade");
    replace({y:window.scrollY,blade});
    if (home(location.hash)) putSession("-home",{y:window.scrollY,blade});
  }
  function update() {
    button.hidden = storefront && home(location.hash);
    button.querySelector("[data-back-label]").textContent = document.documentElement.lang.startsWith("es") ? "Atrás" : "Back";
  }
  const trustedProduct = () => {
    const token = new URLSearchParams(location.search).get("store-return");
    try {
      const origin = new URL(document.referrer);
      return !!token && origin.origin === location.origin && ["/","/index.html"].includes(origin.pathname)
        && getSession("-product") === token && history.length > 1;
    } catch { return false; }
  };
  let previousHash = location.hash;
  let pending = 0;
  function scrollRoute(restore) {
    cancelAnimationFrame(pending);
    const state = current();
    pending = requestAnimationFrame(() => {
      const target = document.getElementById(location.hash.slice(1));
      const y = restore && Number.isFinite(state?.y) ? state.y : null;
      if (y !== null) window.scrollTo({top:y,behavior:"instant"});
      else if (home(location.hash) && location.hash !== "#categories") window.scrollTo({top:0,behavior:"instant"});
      else if (target && !target.hidden) target.scrollIntoView({block:"start",behavior:"instant"});
    });
  }
  function navigate(hash,restoreHome=false) {
    if (location.hash === hash) { scrollRoute(false); return; }
    remember();
    const oldURL = location.href, oldHash = location.hash;
    const saved = restoreHome ? getSession("-home") : null;
    history.pushState({[key]:{hash,previous:oldHash, ...saved}},"",hash);
    previousHash = hash;
    dispatchEvent(new HashChangeEvent("hashchange",{oldURL,newURL:location.href}));
  }
  if (storefront) {
    history.scrollRestoration = "manual";
    if (!current()) replace({});
    window.copeStoreNavigation = {
      selectedBlade: () => current()?.blade || getSession("-blade"),
      rememberBlade: hash => {if(hash){putSession("-blade",hash);if(home(location.hash))replace({blade:hash});}},
      catalogReady: () => scrollRoute(true),
      route: navigate
    };
    document.addEventListener("click",event=>{
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest("a");
      if (!link || link.target || link.hasAttribute("download")) return;
      if (link.matches("[data-store-product-link]")) {
        remember();
        try {
          const token = crypto.randomUUID();
          putSession("-product",token);
          const url = new URL(link.href);
          url.searchParams.set("store-return",token);
          link.href = url.href;
        } catch {}
        return;
      }
      if (!link.getAttribute("href")?.startsWith("#") || !link.hash) return;
      if (!document.getElementById(link.hash.slice(1)) && !category(link.hash)) return;
      event.preventDefault();
      navigate(link.hash);
    });
    addEventListener("hashchange",()=>{
      if (!current()) replace({previous:previousHash});
      previousHash = location.hash;
      update();
      scrollRoute(true);
    });
    addEventListener("pageshow",()=>{update();scrollRoute(true);});
    addEventListener("pagehide",remember);
    let timer;
    addEventListener("scroll",()=>{
      clearTimeout(timer);
      const hash = location.hash;
      timer = setTimeout(()=>{ if (hash===location.hash) remember(); },120);
    },{passive:true});
  }
  button.addEventListener("click",()=>{
    if (!storefront) {
      if (trustedProduct()) { history.back(); return; }
      location.assign("index.html"+(category(button.dataset.category || "") ? button.dataset.category : "#categories"));
      return;
    }
    const hash = location.hash, prior = current()?.previous;
    if (hash === "#cart" && prior !== undefined ||
        category(hash) && home(prior ?? "unknown") ||
        hash === "#bulk-quote" && prior === "#joint-protectors" ||
        !home(hash) && !category(hash) && hash !== "#cart" && hash !== "#bulk-quote" && prior !== undefined) {
      history.back(); return;
    }
    navigate(hash === "#bulk-quote" ? "#joint-protectors" : "#categories",true);
  });
  const bar = button.closest("nav");
  if (bar && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(()=>document.documentElement.style.scrollPaddingTop=(bar.offsetHeight+8)+"px").observe(bar);
  }
  update();
})();
