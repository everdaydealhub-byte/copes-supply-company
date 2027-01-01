# Google Merchant Center product feed

Production URL (direct XML): https://qpaygnrzcwtrcbumfhvi.supabase.co/functions/v1/google-products/feed.xml
Store URL redirects to that feed: https://shopcopessupply.com/google-products.xml

Add as a scheduled HTTPS file source in Merchant Center (US, English, USD, daily). Do not activate ads. The feed is deliberately empty until both the production database checkout gate and the live storefront release flag are open. No checkout or inventory changes are made by the feed. Keep the scheduled source disabled/unsubmitted until launch; Merchant Center may flag an empty file as having no products.

The new public GET/HEAD Supabase function reads only fixed product fields, shipping package measurements, the existing inventory availability RPC and checkout gate; it exposes no internal stock counts, customer data, orders, keys, or service credentials. It filters hidden/draft/stockless items, quote-only products, missing/invalid images, unmeasured packages and invalid price/details. It reuses the single-unit shipping rounding from the current shipping planner; Google calculates carrier rates using the shipping policy, not Shippo's live cart quotes. Existing inline storefront images are served as public image bytes with content-addressed URLs. Product links resolve to a single SKU card with the same existing cart handling.

Before first publishing, complete missing product photos and package measurements in the existing owner dashboard; verify brand and any manufacturer GTIN/MPN values in Merchant Center (the catalog has no identifier fields). Match Google carrier shipping rates against actual checkout rates. Verify landing pages, completed checkout state, availability and first Google diagnostics after launch. No invented identifiers or shipping rates. No paid campaigns or separate catalog are configured here.

Deployment: deploy only `google-products` with JWT verification disabled because Google's scheduled fetch is unauthenticated. The function is explicitly read-only; never add arbitrary table/query parameters. Cloudflare production builds create a single feed redirect, while all other routing remains static. The feed does not publish until both launch gates are open.
