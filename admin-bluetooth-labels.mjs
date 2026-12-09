import { connect } from "./vendor/tsplib/web-bluetooth.js";
import { buildLabel } from "./vendor/tsplib/tspl.js";
import { imageDataToRows } from "./vendor/tsplib/raster.js";

const DPI = 203;
const WIDTH = 4 * DPI;
const HEIGHT = 6 * DPI;
const MAX_PAGES = 20;
const PREFIX = "Shipping Printer";
const status = document.getElementById("bluetoothPrinterStatus");
const connectButton = document.getElementById("connectBluetoothPrinter");
const disconnectButton = document.getElementById("disconnectBluetoothPrinter");

let link = null;
let connecting = false;
let printing = false;
let connectionAttempt = 0;
let pdfLibrary;

function setStatus(message) {
    status.textContent = message;
    for (const indicator of document.querySelectorAll("[data-bluetooth-print-status]")) {
        indicator.textContent = message;
    }
    connectButton.disabled = connecting || printing || !!link || !supported;
    disconnectButton.disabled = !link || printing;
}
const supported = window.isSecureContext && !!navigator.bluetooth;
setStatus(supported
    ? "Bluetooth printer disconnected."
    : "Web Bluetooth is unavailable here. Use Microsoft Edge or Chrome on Windows, or open the PDF to print.");

function disconnect() {
    const previous = link;
    link = null;
    connectionAttempt++;
    previous?.disconnect();
    setStatus("Bluetooth printer disconnected.");
}

connectButton.addEventListener("click", async () => {
    if (!supported || connecting || link || printing) return;
    const attempt = ++connectionAttempt;
    connecting = true;
    setStatus("Select your Shipping Printer in the Bluetooth picker…");
    try {
        const available = await connect({
            namePrefix: PREFIX,
            credits: false,
            onDisconnect() {
                if (attempt !== connectionAttempt) return;
                connectionAttempt++;
                link = null;
                setStatus(printing
                    ? "Printer disconnected during the job. Check which labels printed before retrying."
                    : "Bluetooth printer disconnected. Select Connect Bluetooth Printer to reconnect.");
            }
        });
        if (attempt !== connectionAttempt) {
            available.disconnect();
            throw Error("Printer disconnected while connecting.");
        }
        link = available;
        setStatus("Connected to " + link.deviceName + ".");
    } catch (error) {
        setStatus(error.name === "NotFoundError"
            ? "No printer selected. Turn on the Core printer and try again."
            : "Could not connect to the printer. Close other printing apps and try again.");
    } finally {
        connecting = false;
        connectButton.disabled = !!link || printing || !supported;
    }
});
disconnectButton.addEventListener("click", disconnect);
document.getElementById("logoutButton")?.addEventListener("click", disconnect);

function geometry(page) {
    let rotation = page.rotate;
    let viewport = page.getViewport({scale:1, rotation});
    if (viewport.width > viewport.height) {
        rotation = (rotation + 90) % 360;
        viewport = page.getViewport({scale:1, rotation});
    }
    if (Math.abs(viewport.width - 288) > 3 || Math.abs(viewport.height - 432) > 3) {
        throw Error("This PDF is not a 4 × 6 shipping label. Open the original PDF to check its size.");
    }
    return page.getViewport({scale:Math.min(WIDTH / viewport.width, HEIGHT / viewport.height), rotation});
}

async function loadPdfLibrary() {
    if (!pdfLibrary) {
        pdfLibrary = await import("./vendor/pdfjs/pdf.min.mjs");
        pdfLibrary.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs",import.meta.url).href;
    }
    return pdfLibrary;
}

async function rasterLabel(page, viewport) {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    try {
        const ctx = canvas.getContext("2d", {alpha:false, willReadFrequently:true});
        if (!ctx) throw Error("Label rasterization is unavailable.");
        await page.render({
            canvas, canvasContext:ctx, viewport, background:"#ffffff",
            transform:[1,0,0,1,Math.round((WIDTH-viewport.width)/2),Math.round((HEIGHT-viewport.height)/2)],
            annotationMode:0
        }).promise;
        // Threshold at native resolution. Dithering would put stray dots into barcode gaps.
        const rows = imageDataToRows(ctx.getImageData(0,0,WIDTH,HEIGHT),160);
        return buildLabel(rows,{widthMm:101.6,heightMm:152.4,media:"gap",density:8});
    } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
    }
}

async function print(loadPdf) {
    if (!link) throw Error("Connect your Bluetooth printer above, then try again.");
    if (printing) throw Error("A wireless print job is already running.");
    const active = link;
    const requireConnection = () => {
        if (link !== active) throw Error("Bluetooth printer disconnected");
    };
    let task;
    let sent = 0;
    let sending = false;
    printing = true;
    setStatus("Loading the existing label PDF…");
    try {
        const [pdfjs,blob] = await Promise.all([loadPdfLibrary(),loadPdf()]);
        requireConnection();
        task = pdfjs.getDocument({
            data:new Uint8Array(await blob.arrayBuffer()), useWasm:false, useSystemFonts:true,
            enableXfa:false, isEvalSupported:false, stopAtErrors:true, verbosity:0
        });
        const pdf = await task.promise;
        if (pdf.numPages < 1 || pdf.numPages > MAX_PAGES) throw Error("Choose up to 20 label pages per print job.");
        const pages = [];
        // Validate every page before transmitting the first label.
        for (let i=1;i<=pdf.numPages;i++) {
            const page = await pdf.getPage(i);
            pages.push({page,viewport:geometry(page)});
        }
        for (const {page,viewport} of pages) {
            requireConnection();
            setStatus("Preparing label " + (sent+1) + " of " + pages.length + "…");
            const bytes = await rasterLabel(page,viewport);
            requireConnection();
            sending = true;
            await active.send(bytes);
            requireConnection();
            sent++;
            sending = false;
        }
        setStatus("Sent " + sent + " label(s) to " + active.deviceName + ". Check the printed labels.");
    } catch (error) {
        const message = sent || sending
            ? "Stopped after " + sent + " label(s) sent. Check the printer before retrying to avoid duplicates."
            : (error?.message || "Could not prepare the label.");
        setStatus(message);
        throw Error(message);
    } finally {
        try { await task?.destroy(); }
        catch { /* The reader can already be gone after a failed render. */ }
        printing = false;
        connectButton.disabled = !!link || connecting || !supported;
        disconnectButton.disabled = !link;
    }
}

window.storeBluetoothLabels = {print};
