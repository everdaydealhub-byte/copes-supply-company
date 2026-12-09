export function parseFlow(raw) {
    if (raw[0] === 0x01 && raw.length >= 2)
        return { kind: 'credit', count: raw[1] };
    if (raw[0] === 0x02 && raw.length >= 3)
        return { kind: 'mtu', bytes: raw[1] | (raw[2] << 8) };
    return { kind: 'unknown', raw };
}
/**
 * Counts credits and parks writers until one is free. Writers are served in
 * the order they asked, so a job's chunks cannot overtake each other.
 */
export class CreditGate {
    credits = 0;
    waiters = [];
    get available() {
        return this.credits;
    }
    grant(count) {
        this.credits += count;
        while (this.credits > 0 && this.waiters.length) {
            this.credits--;
            this.waiters.shift()();
        }
    }
    /**
     * Spend one credit, waiting up to `timeoutMs` for the printer to return
     * one. No status query has been found that this printer answers, so a
     * stalled credit is the only sign a job gets that something is wrong.
     *
     * There is deliberately no abort here. Stopping between two chunks of a
     * label leaves the TSPL parser owed BITMAP bytes, and it will then read the
     * next job's commands as image data. Cancel between labels instead.
     */
    take(timeoutMs) {
        if (this.credits > 0 && this.waiters.length === 0) {
            this.credits--;
            return Promise.resolve();
        }
        return new Promise((resolve, reject) => {
            const done = () => {
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(() => {
                this.waiters = this.waiters.filter((w) => w !== done);
                reject(new Error('printer stopped taking data (out of paper, lid open, or jammed?)'));
            }, timeoutMs);
            this.waiters.push(done);
        });
    }
}
//# sourceMappingURL=flow.js.map