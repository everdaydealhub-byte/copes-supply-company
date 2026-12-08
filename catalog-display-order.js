(() => {
    "use strict";

    const builtIn = new Map([
        ["power trowel blades", "Power Trowel Blades"],
        ["concrete finishing tools", "Concrete Finishing Tools"],
        ["diamond blades & skid plates", "Diamond Blades & Skid Plates"],
        ["joint protectors", "Joint Protectors"],
        ["equipment replacement parts", "Equipment Replacement Parts"],
        ["jobsite tools & accessories", "Jobsite Tools & Accessories"],
        ["chop saw blades", "Chop Saw Blades"]
    ]);

    function category(product) {
        const label = String(product.category || "").trim().replace(/\s+/g, " ");
        let key = label.toLowerCase() || "uncategorized";
        if (/^joint[- ]protectors?$/.test(key) || (!label && /^jp[-_ ]/i.test(product.sku))) {
            key = "joint protectors";
        }
        if (/^chop[- ]saw[- ]blades?$/.test(key)) key = "chop saw blades";
        return { key, label: builtIn.get(key) || label || "Uncategorized" };
    }

    function categories(products) {
        const result = new Map(builtIn);
        for (const product of products) {
            const { key, label } = category(product);
            if (!result.has(key)) result.set(key, label);
        }
        return result;
    }

    function sortBySavedOrder(items, order, key = item => item) {
        const rank = new Map((order || []).map((id, index) => [id, index]));
        return [...items].sort((a, b) =>
            (rank.get(key(a)) ?? order?.length ?? 0) - (rank.get(key(b)) ?? order?.length ?? 0)
        );
    }

    window.catalogDisplayOrder = { category, categories, sortBySavedOrder };
})();
