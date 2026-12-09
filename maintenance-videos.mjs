const types = Object.freeze({maintenance:"Maintenance", repair:"Repair", demo:"Product demonstration"});
const maxVideos = 12;
const table = "homepage_maintenance";

export function youtubeUrl(value, channel = false) {
    try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
        const youtube = ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname);
        if (channel) {
            const path = decodeURIComponent(url.pathname);
            return youtube && /^\/(?:@[\p{L}\p{N}_.-]+|(?:channel|c|user)\/[\p{L}\p{N}_.-]+)\/?$/u.test(path)
                ? "https://www.youtube.com" + url.pathname.replace(/\/$/, "") : "";
        }
        const id = url.hostname === "youtu.be" ? url.pathname.slice(1) : youtube
            ? (url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1])
            : "";
        return /^[A-Za-z0-9_-]{11}$/.test(id ?? "") ? "https://www.youtube.com/watch?v=" + id : "";
    } catch {
        return "";
    }
}

export function videoEntry(value) {
    const url = youtubeUrl(value?.url);
    const en = typeof value?.en === "string" ? value.en.trim() : "";
    const es = typeof value?.es === "string" ? value.es.trim() : "";
    const kind = value?.kind;
    if (!url || !en || !es || en.length > 120 || es.length > 120 || !Object.hasOwn(types, kind)) return null;
    return {url, en, es, kind};
}

async function storefront() {
    const channel = document.getElementById("maintenance-channel");
    const list = document.getElementById("maintenance-videos");
    try {
        const response = await fetch("https://qpaygnrzcwtrcbumfhvi.supabase.co/rest/v1/" + table + "?select=channel_url,videos&id=eq.true", {
            headers:{apikey:"sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9"}, cache:"no-store"
        });
        if (!response.ok) return;
        const [settings] = await response.json();
        if (!settings) return;
        const url = youtubeUrl(settings.channel_url, true);
        if (url) {
            channel.href = url;
            channel.hidden = false;
        }
        const spanish = document.documentElement.lang === "es-MX";
        const t = window.storeLanguage?.t ?? (value => value);
        for (const value of settings.videos.slice(0, maxVideos)) {
            const video = videoEntry(value);
            if (!video) continue;
            const item = document.createElement("li");
            item.className = "card";
            const type = document.createElement("small");
            type.textContent = t(types[video.kind]);
            const link = document.createElement("a");
            link.href = video.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = spanish ? video.es : video.en;
            item.append(type, link);
            list.append(item);
        }
        list.hidden = list.childElementCount === 0;
    } catch {
        // Leave the section description available if the settings cannot load.
    }
}

function editor(form) {
    const el = id => document.getElementById(id);
    const fields = el("maintenance-fields"), list = el("maintenance-editor-list");
    const template = el("maintenance-video-template"), status = el("maintenance-editor-status");
    const reload = el("maintenance-load"), addButton = el("maintenance-add");
    let loaded = false;
    let dirty = false;

    function add(video = {}) {
        if (list.childElementCount >= maxVideos) return;
        const row = template.content.firstElementChild.cloneNode(true);
        for (const input of row.querySelectorAll("[name]")) {
            if (video[input.name]) input.value = video[input.name];
        }
        row.querySelector("[data-remove]").onclick = () => {
            row.remove();
            dirty = true;
            addButton.disabled = false;
        };
        list.append(row);
        addButton.disabled = list.childElementCount >= maxVideos;
    }

    async function load() {
        if (reload.disabled) return;
        reload.disabled = fields.disabled = true;
        status.textContent = "Loading saved videos…";
        try {
            const {data,error} = await db.from(table).select("channel_url,videos").eq("id",true).single();
            if (error || !data) throw Error(error?.message || "Maintenance settings are unavailable.");
            form.elements.channel.value = data.channel_url;
            list.replaceChildren();
            addButton.disabled = false;
            for (const video of data.videos) add(video);
            loaded = true;
            dirty = false;
            status.textContent = "";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            fields.disabled = !loaded;
            reload.disabled = false;
        }
    }

    form.addEventListener("input", () => { dirty = true; });
    addButton.onclick = () => { add(); dirty = true; };
    reload.onclick = () => { if (!dirty || confirm("Discard unsaved video changes?")) load(); };
    document.querySelector('[data-owner-tab="maintenance"]').addEventListener("click", () => {
        if (!loaded) load();
    });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (fields.disabled) return;
        const channel = form.elements.channel.value.trim();
        const channel_url = channel ? youtubeUrl(channel,true) : "";
        if (channel && !channel_url) {
            status.textContent = "Enter a valid YouTube channel URL.";
            return;
        }
        const videos = [...list.children].map(row => videoEntry(Object.fromEntries(
            [...row.querySelectorAll("[name]")].map(input => [input.name,input.value])
        )));
        if (videos.includes(null) || new Set(videos.map(video => video.url)).size !== videos.length) {
            status.textContent = "Enter a different valid YouTube video link and both titles for every video.";
            return;
        }
        fields.disabled = reload.disabled = true;
        status.textContent = "Saving…";
        try {
            const {data,error} = await db.from(table).update({channel_url,videos}).eq("id",true).select("id").single();
            if (error || !data) throw Error(error?.message || "Only the owner can save these settings.");
            dirty = false;
            status.textContent = "Saved to the homepage.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            fields.disabled = reload.disabled = false;
        }
    });
}

if (typeof document !== "undefined") {
    const form = document.getElementById("maintenance-form");
    if (form) editor(form);
    else if (document.getElementById("maintenance-tips")) storefront();
}
