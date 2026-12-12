"use strict";

async function pageOwnerRows(table, columns, sort, configure = query => query) {
    const rows = [];
    for (let offset = 0; ; offset += 250) {
        const { data, error } = await configure(db.from(table).select(columns))
            .order(sort).range(offset, offset + 249);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 250) return rows;
    }
}

function labelSelection(id, mode) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = id;
    input.dataset.printLabel = mode;
    label.append(input, " Select label for batch printing");
    return label;
}

(() => {
function orderPricingBreakdown(order) {
    const adjusted = order.subtotal_cents;
    const original = Array.isArray(order.items) && order.items.length && order.items.every(item =>
        Number.isSafeInteger(item?.unit_cents) && item.unit_cents >= 0 &&
        Number.isSafeInteger(item.quantity) && item.quantity > 0)
        ? order.items.reduce((sum, item) => sum + item.unit_cents * item.quantity, 0)
        : null;
    const savings = Number.isSafeInteger(original) && Number.isSafeInteger(adjusted) && original >= adjusted
        ? original - adjusted : null;
    const amounts = [adjusted, order.shipping_cents, order.tax_cents];
    const total = amounts.every(amount => Number.isSafeInteger(amount) && amount >= 0)
        ? amounts.reduce((sum, amount) => sum + amount, 0) : null;
    return {
        original: savings === null ? null : original,
        savings,
        adjusted,
        shipping: order.shipping_cents,
        tax: order.tax_cents,
        total: Number.isSafeInteger(total) ? total : null
    };
}

    const origin = "https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/";
    const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    const money = cents => cents == null ? "Unknown" : currency.format(cents / 100);
    const stamp = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short"
    });
    const centralDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
    });
    const orderFields = [
        "id","created_at","paid_at","status","items","inventory_state","fulfillment_state","packing_stage",
        "subtotal_cents","shipping_cents","tax_cents","customer_email","shipping_details","shipping_service",
        "shipping_quote","parcel_labels","label_state","label_transaction_id","label_refund_status","tracking_number",
        "delivered_at","shipped_at","shipment_email_status","confirmation_status","confirmed_package","label_carrier","label_service","shipment_tracking_status"
    ].join(",");
    let ownerOrders = [];
    let shownCount = 50;
    let reportRows = [];

    function element(tag, text) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function statusOf(order) {
        if (order.status === "refunded") return "Refunded";
        if (["expired","cancelled"].includes(order.status)) return "Canceled";
        if (order.status === "review" || order.fulfillment_state === "needs_review") return "Needs Review";
        if (order.status !== "paid") return "Pending Payment";
        if (order.delivered_at) return "Delivered";
        if (order.fulfillment_state === "shipped") return "Shipped";
        if (order.packing_stage === "ready") return "Ready to Ship";
        if (order.packing_stage === "packaging") return "Awaiting Packaging";
        return "Paid";
    }

    function addressLines(order) {
        const shipping = order.shipping_details;
        const address = shipping?.address;
        return [shipping?.name, address?.line1, address?.line2,
            [address?.city, address?.state, address?.postal_code].filter(Boolean).join(" "),
            address?.country].filter(Boolean);
    }

    async function ownerAction(endpoint, body, pdf = false) {
        const { data: { session } } = await db.auth.getSession();
        if (session?.user.id !== OWNER_ID) throw Error("Sign in as the owner.");
        const response = await fetch(origin + endpoint, {
            method: "POST",
            headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json",
                apikey: "sb_publishable_YpyqghQLd8XJzi7yehQJPw_7yNkF3C9" },
            body: JSON.stringify(body)
        });
        if (pdf && response.ok) return response.blob();
        const result = await response.json();
        if (!response.ok) throw Error(result.error || "Order action could not be completed.");
        return result;
    }

    function printPackingSlip(order) {
        const popup = window.open("", "_blank");
        if (!popup) throw Error("Allow pop-ups to print packing slips.");
        popup.opener = null;
        const doc = popup.document;
        doc.title = "Packing Slip " + order.id;
        const style = doc.createElement("style");
        style.textContent = "body{font:16px Arial,sans-serif;margin:32px;color:#111}p{margin:5px 0}li{padding:6px 0}@media print{button{display:none}}";
        doc.head.append(style);
        const n = (tag, value) => {
            const item = doc.createElement(tag);
            item.textContent = value;
            return item;
        };
        doc.body.append(n("h1","Cope’s Supply Company"), n("h2","Packing Slip"),
            n("p","Order " + order.id), n("p",stamp.format(new Date(order.paid_at || order.created_at))),
            n("h3","Ship to"));
        addressLines(order).forEach(line => doc.body.append(n("p",line)));
        const list = n("ul","");
        for (const item of order.items) list.append(n("li", item.quantity + " × " + item.name + " (" + item.sku + ")"));
        const print = n("button","Print packing slip");
        print.onclick = () => popup.print();
        doc.body.append(n("h3","Items"),list,print);
        popup.focus();
    }

    function printPaidInvoice(order) {
        const pricing = orderPricingBreakdown(order);
        if (!order.paid_at || pricing.total === null) throw Error("Verified paid total unavailable.");
        const popup = window.open("", "_blank");
        if (!popup) throw Error("Allow pop-ups to print invoices.");
        popup.opener = null;
        const doc = popup.document;
        doc.title = "Paid invoice " + order.id;
        const node = (tag, value) => {
            const el = doc.createElement(tag);
            el.textContent = value;
            return el;
        };
        doc.head.append(node("style","body{font:15px system-ui,sans-serif;color:#161b24;max-width:760px;margin:32px auto;padding:0 16px}table{width:100%;border-collapse:collapse}td,th{text-align:left;border-bottom:1px solid #ccd3da;padding:8px}dt{font-weight:600}dd{margin:0 0 8px} @media print{button{display:none}}"));
        doc.body.append(node("h1","Cope’s Supply Company"),node("p","Smithville, Tennessee · shopcopessupply.com"),
            node("h2","Paid invoice"),node("p","Order "+order.id),
            node("p","Payment date: "+stamp.format(new Date(order.paid_at))+" Central"));
        const table = node("table","");
        const heading = node("tr","");
        for (const label of ["Item","Quantity","Original unit price"]) heading.append(node("th",label));
        table.append(heading);
        for (const item of order.items ?? []) {
            const row = node("tr","");
            row.append(node("td",item.name),node("td",String(item.quantity)),node("td",money(item.unit_cents)));
            table.append(row);
        }
        const totals = node("dl","");
        const rows = [
            ["Original product subtotal",pricing.original],["Bulk purchase savings",pricing.savings],
            ["Adjusted product subtotal",pricing.adjusted],["Shipping charges",pricing.shipping],
            ["Sales tax",pricing.tax],["Final total paid",pricing.total]
        ];
        if(order.refunded_cents>0)rows.push(["Refunded to date",order.refunded_cents]);
        for(const [label,value] of rows) totals.append(node("dt",label),node("dd",money(value)));
        const print = node("button","Print or save as PDF");
        print.onclick=()=>popup.print();
        doc.body.append(table,totals,print);
        popup.focus();
    }

    async function printWireless(ids, mode) {
        el("bluetoothPrinterPanel").open = true;
        if (!ids.length || ids.length > 20) throw Error("Select 1 to 20 labels.");
        if (!window.storeBluetoothLabels) throw Error("Wireless printing failed to load. Refresh or open the PDF to print.");
        await window.storeBluetoothLabels.print(() =>
            ownerAction("store-order-operations", { action:"batch", ids, mode }, true));
    }

    window.storeSandboxWirelessLabelButton = id => {
        const buttons = document.createDocumentFragment();
        actionButton(buttons,"Print Wirelessly",() => printWireless([id],"test"),el("batchTestLabelStatus"));
        return buttons;
    };

    async function openLabels(ids, mode) {
        if (!ids.length || ids.length > 20) throw Error("Select 1 to 20 labels.");
        const popup = window.open("", "_blank");
        if (!popup) throw Error("Allow pop-ups to open labels.");
        popup.opener = null;
        popup.document.body.textContent = "Preparing label PDF…";
        try {
            const pdf = await ownerAction("store-order-operations", { action:"batch", ids, mode }, true);
            const url = URL.createObjectURL(pdf);
            popup.location.replace(url);
            setTimeout(() => URL.revokeObjectURL(url), 180000);
        } catch (error) {
            popup.close();
            throw error;
        }
    }

    function actionButton(parent, label, action, status = el("liveOrderActionStatus")) {
        const button = element("button",label);
        button.type = "button";
        button.onclick = async () => {
            button.disabled = true;
            status.textContent = "";
            try { await action(); }
            catch (error) { status.textContent = error.message; }
            finally { button.disabled = false; }
        };
        parent.append(button);
        return button;
    }

    function packageControls(card, order) {
        const form=element("fieldset");
        form.className="order-package";
        const root=element("div"), results=element("div"), feedback=element("p");
        feedback.setAttribute("role","status");
        const initial=order.confirmed_package || order.shipping_quote?.package || {};
        const parcels=initial.parcels || [initial];
        let revision=0;
        let profiles=[];
        form.append(element("legend","Confirm packed parcels"),
            element("p","Confirm each parcel's outside dimensions and total packed weight. Postage above the amount collected is blocked."),root);
        const invalidate=()=>{revision++;results.replaceChildren();};
        const appendParcel=(parcel={})=>{
            const row=element("fieldset"), fields=element("div");
            row.className="order-package";
            fields.className="order-columns";
            row.append(element("legend","Parcel"), fields);
            const inputs={};
            const profile=element("select"), profileLabel=element("label","Saved package");
            profile.append(new Option("Custom dimensions",""));
            for(const p of profiles)profile.append(new Option(p.name,p.id));
            profileLabel.append(profile);
            fields.append(profileLabel);
            profile.onchange=()=>{
                const p=profiles.find(p=>p.id===profile.value);
                if(p){inputs.length.value=p.length_in;inputs.width.value=p.width_in;inputs.height.value=p.height_in;}
                invalidate();
            };
            for(const [key,label,max] of [["length","Length (in)",108],["width","Width (in)",108],
                ["height","Height (in)",108],["weight_oz","Total packed weight (oz)",2400]]) {
                const wrapper=element("label",label), input=element("input");
                Object.assign(input,{name:key,type:"number",min:key==="weight_oz"?"0.16":"0.1",
                    max:String(max),step:"any",required:true,value:parcel[key]??""});
                inputs[key]=input;
                input.oninput=invalidate;
                wrapper.append(input);
                fields.append(wrapper);
            }
            profile.value=parcel.box_id||"";
            actionButton(row,"Remove Parcel",()=>{
                if(root.children.length===1)throw Error("Keep at least one parcel.");
                row.remove();invalidate();
            },feedback);
            root.append(row);
        };
        for(const p of parcels)appendParcel(p);
        pageOwnerRows("shipping_boxes","id,name,length_in,width_in,height_in","id").then(rows=>{
            profiles=rows;
            for(const [i,select] of [...root.querySelectorAll("select")].entries()){
                for(const p of profiles)select.append(new Option(p.name,p.id));
                if(!select.value)select.value=parcels[i]?.box_id||"";
            }
        }).catch(()=>{feedback.textContent="Saved profiles unavailable. Enter measurements directly.";});
        actionButton(form,"Add Parcel",()=>{
            if(root.children.length>=8)throw Error("Up to eight parcels are supported.");
            appendParcel();invalidate();
        },feedback);
        actionButton(form,"Get Rates for All Parcels",async()=>{
            const fields=[...root.querySelectorAll("input")];
            if(!fields.every(input=>input.reportValidity()))return;
            invalidate();
            const generation=revision;
            const packages=[...root.children].map(row=>Object.fromEntries([...row.querySelectorAll("input")]
                .map(input=>[input.name,Number(input.value)])));
            const offer=await ownerAction("store-order-operations",{action:"rates",id:order.id,packages});
            if(generation!==revision)return;
            feedback.textContent="Customer paid "+money(order.shipping_cents)+" for shipping.";
            for(const rate of offer.rates){
                actionButton(results,"Buy "+packages.length+" label(s) · "+rate.service+" · "+money(rate.cents),async()=>{
                    if(generation!==revision||!confirm("Buy postage for all "+packages.length+" confirmed parcels for "+money(rate.cents)+"?"))return;
                    await ownerAction("store-order-operations",{action:"buy",id:order.id,offer:offer.id,rate_id:rate.id});
                    await loadOrders();
                    el("liveOrderActionStatus").textContent="Labels created for "+packages.length+" parcel(s).";
                },feedback);
            }
        },feedback);
        form.append(feedback,results);
        card.append(form);
    }

    function orderCard(order) {
        const card = element("article");
        card.dataset.alertOrder=order.id;
        card.className = "product";
        const status = statusOf(order);
        card.append(element("h3",status + " • " + order.id));
        const pricing = orderPricingBreakdown(order);
        const details = [
            stamp.format(new Date(order.created_at)) + " Central",
            "Payment: " + order.status + (order.paid_at ? " • " + stamp.format(new Date(order.paid_at)) : ""),
            order.customer_email,
            addressLines(order).join("\n"),
            "Original product subtotal " + money(pricing.original),
            "Bulk purchase savings " + money(pricing.savings),
            "Adjusted product subtotal " + money(pricing.adjusted),
            "Shipping charges " + money(pricing.shipping),
            "Sales tax " + money(pricing.tax),
            order.paid_at ? "Final total paid " + money(pricing.total) : "",
            order.shipping_service ? "Customer selected " + order.shipping_service : "",
            order.label_service ? "Purchased postage: " + order.label_service : "",
            order.shipment_tracking_status ? "Carrier status: " + order.shipment_tracking_status : "",
            order.parcel_labels?.length ? "Tracking " + order.parcel_labels.map(p=>p.tracking_number).join(", ") :
                order.tracking_number ? "Tracking " + order.tracking_number : "",
            order.label_refund_status ? "Label refund: " + order.label_refund_status : "",
            order.delivered_at ? "Delivered " + stamp.format(new Date(order.delivered_at)) : "",
            order.paid_at ? "Order email: " + order.confirmation_status + " • Shipping email: " + order.shipment_email_status : ""
        ];
        for (const line of details.filter(Boolean)) {
            const p = element("p",line);
            p.className = "order-address";
            card.append(p);
        }
        const carrier = order.label_carrier || String(order.shipping_service || "").split(" ")[0];
        if (/^[A-Z\d]{8,40}$/i.test(order.tracking_number || "") && ["UPS","USPS"].includes(carrier)) {
            const link = element("a","Track Package (" + carrier + ")");
            link.href = (carrier === "UPS" ? "https://www.ups.com/track?tracknum=" :
                "https://tools.usps.com/go/TrackConfirmAction?tLabels=") + encodeURIComponent(order.tracking_number);
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            card.append(link);
        }
        const list = element("ul");
        for (const item of order.items) list.append(element("li",item.quantity + " × " + item.name + " (" + item.sku + ")"));
        card.append(list);
        if (order.paid_at && pricing.total !== null) actionButton(card,"Print Paid Invoice",() => printPaidInvoice(order));
        if (order.paid_at && addressLines(order).length) actionButton(card,"Packing Slip",() => printPackingSlip(order));
        if (order.status === "paid" && order.inventory_state === "deducted" && order.fulfillment_state === "awaiting_shipment") {
            const target = order.packing_stage === "ready" ? "packaging" : order.packing_stage === "packaging" ? "ready" : "packaging";
            actionButton(card,target === "ready" ? "Mark Ready to Ship" : "Mark Awaiting Packaging",async () => {
                let q = db.from("live_orders").update({packing_stage:target}).eq("id",order.id);
                q = order.packing_stage ? q.eq("packing_stage",order.packing_stage) : q.is("packing_stage",null);
                const { data,error } = await q.select("id");
                if (error) throw error;
                if (!data.length) throw Error("Order changed. Refresh orders.");
                await loadOrders();
            });
            if (order.packing_stage === "ready" && order.label_state === "not_created") packageControls(card,order);
        }
        if (order.label_state === "creating" || order.label_state === "review") {
            card.append(element("p","Label purchase requires review. Check Shippo before attempting postage again."));
            if (order.label_transaction_id || order.parcel_labels?.length) actionButton(card,"Recover Label",async () => {
                await ownerAction("store-order-operations",{action:"recover", id:order.id});
                await loadOrders();
            });
        }
        if (order.label_state === "created" && order.label_transaction_id && !order.label_refund_status) {
            card.append(labelSelection(order.id,"live"));
            actionButton(card,"Open 4 × 6 Label",() => openLabels([order.id],"live"));
            actionButton(card,"Print Wirelessly",() => printWireless([order.id],"live"));
            if (order.fulfillment_state === "awaiting_shipment" && order.status === "paid") {
                actionButton(card,"Mark Shipped & Email Tracking",async () => {
                    if (!confirm("Confirm you handed this package to the carrier.")) return;
                    await ownerAction("live-shipment-tracking",{action:"shipped",id:order.id});
                    await loadOrders();
                });
            }
            if (order.fulfillment_state === "awaiting_shipment" && ["paid","refunded"].includes(order.status) && (order.parcel_labels?.length||0)<2) {
                actionButton(card,"Request Unused Label Refund",async () => {
                    if (!confirm("Request a refund for this unused label? Stop using it once the request is submitted.")) return;
                    await ownerAction("store-order-operations",{action:"refund_label",id:order.id});
                    await loadOrders();
                });
            }
            if (order.fulfillment_state === "shipped" && order.shipment_email_status === "not_sent") {
                actionButton(card,"Send Tracking Email",async () => {
                    await ownerAction("live-shipment-tracking",{action:"email",id:order.id});
                    await loadOrders();
                });
            }
        }
        return card;
    }

    function drawOrders() {
        const root = el("liveOrdersList");
        const needle = el("liveSearch").value.trim().toLowerCase();
        const filter = el("liveFilter").value;
        const rows = ownerOrders.filter(o =>
            (filter === "all" || statusOf(o) === filter) &&
            (!needle || [o.id,o.customer_email,o.tracking_number,...addressLines(o),
                ...o.items.flatMap(item => [item.name,item.sku])]
                .some(value => String(value || "").toLowerCase().includes(needle))));
        el("liveOrdersSummary").textContent = rows.length + " matching orders";
        root.replaceChildren(...rows.slice(0,shownCount).map(orderCard));
        if (!rows.length) root.append(element("p","No matching storefront orders."));
        if (rows.length > shownCount) actionButton(root,"Show More Orders",() => {
            shownCount += 50;
            drawOrders();
        });
    }

    async function loadOrders() {
        const button = el("liveOrdersRefresh");
        button.disabled = true;
        try {
            const { data, error } = await db.from("live_checkout_gate").select("enabled").eq("id",true).single();
            if (error) throw error;
            el("liveGateStatus").textContent = data.enabled ? "Database checkout gate enabled." : "Public checkout is closed.";
            ownerOrders = await pageOwnerRows("live_orders",orderFields,"id");
            ownerOrders.sort((a,b) => b.created_at.localeCompare(a.created_at));
            drawOrders();
        } catch (error) {
            ownerOrders = [];
            el("liveOrdersList").textContent = error.message;
        } finally { button.disabled = false; }
    }

    function periodBounds(value, period) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("Choose a report date.");
        const start = new Date(value + "T12:00:00Z");
        if (period === "week") start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
        if (period === "month") start.setUTCDate(1);
        if (period === "year") start.setUTCMonth(0,1);
        const end = new Date(start);
        if (period === "month") end.setUTCMonth(end.getUTCMonth() + 1);
        else if (period === "year") end.setUTCFullYear(end.getUTCFullYear() + 1);
        else end.setUTCDate(end.getUTCDate() + (period === "week" ? 7 : 1));
        return [start.toISOString().slice(0,10),end.toISOString().slice(0,10)];
    }

    async function loadReport() {
        const root = el("liveSalesReport");
        const exportButton = el("exportStoreReport");
        const refresh = el("liveReportRefresh");
        if (refresh.disabled) return;
        refresh.disabled = true;
        exportButton.disabled = true;
        root.textContent = "Loading report…";
        try {
            const [start,end] = periodBounds(el("reportDate").value,el("reportPeriod").value);
            const [orders, stock, costs, shared, sharedCosts] = await Promise.all([
                pageOwnerRows("live_orders","id,created_at,paid_at,status,packing_stage,fulfillment_state,delivered_at,subtotal_cents,shipping_cents,tax_cents,refunded_cents,product_cost_cents,processing_fee_cents,fulfillment_postage_cents","id"),
                pageOwnerRows("products","id,sku,category,name,stock_quantity","id"),
                pageOwnerRows("product_costs","product_id,unit_cost_cents","product_id"),
                pageOwnerRows("shared_inventory","sku,stock_quantity","sku"),
                pageOwnerRows("inventory_cost_settings","sku,unit_cost_cents","sku")
            ]);
            const inPeriod = value => value && centralDate.format(new Date(value)) >= start && centralDate.format(new Date(value)) < end;
            const rows = orders.filter(o => inPeriod(o.paid_at || o.created_at));
            reportRows = rows;
            const paid = rows.filter(o => o.paid_at);
            const sum = key => paid.reduce((total,row) => total + Number(row[key] ?? 0),0);
            const unknownCost = paid.filter(o => o.product_cost_cents == null).length;
            const unknownFee = paid.filter(o => o.processing_fee_cents == null).length;
            const unknownPostage = paid.filter(o => o.fulfillment_postage_cents == null).length;
            const profit = unknownCost || unknownFee || unknownPostage ? null :
                sum("subtotal_cents") + sum("shipping_cents") - sum("refunded_cents") -
                sum("product_cost_cents") - sum("processing_fee_cents") - sum("fulfillment_postage_cents");
            const byId = new Map(costs.map(c => [c.product_id,c.unit_cost_cents]));
            const sharedBySku = new Map(sharedCosts.map(c => [c.sku,c.unit_cost_cents]));
            const unknownStock = stock.filter(p => !isJoint(p) && p.stock_quantity > 0 && byId.get(p.id) == null).length +
                shared.filter(p => p.stock_quantity > 0 && sharedBySku.get(p.sku) == null).length;
            const value = stock.reduce((total,p) => total + (isJoint(p) ? 0 : p.stock_quantity * (byId.get(p.id) ?? 0)),0) +
                shared.reduce((total,p) => total + p.stock_quantity * (sharedBySku.get(p.sku) ?? 0),0);
            const sharedCost = sharedBySku.get("joint-protectors");
            if (document.activeElement !== el("sharedUnitCost")) {
                el("sharedUnitCost").value = sharedCost == null ? "" : (sharedCost * 10).toFixed(2);
            }
            const data = [
                ["Total orders",rows.length],["Paid orders",paid.length],
                ["Orders waiting to ship (all dates)",orders.filter(o => o.status === "paid" && !o.delivered_at && o.fulfillment_state !== "shipped").length],
                ["Product sales",money(sum("subtotal_cents"))],["Shipping collected",money(sum("shipping_cents"))],
                ["Gross tax collected",money(sum("tax_cents"))],
                ["Total payments collected",money(sum("subtotal_cents") + sum("shipping_cents") + sum("tax_cents"))],
                ["Refunds",money(sum("refunded_cents"))],
                ["Known product costs",money(sum("product_cost_cents"))],["Known shipping expenses",money(sum("fulfillment_postage_cents"))],
                ["Known Stripe fees",money(sum("processing_fee_cents"))],
                ["Inventory value at known cost (current)",money(Math.round(value))],["Estimated profit",money(profit)]
            ];
            const stats = element("div");
            stats.className = "stats";
            for (const [label,result] of data) {
                const card = element("div",label);
                card.className = "stat";
                card.append(element("strong",String(result)));
                stats.append(card);
            }
            root.replaceChildren(stats,element("p",
                unknownStock + " inventory costs missing • " + unknownCost + " orders without cost • " +
                unknownFee + " without verified fees • " + unknownPostage + " without postage cost."
            ));
            if (sum("refunded_cents")) root.append(element("p","Profit subtracts the full refund. Reconcile refunded sales tax in your books."));
            exportButton.disabled = false;
        } catch (error) { root.textContent = error.message; }
        finally { refresh.disabled = false; }
    }

    function exportCsv() {
        const columns = ["id","created_at","paid_at","status","subtotal_cents","shipping_cents","tax_cents",
            "refunded_cents","product_cost_cents","fulfillment_postage_cents","processing_fee_cents","delivered_at"];
        const cell = value => '"' + String(value ?? "").replaceAll('"','""') + '"';
        const text = [columns.join(","),...reportRows.map(order => columns.map(key => cell(order[key])).join(","))].join("\r\n");
        const url = URL.createObjectURL(new Blob([text],{type:"text/csv;charset=utf-8"}));
        const link = element("a");
        link.href = url;
        link.download = "copes-sales-" + el("reportDate").value + ".csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url),60000);
    }

    el("mixedParcelTest").onsubmit = async event => {
        event.preventDefault();
        const form=event.currentTarget, button=form.querySelector("button"), result=el("mixedParcelResult");
        button.disabled=true;
        result.textContent="Calculating test parcels…";
        try{
            const cart=JSON.parse(localStorage.getItem("copes-cart-v2")||"{}");
            const items=Object.entries(cart).map(([sku,quantity])=>({sku,quantity}));
            const address={...Object.fromEntries(new FormData(form)),country:"US"};
            const data=await ownerAction("live-shipping-rates",{items,address,test:true});
            if(data.test!==true)throw Error("Shippo test mode could not be verified.");
            result.replaceChildren(element("h3",data.parcels.length+" test parcel(s)"));
            for(const p of data.parcels)result.append(element("p",p.length+" × "+p.width+" × "+p.height+" in • "+p.weight_oz+" oz"));
            for(const r of data.rates)result.append(element("p",r.carrier+" "+r.service+" • "+money(r.cents)+" total for every parcel"));
        }catch(error){result.textContent=error.message;}
        finally{button.disabled=false;}
    };
    el("liveOrdersRefresh").onclick = loadOrders;
    el("liveSearchButton").onclick = drawOrders;
    el("liveFilter").onchange = drawOrders;
    el("liveSearch").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); drawOrders(); } };
    for (const [button,mode,status] of [["batchLiveLabels","live","liveOrderActionStatus"],["batchTestLabels","test","batchTestLabelStatus"]]) {
        el(button).onclick = async () => {
            try {
                const checked = [...document.querySelectorAll('input[data-print-label="' + mode + '"]:checked')];
                await openLabels(checked.map(input => input.value),mode);
            } catch (error) { el(status).textContent = error.message; }
        };
    }
    for (const [button,mode,status] of [["wirelessLiveLabels","live","liveOrderActionStatus"],["wirelessTestLabels","test","batchTestLabelStatus"]]) {
        actionButtonBinding(el(button), mode, el(status));
    }

    function actionButtonBinding(button, mode, status) {
        button.onclick = async () => {
            button.disabled = true;
            status.textContent = "";
            try {
                const checked = [...document.querySelectorAll('input[data-print-label="' + mode + '"]:checked')];
                await printWireless(checked.map(input => input.value),mode);
            } catch (error) {
                status.textContent = error.message;
            } finally {
                button.disabled = false;
            }
        };
    }

    el("syncOrderLifecycle").onclick = async () => {
        const button = el("syncOrderLifecycle");
        const status = el("liveOrderActionStatus");
        button.disabled = true;
        status.textContent = "Checking provider records…";
        try {
            const result = await ownerAction("store-order-operations",{action:"sync"});
            status.textContent = "Synced " + result.updated + " updates." +
                (result.warnings ? " " + result.warnings + " provider or email checks need attention." : "");
            await loadOrders();
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
    };
    el("reportDate").value = centralDate.format(new Date());
    el("liveReportRefresh").onclick = loadReport;
    el("reportPeriod").onchange = loadReport;
    el("reportDate").onchange = loadReport;
    el("exportStoreReport").onclick = exportCsv;
    el("sharedCostForm").onsubmit = async event => {
        event.preventDefault();
        const input = el("sharedUnitCost");
        const status = el("sharedCostStatus");
        const cents = input.value === "" ? null : Math.round(Number(input.value) * 100) / 1000;
        const { error } = await db.from("inventory_cost_settings").upsert({sku:"joint-protectors",unit_cost_cents:cents});
        status.textContent = error ? error.message : "Shared inventory cost saved.";
        if (!error) await loadReport();
    };
})();
