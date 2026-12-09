/**
 * Every printer verified so far. They share one GATT layout (TSPL on `ff00`,
 * flow on `ff03`) and differ in name, in whether credits come back, and in
 * whether anything answers a query.
 * See FINDINGS.md for each.
 */
export const PRINTERS = [
    // advertises `Y43BT-XXXX` (classic) and `Y43BT-XXXX_LE`; only `_LE` has GATT
    { name: 'Labeer Y43BT', namePrefix: 'Y43BT', credits: true, status: false },
    // grants ten credits on subscribing and never returns another
    {
        name: 'Core Innovations CTP800BD',
        namePrefix: 'Shipping Printer',
        credits: false,
        status: false
    },
    // `ff03` stays silent: no credits and no write size, so both are set here.
    // 180 bytes fits the smallest MTU a desktop or phone negotiates with it.
    { name: 'POLONO PM220S', namePrefix: 'PM220S', credits: false, status: true, chunkBytes: 180 }
];
/** The known printer a BLE device name belongs to, if any. */
export function knownPrinter(deviceName) {
    return PRINTERS.find((p) => deviceName.startsWith(p.namePrefix));
}
//# sourceMappingURL=printers.js.map