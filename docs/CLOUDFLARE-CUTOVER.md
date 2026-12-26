# Cloudflare cutover procedure — DRAFT, 2026-12-21 CST

**Do not move DNS or enable checkout or signups without Adam's explicit approval.** This is a release candidate, not the live website. The current production Cloudflare Pages branch is `codex/independent-storefront`; the GitHub Pages custom domain remains the live storefront. Preview branch `work/production-readiness-2026-12-21` targets production public data only with checkout and registration disabled. `staging/preview` targets the staging database.

## Static-only build
Cloudflare Pages currently auto-deploys GitHub commits. Configure:
- Framework: None; root: repository root; output: `dist`.
- Build command: `if [ "$CF_PAGES_BRANCH" = "staging/preview" ]; then node scripts/build-pages.mjs staging; elif [ "$CF_PAGES_BRANCH" = "work/production-readiness-2026-12-21" ]; then node scripts/build-pages.mjs production-preview; else echo "Branch not approved for Pages build"; exit 1; fi`
- The staging integration build requires `COPE_STAGING_SUPABASE_PROJECT_REF` and `COPE_STAGING_VERIFIED_KEY_PROJECT_REF` to equal `bclnypsfhfmsgyoapjxt`, `COPE_STAGING_SUPABASE_ANON_KEY` to contain its public anon/publishable key, and `COPE_STAGING_TRUSTED_PUBLIC_KEY_SHA256` to contain the lowercase SHA-256 fingerprint of that same key.
- Before any deployment, an authorized operator must independently verify the public key and its fingerprint against a trusted configuration for that exact staging project, then separately verify the build settings. Do not derive both values from an unverified build environment or use a service-role or secret key. A matching fingerprint and project-ref setting only enforce the operator's verification; they do not prove their own provenance. Until this check is completed, deployment is blocked.
- The build rejects detectable Supabase secret keys and service-role JWTs in all allowlisted source files before copying them, and checks the staging artifact again. Pattern checks cannot establish the absence of encoded or unknown credential formats; an independent secret scan remains required before release.
- The staging-oriented source intentionally fails production and production-preview builds, which must use separately reviewed production-oriented source.
- Existing production deployment remains published until a successful approved production build. Unexpected branches intentionally fail closed.
- Before final cutover, review/merge the PR, select the approved production branch and amend build command for that exact branch: `COPE_PRODUCTION_STATIC_APPROVED=yes node scripts/build-pages.mjs production`. This is a release artifact permission, **not** permission to enable sales.
- Local fixture tests passed for all modes, project separation, blocked unapproved production, blocked open checkout preview, global preview noindex, and excluding SQL, docs, server/fixture code and secret files. Preview can read public catalog data only. Owner login remains MFA protected. Live checkout and Auth signup stay off until separately approved.

## Before migration
1. Record registrar nameservers and all current DNS records/TTLs (A, AAAA, CNAME, TXT, MX, CAA, DNSSEC/DS), GitHub Pages settings, existing site URL, and Cloudflare deployment ID. Save secure offline export; never commit secret values. Confirm email sender domain and all Resend DNS records remain valid.
2. Verify build logs and immutable preview, desktop/mobile account/cart/admin, no server artifacts, HTTPS, no live checkout/registration. Confirm no server credentials in static assets and all sensitive endpoints enforce authorization.
3. Obtain approval for DNS and cutover. Add domain as a Cloudflare zone if not already present, compare imported records and preserve mail/auth records. For apex use Cloudflare nameservers as required by Pages; coordinate DNSSEC with registrar. Use Pages Custom domains for apex and www as appropriate before pointing traffic. Keep GitHub Pages active.
4. Wait for Cloudflare domain verification and active TLS certificate; confirm apex/www HTTPS, redirect canonicalization, no mixed content; verify Supabase Auth redirect allowlist/Stripe webhook and CORS origins for the unchanged canonical domain. Do not turn on public registration. Check Resend DNS and email delivery; verify no checkout. If SSL or DNS fails, roll back.
5. Only after verified migration and explicit launch approval enter checked inventory, prices, product pictures, physical packaging measurements, confirm tax registration/classification, publish immutable policy version, and then separately authorize checkout and registration through the server-side gates. Never enable via frontend alone.

## Rollback
- If application fails, use Cloudflare Pages deployments to roll back to the last confirmed known-good production deployment, keeping checkout and registration disabled.
- If DNS/TLS fails, restore original A/AAAA/CNAME, nameservers and DNSSEC arrangement from the captured registrar export, preserving all email records, and verify the existing GitHub Pages site and HTTPS. DNS cache propagation may take time.
- Do not drop/restore production tables or change inventory during hosting rollback. Recheck Auth and webhook security. Notify owner of remaining issues.

References: https://developers.cloudflare.com/pages/configuration/build-configuration/ ; https://developers.cloudflare.com/pages/how-to/build-commands-branches/ ; https://developers.cloudflare.com/pages/configuration/custom-domains/

## Configuration record
2026-12-21 CST: Cloudflare dashboard saved the branch-aware build command and output directory `dist`; production branch remains `codex/independent-storefront`, automatic deployment enabled. New preview build verification required; live DNS and GitHub Pages untouched. The old Cloudflare deployment is preserved; builds on unapproved branches intentionally fail closed.
