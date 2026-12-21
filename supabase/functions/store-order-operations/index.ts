import { dispatchLiveMail } from "../_shared/live-transactional-mail.js";
import { hasOwnerAal2Claim } from "../_shared/owner-assurance.ts";
import {combineParcelRates,carrierParcel,MAX_PARCELS,orderDelivery} from "./parcel-plan.js";
import { PDFDocument } from "npm:pdf-lib@1.17.1";

const origin = "https://shopcopessupply.com";
const owner = "a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4";
const cors = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization,apikey,content-type",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Cache-Control": "no-store"
};
const base = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const databaseHeaders = { apikey: service, Authorization: "Bearer " + service, "Content-Type": "application/json" };
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const shippoId = /^[\da-f]{32}$/i;
const trackingId = /^[A-Z\d]{8,40}$/i;
const date = () => new Date().toISOString();
const validAmount = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;

class RequestError extends Error {
    constructor(message: string, public status = 409) { super(message); }
}

function json(data: unknown, status = 200) {
    return Response.json(data, { status, headers: cors });
}

async function rows(path: string) {
    const response = await fetch(base + "/rest/v1/" + path, { headers: databaseHeaders, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new RequestError("Order records are temporarily unavailable.", 503);
    return await response.json();
}

async function patch(path: string, change: Record<string, unknown>) {
    const response = await fetch(base + "/rest/v1/" + path, {
        method: "PATCH", headers: { ...databaseHeaders, Prefer: "return=representation" },
        body: JSON.stringify(change), signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new RequestError("Could not update the order record.", 503);
    return await response.json();
}

async function ship(path: string, key: string, body?: unknown) {
    const response = await fetch("https://api.goshippo.com/" + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "ShippoToken " + key, "Content-Type": "application/json", "SHIPPO-API-VERSION":"2018-02-08" },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(14000)
    });
    if (!response.ok) throw new RequestError("Shippo could not confirm this request.", 502);
    return await response.json();
}

function shippoKey(mode = "live") {
    const key = Deno.env.get(mode === "test" ? "SHIPPO_TEST_API_KEY" : "SHIPPO_LIVE_API_KEY")?.trim();
    if (!key?.startsWith("shippo_" + mode + "_")) throw new RequestError("Shippo " + mode + " access is not configured.", 503);
    return key;
}

function readParcel(raw: Record<string, unknown> | undefined) {
    const parcel: Record<string, number> = {};
    for (const field of ["length","width","height","weight_oz"]) {
        const value = raw?.[field];
        const weight = field === "weight_oz";
        if (typeof value !== "number" || !Number.isFinite(value) || value < (weight ? 0.16 : 0.1) ||
            value > (weight ? 2400 : 108)) throw new RequestError("Enter measured parcel dimensions and weight.", 400);
        parcel[field] = value;
    }
    return parcel;
}

function labelEligible(order: any) {
    return order.status === "paid" && order.inventory_state === "deducted" &&
        order.fulfillment_state === "awaiting_shipment" && !order.delivered_at &&
        /^cs_live_/.test(order.stripe_session_id || "") && /^pi_/.test(order.stripe_payment_intent_id || "");
}

function validLabel(label: any, test: boolean) {
    return label.test === test && label.status === "SUCCESS" && shippoId.test(label.object_id || "") &&
        trackingId.test(label.tracking_number || "") && typeof label.label_url === "string" &&
        label.label_url.startsWith("https://");
}

async function createRateOffer(order: any, rawParcels: unknown, key: string) {
    if (!labelEligible(order) || order.packing_stage !== "ready" || order.label_state !== "not_created") {
        throw new RequestError("A verified paid order must be ready to ship and have no existing label.");
    }
    if (!Array.isArray(rawParcels) || !rawParcels.length || rawParcels.length > MAX_PARCELS) {
        throw new RequestError("Enter measurements for one to eight parcels.",400);
    }
    const parcels = rawParcels.map(parcel => {
        const p = readParcel(parcel);
        return {length:Math.ceil(p.length*10)/10,width:Math.ceil(p.width*10)/10,
            height:Math.ceil(p.height*10)/10,weight_oz:Math.ceil(p.weight_oz)};
    });
    const details = order.shipping_details;
    const customer = details?.address;
    if (customer?.country !== "US" || !customer.line1 || !customer.city || !customer.state ||
        !/^\d{5}(?:-\d{4})?$/.test(customer.postal_code || "") || !details.name) {
        throw new RequestError("Review the US shipping address before creating a label.");
    }
    const saved = Deno.env.get("LIVE_SHIPPING_SENDER_JSON");
    if (!saved) throw new RequestError("Shipping origin is not configured.",503);
    const sender = JSON.parse(saved);
    if (sender.country !== "US" || !sender.street1 || !sender.city || !sender.state || !sender.zip) {
        throw new RequestError("A complete US shipping origin is required.",503);
    }
    const lists = await Promise.all(parcels.map(async parcel => {
        const shipment = await ship("shipments/",key,{
            address_from:sender,
            address_to:{name:details.name,street1:customer.line1,street2:customer.line2 || "",
                city:customer.city,state:customer.state,zip:customer.postal_code,country:"US",email:order.customer_email || undefined},
            parcels:[carrierParcel(parcel)],async:false
        });
        if(shipment.test !== false || !Array.isArray(shipment.rates)) throw new RequestError("Live rate response not verified.",502);
        return shipment.rates;
    }));
    const rates = combineParcelRates(lists,false,order.shipping_cents)
        .map(rate=>({...rate,id:rate.rate_id,service:rate.carrier+" "+rate.service}));
    if (!rates.length) throw new RequestError("No UPS or USPS service covers all parcels within the shipping amount collected. Check packing or arrange revised shipping before buying postage.");
    const offer = { id:crypto.randomUUID(), created_at:date(), parcel:{parcels}, rates };
    const updated = await patch("live_orders?id=eq." + order.id +
        "&status=eq.paid&fulfillment_state=eq.awaiting_shipment&packing_stage=eq.ready&label_state=eq.not_created",
        { label_offer:offer });
    if (updated.length !== 1) throw new RequestError("Order changed. Refresh and try again.");
    return { id:offer.id,rates:rates.map(({id,service,cents})=>({id,service,cents})) };
}

async function saveLabel(order: any, label: any, rate: any, parcels?: any[]) {
    const changed = await patch("live_orders?id=eq." + order.id + "&label_state=in.(creating,review)", {
        label_state:"created", label_transaction_id:label.object_id, label_url:label.label_url,
        tracking_number:label.tracking_number, fulfillment_postage_cents:rate.cents,
        label_carrier:rate.carrier, label_service:rate.service, confirmed_package:order.label_offer.parcel,
        ...(parcels ? {parcel_labels:parcels} : {})
    });
    if (changed.length !== 1) throw new RequestError("Label is in Shippo. Reconcile its transaction before trying again.");
    try { await dispatchLiveMail(base,databaseHeaders,order.id); } catch { console.warn("Transactional notification requires reconciliation"); }
    return { tracking_number:label.tracking_number };
}

async function buyLabel(order: any, request: any, key: string) {
    const offer = order.label_offer;
    const rate = offer?.rates?.find((r: any) => r.id === request.rate_id);
    if (!labelEligible(order) || order.packing_stage !== "ready" || !uuid.test(request.offer || "") ||
        request.offer !== offer?.id || !rate || Date.now() - Date.parse(offer.created_at) > 15 * 60000) {
        throw new RequestError("Confirm the package and refresh its carrier rates.");
    }
    if (order.label_state === "created") return { tracking_number:order.tracking_number };
    if (!Array.isArray(rate.parcel_rates) || rate.parcel_rates.length !== offer.parcel.parcels.length ||
        rate.parcel_rates.reduce((sum: number,p: any)=>sum+p.cents,0)!==rate.cents || rate.cents>order.shipping_cents) {
        throw new RequestError("Refresh the rate for every parcel before purchasing.");
    }
    const claimed = await patch("live_orders?id=eq." + order.id + "&status=eq.paid&inventory_state=eq.deducted" +
        "&packing_stage=eq.ready&fulfillment_state=eq.awaiting_shipment&label_state=eq.not_created&label_offer->>id=eq." + offer.id,
        { label_state:"creating", label_offer:{...offer,selected_rate:rate} });
    if (claimed.length !== 1) throw new RequestError("Label already attempted or the rates have changed. Refresh the order.");
    const labels = [];
    const path = "live_orders?id=eq." + order.id + "&label_state=eq.creating";
    try {
        for (const [index,part] of rate.parcel_rates.entries()) {
            const label = await ship("transactions/",key,{
                rate:part.id,label_file_type:"PDF_4x6",async:false,metadata:"copes-live-"+order.id+"-"+(index+1)
            });
            if (!validLabel(label,false)) throw new RequestError("Shippo did not confirm parcel "+(index+1),502);
            labels.push({label_transaction_id:label.object_id,tracking_number:label.tracking_number,
                label_url:label.label_url,label_carrier:rate.carrier,cents:part.cents});
            const saved = await patch(path,{parcel_labels:labels});
            if (saved.length!==1) throw new RequestError("Could not record parcel "+(index+1),502);
        }
    } catch {
        await patch(path,{label_state:"review"});
        throw new RequestError("Label purchase needs reconciliation. Inspect Shippo before retrying. Successfully recorded parcels: "+labels.length,502);
    }
    const first=labels[0];
    return await saveLabel(claimed[0],{object_id:first.label_transaction_id,label_url:first.label_url,
        tracking_number:first.tracking_number},rate,labels);
}

async function recoverLabel(order: any,key: string) {
    const rate = order.label_offer?.selected_rate;
    if (rate?.parcel_rates) {
        const labels=order.parcel_labels;
        if (!["review","creating"].includes(order.label_state) || labels?.length!==rate.parcel_rates.length) {
            throw new RequestError("Review every parcel in Shippo before resolving this purchase.");
        }
        const first=labels[0];
        return await saveLabel(order,{object_id:first.label_transaction_id,label_url:first.label_url,
            tracking_number:first.tracking_number},rate,labels);
    }
    if (!["creating","review"].includes(order.label_state) || !shippoId.test(order.label_transaction_id || "") || !rate) {
        throw new RequestError("No saved label transaction is available to recover.");
    }
    const label = await ship("transactions/" + order.label_transaction_id + "/", key);
    if (!validLabel(label,false) || label.object_id !== order.label_transaction_id ||
        label.metadata !== "copes-live-" + order.id) throw new RequestError("Shippo has not confirmed this label.");
    return await saveLabel(order,label,rate);
}

function carrierOf(order: any) {
    const carrier = order.label_carrier || String(order.shipping_service || "").split(" ")[0];
    if (!["UPS","USPS"].includes(carrier)) throw new RequestError("Unknown carrier.");
    return carrier.toLowerCase();
}

async function tracking(order: any,key: string) {
    if (!trackingId.test(order.tracking_number || "")) throw new RequestError("Tracking number unavailable.");
    const result = await ship("tracks/" + carrierOf(order) + "/" + order.tracking_number,key);
    if (result.tracking_number !== order.tracking_number || String(result.carrier || "").toLowerCase() !== carrierOf(order) || result.test === true) {
        throw new RequestError("Shippo did not confirm this tracking record.",502);
    }
    return result.tracking_status;
}

async function refundLabel(order: any,key: string) {
    if (order.parcel_labels?.length>1) throw new RequestError("Request unused-label refunds individually in Shippo for this order.");
    if ((!labelEligible(order) && !(order.status === "refunded" && order.fulfillment_state === "awaiting_shipment")) ||
        order.label_state !== "created" || order.label_refund_status ||
        !shippoId.test(order.label_transaction_id || "")) {
        throw new RequestError("Only verified unused live labels can be submitted for a refund.");
    }
    const scan = await tracking(order,key);
    if (!["PRE_TRANSIT","UNKNOWN"].includes(scan?.status)) {
        throw new RequestError("Shippo has not confirmed this label is unused.");
    }
    const path = "live_orders?id=eq." + order.id + "&status=in.(paid,refunded)&fulfillment_state=eq.awaiting_shipment" +
        "&label_state=eq.created&label_refund_status=is.null&label_transaction_id=eq." + order.label_transaction_id;
    if ((await patch(path,{label_refund_status:"submitting"})).length !== 1) {
        throw new RequestError("Refund already attempted or order changed.");
    }
    try {
        const result = await ship("refunds/",key,{transaction:order.label_transaction_id,async:false});
        if (!shippoId.test(result.object_id || "") || result.transaction !== order.label_transaction_id || result.test === true) throw Error();
        await patch("live_orders?id=eq." + order.id + "&label_refund_status=eq.submitting",
            {label_refund_id:result.object_id,label_refund_status:String(result.status || "pending")});
        return { refund_status:result.status };
    } catch {
        await patch("live_orders?id=eq." + order.id + "&label_refund_status=eq.submitting",{label_refund_status:"review"});
        throw new RequestError("Refund result is uncertain. Check Shippo before submitting again.",502);
    }
}

async function batchLabels(ids: unknown, mode: string) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 || !ids.every(id => typeof id === "string" && uuid.test(id)) ||
        new Set(ids).size !== ids.length || !["test","live"].includes(mode)) {
        throw new RequestError("Choose up to 20 valid labels.",400);
    }
    const test = mode === "test";
    const table = test ? "sandbox_orders" : "live_orders";
    const orders = await rows(table + "?id=in.(" + ids.join(",") + ")&label_state=eq.created" +
        (test ? "" : "&label_refund_status=is.null") + "&select=id,label_transaction_id,tracking_number" + (test ? "" : ",parcel_labels"));
    if (orders.length !== ids.length) throw new RequestError("One or more labels are unavailable.");
    const key = shippoKey(mode);
    const pdf = await PDFDocument.create();
    const labels = ids.flatMap(id=>{
        const order=orders.find((o:any)=>o.id===id);
        return order.parcel_labels?.length ? order.parcel_labels : [order];
    });
    if(labels.length>20)throw new RequestError("Choose orders totaling no more than 20 labels.");
    for (const order of labels) {
        if (!shippoId.test(order.label_transaction_id || "")) throw new RequestError("Invalid label transaction.");
        const label = await ship("transactions/" + order.label_transaction_id + "/",key);
        if (!validLabel(label,test) || label.object_id !== order.label_transaction_id || label.tracking_number !== order.tracking_number) {
            throw new RequestError("Shippo did not verify a selected label.");
        }
        const url = new URL(label.label_url);
        if (url.protocol !== "https:" || url.username || url.password ||
            !/(^|\.)(amazonaws\.com|goshippo\.com|shippo\.com)$/.test(url.hostname)) {
            throw new RequestError("Shippo returned an unrecognized label host.");
        }
        const response = await fetch(url,{redirect:"error",signal:AbortSignal.timeout(10000)});
        if (!response.ok || Number(response.headers.get("content-length") || 0) > 2000000) {
            throw new RequestError("A selected label PDF is unavailable.",502);
        }
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > 2000000) throw new RequestError("A selected label PDF is too large.",502);
        const file = await PDFDocument.load(bytes);
        if (file.getPageCount() !== 1) throw new RequestError("A selected label is not a single-page label.");
        const dimensions = file.getPage(0).getSize();
        const sides = [dimensions.width,dimensions.height].sort((a,b) => a - b);
        if (Math.abs(sides[0] - 288) > 3 || Math.abs(sides[1] - 432) > 3) {
            throw new RequestError("A selected label is not formatted for 4 × 6 printing.");
        }
        const [page] = await pdf.copyPages(file,[0]);
        pdf.addPage(page);
    }
    const output = await pdf.save();
    return new Response(output,{headers:{...cors,"Content-Type":"application/pdf","Content-Disposition":'inline; filename="copes-labels.pdf"'}});
}

