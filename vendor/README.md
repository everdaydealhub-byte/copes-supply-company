# Wireless label printing dependencies

- PDF.js 6.5.438, from the official `pdfjs-dist` npm package. Apache License 2.0. The accompanying LICENSE applies.
- tsplib 0.4.0, from the official `@slastra/tsplib` npm package. MIT. The accompanying LICENSE applies.
- The Core printer connection settings follow Printrow ([source](https://github.com/slastra/printrow/blob/ef55dfbc71aaa224b9dfa6bf1433de0075f167c2/src/printers/core.ts)), by Shaun Lastra, MIT. See `PRINTROW-LICENSE`.

The dashboard bundles its PDF renderer and printer transport on the same origin. Only the authenticated existing-label download goes through the store backend. PDF rendering and Bluetooth transfer take place in the browser.
