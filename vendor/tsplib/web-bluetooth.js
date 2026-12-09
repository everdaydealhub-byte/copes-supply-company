import { CreditGate, parseFlow } from './flow.js';
import { PRINTERS, knownPrinter } from './printers.js';
import { CONFIG_QUERY, STATUS_QUERY, parseConfig } from './status.js';
export { PRINTERS, knownPrinter };
/**
 * The module advertises `0x18f0` (write `2af1`), the service most cheap BLE
 * printers carry TSPL on. On the Y43BT that one accepts writes and does
 * nothing with them. The printer is on `ff00`.
 */
const SERVICE = 0xff00;
const WRITE_UUID = 0xff02;
const FLOW_UUID = 0xff03;
/** Where a printer that answers queries answers them. */
const REPLY_UUID = 0xff01;
/** The 23-byte default ATT MTU, less the 3-byte write header. Always safe. */
const SAFE_CHUNK = 20;
/** Whether this browser exposes Web Bluetooth at all (Chromium only). */
export function hasBluetooth() {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}
/** Web Bluetooth is unavailable on insecure origins, localhost excepted. */
export function isSecureContext() {
    return typeof window !== 'undefined' && window.isSecureContext;
}
/** Both conditions the browser must meet. */
export function isSupported() {
    return hasBluetooth() && isSecureContext();
}
/**
 * Connect to a printer over Web Bluetooth.
 *
 * Discovery matches on device NAME, never on service UUID: a service-UUID
 * filter makes Chrome push a `SetDiscoveryFilter` UUID list to BlueZ, which
 * segfaults `bluetoothd` 5.87 on desktop Linux. `getDevices()` is tried first
 * so an already-permitted printer reconnects with no chooser at all.
 *
 * Must be called from a user gesture, per the Web Bluetooth spec.
 */
export async function connect(options = {}) {
    const { namePrefix, maxChunk = 240, creditTimeoutMs = 10000, replyTimeoutMs = 2000, onDisconnect } = options;
    const prefixes = namePrefix === undefined ? PRINTERS.map((p) => p.namePrefix) : [namePrefix];
    const device = await pickDevice(prefixes);
    const printer = knownPrinter(device.name ?? '') ?? null;
    const credits = options.credits ?? printer?.credits ?? true;
    if (!device.gatt)
        throw new Error('device has no GATT server');
    device.addEventListener('gattserverdisconnected', () => onDisconnect?.());
    const service = await (await device.gatt.connect()).getPrimaryService(SERVICE);
    const writeChar = await service.getCharacteristic(WRITE_UUID);
    const flowChar = await service.getCharacteristic(FLOW_UUID);
    const gate = new CreditGate();
    let chunk = printer?.chunkBytes ? Math.min(maxChunk, printer.chunkBytes) : SAFE_CHUNK;
    let shrunk = false;
    // The listener goes on before notifications start: the opening credit
    // grant arrives the moment the subscription does, and missing it would
    // leave the link waiting for credits the printer thinks it already gave.
    flowChar.addEventListener('characteristicvaluechanged', (e) => {
        const value = e.target.value;
        if (!value)
            return;
        const msg = parseFlow(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        if (msg.kind === 'credit')
            gate.grant(msg.count);
        else if (msg.kind === 'mtu' && !shrunk)
            chunk = Math.max(SAFE_CHUNK, Math.min(maxChunk, msg.bytes));
    });
    await flowChar.startNotifications();
    // Replies are matched to whoever is waiting for one. With nobody waiting
    // they are dropped: the printer says nothing unasked.
    let onReply = null;
    let replyChar = null;
    if (printer?.status) {
        replyChar = await service.getCharacteristic(REPLY_UUID);
        replyChar.addEventListener('characteristicvaluechanged', (e) => {
            const value = e.target.value;
            if (value)
                onReply?.(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        });
        await replyChar.startNotifications();
    }
    // One job at a time: two interleaved sends would splice two labels' bytes
    // together, which TSPL cannot recover from.
    let queue = Promise.resolve();
    async function sendNow(bytes) {
        let at = 0;
        while (at < bytes.length) {
            if (credits)
                await gate.take(creditTimeoutMs);
            const size = chunk;
            try {
                await writeChar.writeValueWithoutResponse(bytes.slice(at, at + size));
            }
            catch (err) {
                // Nothing went out, so the credit is still ours. An oversized write
                // is the one failure worth retrying, smaller; anything else is real.
                if (credits)
                    gate.grant(1);
                if (size <= SAFE_CHUNK)
                    throw err;
                chunk = SAFE_CHUNK;
                shrunk = true;
                continue;
            }
            at += size;
        }
    }
    /**
     * Send a query and wait for the first reply `accept` recognizes. It runs
     * on the same queue as `send`, so it goes out between jobs, never inside
     * one, and two queries cannot take each other's answers.
     */
    function ask(query, accept) {
        if (!replyChar)
            return Promise.resolve(null);
        const run = queue.then(async () => {
            let timer;
            try {
                const reply = new Promise((resolve) => {
                    onReply = (bytes) => {
                        const hit = accept(bytes);
                        if (hit !== null)
                            resolve(hit);
                    };
                    timer = setTimeout(() => resolve(null), replyTimeoutMs);
                });
                await sendNow(query);
                return await reply;
            }
            finally {
                clearTimeout(timer);
                onReply = null;
            }
        });
        queue = run.then(() => { }, () => { });
        // a query that could not be sent is an unanswered one, not a failed job
        return run.catch(() => null);
    }
    return {
        deviceName: device.name ?? prefixes[0],
        printer,
        credits,
        get chunkSize() {
            return chunk;
        },
        send(bytes) {
            const run = queue.then(() => sendNow(bytes));
            queue = run.catch(() => { });
            return run;
        },
        // the status reply is the one byte; anything longer is some other answer
        readStatus: () => ask(STATUS_QUERY, (bytes) => (bytes.length === 1 ? bytes[0] : null)),
        readConfig: () => ask(CONFIG_QUERY, parseConfig),
        disconnect() {
            device.gatt?.disconnect();
        }
    };
}
async function pickDevice(prefixes) {
    const matching = (name = '') => prefixes.some((prefix) => name.startsWith(prefix));
    if (navigator.bluetooth.getDevices) {
        try {
            // With more than one printer permitted, this takes the first, whether
            // it is switched on or not. A caller that sees the connect fail can
            // forget() it, and the next connect opens the chooser.
            const known = await navigator.bluetooth.getDevices();
            const matches = known.filter((d) => matching(d.name));
            // a dual-mode printer can leave both of its names permitted; the LE one
            // is the one with the GATT services
            const hit = matches.find((d) => d.name?.endsWith('_LE')) ?? matches[0];
            if (hit)
                return hit;
        }
        catch {
            // permissions backend unavailable: fall through to a chooser
        }
    }
    return navigator.bluetooth.requestDevice({
        filters: prefixes.map((namePrefix) => ({ namePrefix })),
        optionalServices: [SERVICE]
    });
}
//# sourceMappingURL=web-bluetooth.js.map