async function syncPayment(order: any,key: string) {
    if (!/^pi_[\w]+$/.test(order.stripe_payment_intent_id || "")) throw new RequestError("Payment ID unavailable.");
    const response = await fetch("https://api.stripe.com/v1/payment_intents/" + order.stripe_payment_intent_id +
        "?expand%5B%5D=latest_charge.balance_transaction",{
            headers:{Authorization:"Bearer " + key}, signal:AbortSignal.timeout(12000)
        });
    if (!response.ok) throw new RequestError("Stripe verification unavailable.",502);
    const intent = await response.json();
    const charge = intent.latest_charge;
    const gross = order.subtotal_cents + order.shipping_cents + order.tax_cents;
    if (intent.id !== order.stripe_payment_intent_id || intent.livemode !== true || intent.status !== "succeeded" ||
        intent.currency !== "usd" || charge?.paid !== true || charge.amount !== gross ||
        charge.payment_intent !== intent.id || !validAmount(charge.amount_refunded) ||
        charge.amount_refunded > gross) {
        throw new RequestError("Stripe payment could not be reconciled.");
    }
    const transaction = charge.balance_transaction;
    const values: Record<string, unknown> = { payment_checked_at:date(), refunded_cents:charge.amount_refunded };
    if (transaction?.currency === "usd" && validAmount(transaction.fee)) values.processing_fee_cents = transaction.fee;
    if (charge.refunded === true && charge.amount_refunded === gross) values.status = "refunded";
    const changed = await patch("live_orders?id=eq." + order.id + "&status=in.(paid,refunded)&refunded_cents=lte." + charge.amount_refunded,values);
    return changed.length;
}

