(() => {
    "use strict";
    const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
    const maxVideos = 24;
    const channel = "https://www.youtube.com/@adamcope8877";

    function youtubeId(value) {
        try {
            const url = new URL(value.trim());
            if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
            const youtube = ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname);
            const id = url.hostname === "youtu.be"
                ? url.pathname.match(/^\/([^/]+)\/?$/)?.[1]
                : youtube && (url.pathname === "/watch"
                    ? url.searchParams.get("v")
                    : url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)\/?$/)?.[1]);
            return typeof id === "string" && videoIdPattern.test(id) ? id : "";
        } catch {
            return "";
        }
    }

    function element(tag, text) {
        const item = document.createElement(tag);
        if (text !== undefined) item.textContent = text;
        return item;
    }

    function player(id, title) {
        if (!videoIdPattern.test(id)) return null;
        const frame = element("iframe");
        frame.title = title;
        frame.loading = "lazy";
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.allowFullscreen = true;
        frame.allow = "encrypted-media; picture-in-picture; fullscreen";
        frame.src = "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=0";
        return frame;
    }

    function section(videos) {
        const valid = Array.isArray(videos)
            ? videos.filter(video => typeof video?.id === "string" && videoIdPattern.test(video.id)
                && typeof video.title === "string" && video.title.trim())
            : [];
        if (!valid.length) return null;
        const root = element("section");
        root.className = "product-videos";
        root.append(element("h4", "How-To & Product Videos"));
        for (const {id, title} of valid) {
            root.append(element("p", title), player(id, title));
        }
        const link = element("a", "Cope’s Supply Company YouTube channel");
        link.href = channel;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        root.append(link);
        return root;
    }

    async function published(api, options, productId) {
        const filter = productId ? '&product_id=eq.' + encodeURIComponent(productId) : '';
        const byProduct = new Map();
        for (let offset = 0; ; offset += 250) {
            const response = await fetch(api + "rpc/storefront_product_instructional_videos?limit=250&offset=" + offset + filter, options);
            if (!response.ok) throw Error("Product videos are temporarily unavailable.");
            const rows = await response.json();
            for (const row of rows) byProduct.set(row.product_id, row.videos);
            if (rows.length < 250) return byProduct;
        }
    }

    function editor(root, db) {
        const list = root.querySelector(".product-video-list");
        const status = root.querySelector("[role=status]");
        const add = root.querySelector("[data-add-video]");
        const save = root.querySelector("[data-save-videos]");
        const table = () => db.from("product_instructional_videos");
        let selection;

        function button(label, action) {
            const control = element("button", label);
            control.type = "button";
            control.className = "secondary";
            control.onclick = action;
            return control;
        }

        function field(title, input) {
            const label = element("label", title);
            label.append(input);
            return label;
        }

        function updateButtons() {
            const rows = [...list.children];
            rows.forEach((row, i) => {
                row.querySelector("[data-up]").disabled = i === 0;
                row.querySelector("[data-down]").disabled = i === rows.length - 1;
            });
            add.disabled = !selection?.ready || rows.length >= maxVideos;
        }

        function addRow(video = {}) {
            const row = element("div");
            row.className = "product-video-row";
            const title = element("input");
            title.maxLength = 120;
            title.value = video.title || "";
            title.dataset.title = "";
            const url = element("input");
            url.type = "text";
            url.inputMode = "url";
            url.placeholder = "https://youtu.be/…";
            url.value = video.id ? "https://www.youtube.com/watch?v=" + video.id : "";
            url.dataset.url = "";
            const enabled = element("input");
            enabled.type = "checkbox";
            enabled.checked = video.enabled ?? false;
            enabled.dataset.enabled = "";
            const preview = element("div");
            const up = button("Move up", () => {
                if (row.previousElementSibling) row.previousElementSibling.before(row);
                updateButtons();
            });
            const down = button("Move down", () => {
                if (row.nextElementSibling) row.nextElementSibling.after(row);
                updateButtons();
            });
            up.dataset.up = "";
            down.dataset.down = "";
            url.addEventListener("input", () => preview.replaceChildren());
            row.append(field("Video title", title), field("YouTube URL", url), field("Publish video", enabled),
                button("Preview", () => {
                    const id = youtubeId(url.value);
                    preview.replaceChildren(id
                        ? player(id, title.value.trim() || "Product video preview")
                        : element("p", "Enter a valid YouTube video URL."));
                }), up, down, button("Remove", () => { row.remove(); updateButtons(); }), preview);
            list.append(row);
            updateButtons();
        }

        async function open(productId) {
            const current = {productId, ready: false, exists: false};
            selection = current;
            list.replaceChildren();
            save.disabled = true;
            updateButtons();
            status.textContent = productId ? "Loading videos…" : "Save the product first, then reopen it to add videos.";
            if (!productId) return;
            try {
                const {data, error} = await table().select("videos").eq("product_id", productId).maybeSingle();
                if (selection !== current) return;
                if (error) throw error;
                current.exists = Boolean(data);
                current.original = data?.videos;
                current.ready = true;
                for (const video of data?.videos || []) addRow(video);
                updateButtons();
                save.disabled = false;
                status.textContent = "";
            } catch {
                if (selection === current) status.textContent = "Videos could not load. Reopen the product to retry.";
            }
        }

        add.onclick = () => addRow();
        save.onclick = async () => {
            const current = selection;
            if (!current?.ready || save.disabled) return;
            const videos = [...list.children].map(row => ({
                id: youtubeId(row.querySelector("[data-url]").value),
                title: row.querySelector("[data-title]").value.trim(),
                enabled: row.querySelector("[data-enabled]").checked
            }));
            if (videos.some(video => !video.id || !video.title || video.title.length > 120)) {
                status.textContent = "Each video needs a title and a valid YouTube video URL.";
                return;
            }
            if (new Set(videos.map(video => video.id)).size !== videos.length) {
                status.textContent = "A video can appear only once per product.";
                return;
            }
            const startValues = JSON.stringify(videos);
            save.disabled = true;
            status.textContent = "Saving videos…";
            try {
                const request = current.exists
                    ? table().update({videos}).eq("product_id", current.productId).eq("videos", JSON.stringify(current.original))
                    : table().insert({product_id: current.productId, videos});
                const {data, error} = await request.select("videos").maybeSingle();
                if (selection !== current) return;
                if (error || !data) throw Error(error?.message || "Videos changed elsewhere. Reopen the product before saving.");
                current.exists = true;
                current.original = data.videos;
                status.textContent = JSON.stringify(data.videos.map(({id,title,enabled}) => ({id,title,enabled}))) === startValues
                    ? "Product videos saved." : "Product videos saved. Reopen the product to review them.";
            } catch (error) {
                if (selection === current) status.textContent = error.message || "Videos could not be saved.";
            } finally {
                if (selection === current) save.disabled = false;
            }
        };
        return {open};
    }

    window.productVideos = {youtubeId, player, section, published, editor};
})();