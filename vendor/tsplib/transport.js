/**
 * Run a print job. Each entry builds one label's TSPL job lazily, so a
 * thousand-row batch does not rasterize a thousand labels up front, and label
 * i+1 is built while label i is on the wire.
 *
 * Returns the number of labels sent, which is less than `builds.length` if the
 * signal aborted. "Sent" is as far as anyone can know: the printer reports
 * nothing back once a label has gone in.
 */
export async function printJob(link, builds, { onProgress, signal } = {}) {
    let done = 0;
    let next = builds[0]?.();
    try {
        for (let i = 0; i < builds.length; i++) {
            if (signal?.aborted)
                break;
            const job = await next;
            next = builds[i + 1]?.();
            await link.send(job);
            done = i + 1;
            onProgress?.(done, builds.length);
        }
    }
    finally {
        // a build already started for a label we are not printing must not
        // surface as an unhandled rejection after the caller has moved on
        next?.catch(() => { });
    }
    return done;
}
//# sourceMappingURL=transport.js.map