async function sendDueEmail(job: any, token: string) {
    const path = "live_notification_queue?order_id=eq." + job.order_id + "&kind=eq." + job.kind;
    const [order] = await rows("live_orders?id=eq." + job.order_id +
        "&select=id,customer_email,status,review_token,delivered_at,refunded_cents");
    const requiresPaid = ["customer_delivery","customer_review"].includes(job.kind);
    const suitable = order && (!requiresPaid || order.status === "paid") &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.customer_email || "") &&
        (job.kind !== "customer_review" || uuid.test(order.review_token || ""));
    if (!suitable) {
        await patch(path + "&state=eq.pending",{ state:"review" });
        return 0;
    }
    const claimed = await patch(path + "&state=eq.pending",{state:"sending",attempted_at:date()});
    if (claimed.length !== 1) return 0;
    const [subject,body] = {
        customer_delivery:["Your Cope’s Supply order was delivered","The carrier confirmed delivery of your order."],
        customer_review:["How did your Cope’s Supply products work for you?","Share your experience with the products you ordered:\n" +
            origin + "/reviews.html#purchase=" + order.review_token],
        customer_cancel:["Your Cope’s Supply order was canceled","Your order was canceled."],
        customer_refund:["Your Cope’s Supply order was refunded","Stripe confirmed a refund of $" +
            (order.refunded_cents / 100).toFixed(2) + " to your original payment method."]
    }[String(job.kind)] || [];
    try {
        const response = await fetch("https://api.resend.com/emails", {
            method:"POST",headers:{Authorization:"Bearer " + token,"Content-Type":"application/json",
                "Idempotency-Key":"copes-" + job.kind + "-" + order.id},
            body:JSON.stringify({from:"Cope's Supply <quotes@notify.shopcopessupply.com>",to:[order.customer_email],
                subject,text:body + "\n\nOrder " + order.id}),
            signal:AbortSignal.timeout(12000)
        });
        if (!response.ok) throw Error();
        await patch(path + "&state=eq.sending",{state:"sent",sent_at:date()});
        return 1;
    } catch {
        await patch(path + "&state=eq.sending",{state:"review"});
        throw new RequestError("Customer email requires review.",502);
    }
}

