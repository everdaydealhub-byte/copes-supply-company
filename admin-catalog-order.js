(() => {
    "use strict";

    const { category, categories, sortBySavedOrder } = window.catalogDisplayOrder;
    const panel = el("catalogOrderPanel");
    const list = el("catalogOrderList");
    const status = el("catalogOrderStatus");
    const save = el("catalogOrderSave");
    const cancel = el("catalogOrderCancel");
    const launchers = { products: el("reorderProducts"), categories: el("reorderCategories") };
    let editor = null;

    function close(restoreFocus = true) {
        const launcher = editor && launchers[editor.kind];
        editor = null;
        panel.hidden = true;
        cancel.disabled = false;
        status.textContent = "";
        list.replaceChildren();
        if (restoreFocus) launcher?.focus();
    }

    function render(focusItem, focusStep) {
        list.replaceChildren();
        for (const group of editor.groups) {
            if (group.label) {
                const heading = document.createElement("h4");
                heading.textContent = group.label;
                list.append(heading);
            }
            const rows = document.createElement("ol");
            rows.className = "catalog-order-rows";
            group.items.forEach((item, index) => {
                const row = document.createElement("li");
                const label = document.createElement("span");
                label.textContent = item.label;
                const actions = document.createElement("div");
                const arrows = [-1, 1].map(step => {
                    const arrow = document.createElement("button");
                    arrow.type = "button";
                    arrow.textContent = step < 0 ? "↑" : "↓";
                    arrow.setAttribute("aria-label", "Move " + item.label + (step < 0 ? " up" : " down"));
                    const target = index + step;
                    arrow.disabled = editor.saving || target < 0 || target >= group.items.length;
                    arrow.onclick = () => {
                        [group.items[index], group.items[target]] = [group.items[target], group.items[index]];
                        editor.dirty = true;
                        status.textContent = item.label + " moved to position " + (target + 1) + ".";
                        render(item, step);
                    };
                    actions.append(arrow);
                    return arrow;
                });
                row.append(label, actions);
                rows.append(row);
                if (item === focusItem) queueMicrotask(() => {
                    const preferred = arrows[focusStep < 0 ? 0 : 1];
                    (preferred.disabled ? arrows.find(arrow => !arrow.disabled) : preferred)?.focus();
                });
            });
            list.append(rows);
        }
        save.disabled = editor.saving || !editor.dirty;
    }

    async function open(kind) {
        if (editor?.saving) return;
        if (editor?.dirty && !confirm("Discard unsaved ordering changes?")) return;
        close(false);
        const draft = { kind, groups: [], dirty: false, saving: false };
        editor = draft;
        panel.hidden = false;
        const title = kind === "products" ? "Products" : "Categories";
        el("catalogOrderTitle").textContent = "Reorder " + title;
        save.textContent = "Save " + (kind === "products" ? "Product" : "Category") + " Order";
        save.disabled = true;
        el("catalogOrderTitle").focus();
        status.textContent = "Loading saved order…";
        try {
            const { data: sessionData } = await db.auth.getSession();
            if (sessionData.session?.user.id !== OWNER_ID) throw Error("Sign in as the owner to reorder the catalog.");
            const { data: saved, error } = await db.from("catalog_display_order")
                .select("items,revision").eq("kind", kind).single();
            if (error) throw error;
            const products = [];
            for (let offset = 0; editor === draft; offset += 250) {
                const result = await db.from("products").select("id,sku,name,category,active")
                    .order("created_at").order("id").range(offset, offset + 249);
                if (result.error) throw result.error;
                products.push(...result.data);
                if (result.data.length < 250) break;
            }
            if (editor !== draft) return;
            const labels = categories(products);
            draft.revision = saved.revision;
            if (kind === "categories") {
                draft.groups = [{ items: sortBySavedOrder(labels.keys(), saved.items)
                    .map(key => ({ key, label: labels.get(key) })) }];
            } else {
                const groups = new Map();
                for (const product of sortBySavedOrder(products, saved.items, product => product.id)) {
                    const { key } = category(product);
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key).push({
                        key: product.id,
                        label: product.name + (product.active ? "" : " (Inactive)")
                    });
                }
                draft.groups = [...labels.keys()].filter(key => groups.has(key))
                    .map(key => ({ label: labels.get(key), items: groups.get(key) }));
            }
            status.textContent = draft.groups.length ? "" : "No products to reorder yet.";
            render();
        } catch (error) {
            if (editor === draft) status.textContent = error.message || "Unable to load saved order.";
        }
    }

    for (const [kind, button] of Object.entries(launchers)) button.onclick = () => open(kind);
    cancel.onclick = () => close();
    el("logoutButton").addEventListener("click", () => close(false));
    save.onclick = async () => {
        const draft = editor;
        if (!draft?.dirty || draft.saving) return;
        draft.saving = true;
        cancel.disabled = true;
        status.textContent = "Saving order…";
        render();
        try {
            const items = draft.groups.flatMap(group => group.items.map(item => item.key));
            const { data, error } = await db.from("catalog_display_order")
                .update({ items, revision: draft.revision + 1 })
                .eq("kind", draft.kind).eq("revision", draft.revision).select("revision");
            if (error) throw error;
            if (!data.length) throw Error("Order was not saved. It may have changed elsewhere. Cancel and reopen to load the current order.");
            if (editor === draft) {
                close();
                el("catalogOrderNotice").textContent = draft.kind === "products" ? "Product order saved." : "Category order saved.";
            }
        } catch (error) {
            if (editor === draft) status.textContent = error.message || "Unable to save order.";
        } finally {
            if (editor === draft) {
                draft.saving = false;
                cancel.disabled = false;
                render();
                save.focus();
            }
        }
    };
})();