async function callRpc(name: string, args: Record<string, unknown>) {
    const response = await fetch(base + "/rest/v1/rpc/" + name,{
        method:"POST",headers:databaseHeaders,body:JSON.stringify(args),signal:AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new RequestError("Order reconciliation is unavailable.");
    return await response.json();
}

async function releaseExpiredOrder(order: any, stripe: string) {
    if (!order.stripe_session_id) return Number(await callRpc("expire_orphan_store_checkout",{p_id:order.id}));
    if (!/^cs_live_[\w]+$/.test(order.stripe_session_id) || !/^(sk|rk)_live_/.test(stripe)) return 0;
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions/" + order.stripe_session_id,{
        headers:{Authorization:"Bearer " + stripe},signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new RequestError("Stripe expiration verification unavailable.");
    const session = await response.json();
    if (session.id !== order.stripe_session_id || session.livemode !== true ||
        session.metadata?.live_order_id !== order.id || session.status !== "expired" || session.payment_status === "paid") return 0;
    const email = session.customer_details?.email || session.customer_email;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "")) {
        await patch("live_orders?id=eq." + order.id + "&status=eq.pending",{customer_email:email});
    }
    return Number(await callRpc("expire_live_order",{p_id:order.id,p_session:order.stripe_session_id}));
}

async function synchronize() {
    let updated = 0;
    let warnings = 0;
    const stripe = Deno.env.get("STRIPE_LIVE_SECRET_KEY")?.trim() || "";
    const shippo = Deno.env.get("SHIPPO_LIVE_API_KEY")?.trim() || "";
    const resend = Deno.env.get("RESEND_API_KEY");
    const since = new Date(Date.now() - 180 * 86400000).toISOString();
    const today = new Date(Date.now() - 3600000).toISOString();
    const paymentRefresh = new Date(Date.now() - 22 * 3600000).toISOString();
    const payment = await rows("live_orders?status=in.(paid,refunded)&stripe_payment_intent_id=not.is.null&paid_at=gte." + since +
        "&or=(payment_checked_at.is.null,payment_checked_at.lt." + paymentRefresh + ")&order=payment_checked_at.asc.nullsfirst,id&limit=8");
    const shipments = await rows("live_orders?status=eq.paid&fulfillment_state=eq.shipped&delivered_at=is.null&tracking_number=not.is.null" +
        "&or=(tracking_checked_at.is.null,tracking_checked_at.lt." + today + ")&order=tracking_checked_at.asc.nullsfirst,id&limit=8");
    const refunds = await rows("live_orders?label_refund_id=not.is.null&label_refund_status=not.in.(SUCCESS,ERROR,REJECTED)" +
        "&or=(label_refund_checked_at.is.null,label_refund_checked_at.lt." + today + ")&order=label_refund_checked_at.asc.nullsfirst,id&limit=8");
    const limit = new Date(Date.now() - 10 * 60000).toISOString();
    const expirations = await rows("live_orders?status=eq.pending&reservation_expires_at=lt." + limit +
        "&or=(payment_checked_at.is.null,payment_checked_at.lt." + today + ")&order=payment_checked_at.asc.nullsfirst,id&limit=8");
    const run = async (operation: () => Promise<number>) => {
        try { updated += await operation(); } catch { warnings++; }
    };
    const paymentTasks = /^(sk|rk)_live_/.test(stripe) ? payment.map((o: any) => run(async () => {
        // Advance the polling cursor even when a provider record is temporarily unavailable.
        await patch("live_orders?id=eq." + o.id,{payment_checked_at:date()});
        return syncPayment(o,stripe);
    })) : [];
    if (payment.length && !paymentTasks.length) warnings++;
    const trackingTasks = shippo.startsWith("shippo_live_") ? shipments.map((o: any) => run(async () => {
        await patch("live_orders?id=eq." + o.id,{tracking_checked_at:date()});
        const parcels=o.parcel_labels?.length?o.parcel_labels:[o];
        const results=await Promise.all(parcels.map((parcel:any)=>tracking(parcel,shippo)));
        if (results.some(scan=>!scan?.status)) return 0;
        const complete=results.every(scan=>scan.status==="DELIVERED");
        const values: Record<string, unknown> = { shipment_tracking_status:complete?"DELIVERED":
            parcels.length===1?results[0].status:results.some(scan=>scan.status==="DELIVERED")?results.filter(scan=>scan.status==="DELIVERED").length+"/"+parcels.length+" DELIVERED":results.some(scan=>scan.status==="TRANSIT")?"TRANSIT":"UNKNOWN" };
        if (complete) values.delivered_at=orderDelivery(results,o.created_at);
        return (await patch("live_orders?id=eq." + o.id + "&status=eq.paid&delivered_at=is.null&fulfillment_state=eq.shipped",
            values)).length;
    })) : [];
    if (shipments.length && !trackingTasks.length) warnings++;
    const refundTasks = shippo.startsWith("shippo_live_") ? refunds.map((o: any) => run(async () => {
        await patch("live_orders?id=eq." + o.id,{label_refund_checked_at:date()});
        if (!shippoId.test(o.label_refund_id)) return 0;
        const r = await ship("refunds/" + o.label_refund_id + "/",shippo);
        if (r.object_id !== o.label_refund_id || r.transaction !== o.label_transaction_id || !r.status) throw Error();
        return (await patch("live_orders?id=eq." + o.id + "&label_refund_id=eq." + r.object_id,
            {label_refund_status:r.status})).length;
    })) : [];
    if (refunds.length && !refundTasks.length) warnings++;
    const expirationTasks = expirations.map((o: any) => run(async () => {
        await patch("live_orders?id=eq." + o.id + "&status=eq.pending",{payment_checked_at:date()});
        return releaseExpiredOrder(o,stripe);
    }));
    await Promise.all([...paymentTasks,...trackingTasks,...refundTasks,...expirationTasks]);
    const jobs = await rows("live_notification_queue?state=eq.pending&kind=in.(customer_review,customer_cancel,customer_refund)" +
        "&available_at=lte." + date() + "&order=available_at.asc&limit=10");
    if (resend) await Promise.all(jobs.map((job: any) => run(() => sendDueEmail(job,resend))));
    else if (jobs.length) warnings++;
    // Retry only untouched pending rows; never re-claim sending/review rows.
    const transactional = await rows("live_notification_queue?state=eq.pending&kind=in.(customer_confirmation,customer_receipt,customer_label,customer_shipment,customer_transit,customer_delivery)&available_at=lte."+date()+"&select=order_id&order=available_at.asc&limit=12");
    if (resend) await Promise.all([...new Set(transactional.map((j:any)=>j.order_id))].slice(0,4).map(id=>run(async()=>{
        const report=await dispatchLiveMail(base,databaseHeaders,id);
        warnings+=report.review;
        return report.sent;
    })));
    else if(transactional.length) warnings++;
    return { updated,warnings };
}

Deno.serve(async request => {
    if (request.method === "OPTIONS") return new Response(null,{headers:cors});
    if (request.method !== "POST") return json({error:"Method not allowed."},405);
    try {
        const auth = request.headers.get("authorization") || "";
        let scheduled = false;
        if (/^Bearer [0-9a-f]{64}$/.test(auth)) {
            const response = await fetch(base + "/rest/v1/rpc/check_store_worker_token",{
                method:"POST", headers:databaseHeaders, signal:AbortSignal.timeout(10000),
                body:JSON.stringify({p_token:auth.slice(7)})
            });
            scheduled = response.ok && await response.json() === true;
        }
        if (!scheduled) {
            if (!/^Bearer \S+$/.test(auth)) return json({error:"Owner login required."},403);
            const check = await fetch(base + "/auth/v1/user",{
                headers:{apikey:Deno.env.get("SUPABASE_ANON_KEY")!,Authorization:auth},signal:AbortSignal.timeout(10000)
            });
            if (!check.ok || (await check.json()).id !== owner || !hasOwnerAal2Claim(auth.replace(/^Bearer\s+/i, ""))) return json({error:"Owner login required."},403);
        }
        const input = await request.json();
        if (input?.action === "sync") return json(await synchronize());
        if (scheduled) return json({error:"Forbidden."},403);
        if (input?.action === "batch") return await batchLabels(input.ids,input.mode);
        if (typeof input?.id !== "string" || !uuid.test(input.id)) return json({error:"Invalid order reference."},400);
        if (!["rates","buy","recover","refund_label"].includes(input.action)) return json({error:"Invalid action."},400);
        const [order] = await rows("live_orders?id=eq." + input.id);
        if (!order) return json({error:"Order not found."},404);
        const key = shippoKey();
        if (input.action === "recover") return json(await recoverLabel(order,key));
        if (input.action === "refund_label") return json(await refundLabel(order,key));
        if (Deno.env.get("LIVE_CHECKOUT_RELEASE") !== "approved") {
            return json({error:"Live fulfillment is awaiting approval."},503);
        }
        if (input.action === "rates") return json(await createRateOffer(order,input.packages || [input.package],key));
        return json(await buyLabel(order,input,key));
    } catch (error) {
        if (error instanceof RequestError) return json({error:error.message},error.status);
        return json({error:"Order operation could not be completed."},500);
    }
});
