# Staging checkout recovery: review-only handoff

**Status: NO-GO for deployment.** This document authorizes no remote operations.
Keep public checkout and registration disabled. Do not apply the SQL to production.

## Staging release candidate updates

### Completed work on the existing release branch

- `0ec9e1e87ee284df2a3082584dd19062843684a3` integrates owner-set package
  pricing and staging product details.
- `13e776aa84e6c9694ef529f6fd43ec06af225a5e` hardens checkout recovery
  verification for every saved cart line and quantity.
- `8a4fffd1661fc950c3a5d8fc83dc12277338bc9d` adds review-only owner-and-MFA
  policies for staging product, inventory, product-cost and shipping-box access.
- `2de3a7263ddd470ba7487eaff73cbc82f486c0b6` adds a review-only, read-only
  staging order RPC requiring the explicitly authorized MFA owner.

These are local source and test-fixture changes only. None of the candidate SQL
was deployed. Production settings, data and code were not changed; public
checkout and registration remain disabled.

The release branch checks every saved line and quantity when reconciling a
test session, but mixed-cart checkout creation and settlement are not yet
integrated. The separate mixed-cart holds cannot safely coexist with the
existing fenced stock and mail lifecycle until they share an atomic reservation
and settlement contract.

`staging/sql/staging-owner-products.REVIEW.sql` adds owner-and-MFA-only product
write policies. Its owner mapping starts empty and must be provisioned by an
authorized operator for the verified, invited staging owner. It does not cover
other dashboard operations or bypass the staging dashboard exclusion. Compare
existing staging policies, grants and privileged functions before any separately
approved application; permissive privileged endpoints are not constrained by
these product RLS policies.

`staging/sql/staging-owner-inventory-shipping.REVIEW.sql` adds owner-and-MFA-only
policies for shared inventory, product costs and shipping boxes, after their
staging tables and the owner authorization function exist. It removes ordinary
client grants on those tables, so compare deployed grants and all storefront,
quote and service-role dependencies before considering it. Orders, storage, RPCs
and Edge Functions still require separate owner authorization and review; the
dashboard must remain excluded until the entire management surface is secured.

`staging/sql/staging-owner-orders.REVIEW.sql` adds a read-only staging order RPC
that requires the verified, invited staging owner with MFA; it does not grant
direct table access or order mutation. Confirm deployed order columns and RPC
name availability before any separately approved migration. The existing
dashboard uses an image URL field, not a confirmed staging upload bucket; do
not invent storage policies before the bucket and its callers are verified.

### Missing contracts and unfinished dashboard scope

- **Staging database:** the repository does not establish the deployed staging
  definitions, migrations, grants or dependencies for all dashboard RPCs and
  tables. In particular, owner access is only a review candidate; its mapping
  still needs explicit authorized provisioning. Product/inventory/shipping
  candidates depend on staging tables and existing storefront/service-role
  permissions. The order RPC is read-only and assumes the staging order column
  contract. No candidate migration has been applied.
- **Storage:** no staging product-image bucket or upload/delete caller contract
  is confirmed in the repository. Bucket name, object path convention, public
  read behavior, upload/update/delete requirements and existing policies must
  be identified before writing owner-only Storage policies.
- **Dashboard operations:** the production-oriented `admin.html` still calls
  production functions and includes multiple management operations. No
  complete staging-specific map or owner-gated contract exists for order
  mutation, fulfillment, quotes, alerts, catalog feeds, referrals, reviews,
  notification tools or their Edge Functions/RPCs. The current review-only
  policies do not authorize or secure those paths.
- **Next development task:** inventory every dashboard action and its staging
  table, RPC, Storage bucket or Edge Function; define a staging-only owner
  contract that requires the explicit owner mapping, confirmed Auth identity
  and AAL2 on every management entry point; then prepare review-only policies
  and function guards for that verified inventory. Keep the staging dashboard
  excluded until that coverage is complete. Do not copy production endpoints
  or grant management access through the invited-tester allowlist.

## Local changes

The original recovery branch was `work/pr8-test-coverage-2026-12-23`.

Recovery commit: `f11e437dfd03a79f684490a68a31f03b5608c55b`
(`Fix staging checkout claim recovery artifact guards`), parent
`6330ef7bbe82963f69ea89fabef1f68ab7f21926`. Its six files are:

1. `security/staging-checkout-attempts.REVIEW.sql` - claim lease, artifact guards,
   token-fenced reservation and RPC permissions.
2. `supabase/functions/staging-provider-probe/index.js` - reserves through the
   fenced RPC before saving a snapshot and requesting a Stripe test session.
3. `tests/staging-checkout-postgres-fixture.sql` - synthetic database fixture.
4. `tests/staging-checkout-postgres.test.mjs` - isolated PostgreSQL test runner.
5. `tests/staging-checkout-postgres.test.sql` - migration and claim tests.
6. `tests/staging-checkout-recovery.test.mjs` - mocked checkout recovery tests.

The parent commit also contains the controlled-checkout frontend and controller,
staging asset version change, and the original attempt migration and tests. The
six-file commit is not a standalone deployment.

Reported local results: 19 mocked recovery tests, PostgreSQL 17.12 synthetic
tests, and staging build tests passed. The PostgreSQL fixture uses synthetic
reservation and bind stubs and does not prove real inventory behavior.

## Proposed SQL migration

The current proposed SQL is
[`security/staging-checkout-attempts.REVIEW.sql`](../security/staging-checkout-attempts.REVIEW.sql)
in the current checkout. The previous reviewed baseline at commit
`f11e437dfd03a79f684490a68a31f03b5608c55b` predates snapshot token fencing;
it can be viewed locally, without executing it, using:

```sh
git show f11e437dfd03a79f684490a68a31f03b5608c55b:security/staging-checkout-attempts.REVIEW.sql
```

The transaction creates the attempt table, active-attempt uniqueness and
service-only RPCs. It fences reservation and snapshot writes using the claim token;
`retryable` or older-than-two-minute `creating` claims can be reclaimed only
when no order, hold, checkout snapshot, or session is recorded. Snapshots must
be saved before a Stripe request. Ambiguous later states stay blocked. The
migration assumes its objects do not already exist and is not an upgrade or
rollback script for a partially applied version.

## Deployed staging comparison checklist

No direct deployed-source or database comparison was performed for this
handoff. Repository baseline `a4550727ab6e424e90996c67d822391df3f7b2c7`
is evidence of source history, **not** proof of deployed versions.
An authorized operator must obtain the following read-only evidence without
sharing credentials:

- Confirm staging project and PostgreSQL version, migration history, and
  absence or exact definitions of the proposed table, index, and RPC names.
  Compare columns, types, constraints, triggers, RLS, owners, grants and
  `SECURITY DEFINER` search paths for `auth.users`,
  `public.staging_customer_access`, `store_internal.staging_policy_versions`,
  `store_internal.staging_orders`, and `store_internal.staging_test_holds`.
- Compare deployed `staging_test_reserve(uuid,uuid,integer,text,boolean,text)`
  and `staging_test_bind(uuid,text)` definitions and permissions against the
  pinned baseline. Prove reservation creates its order and hold atomically,
  checks inventory and policy, and retains expected locking and retry rules;
  confirm binding locks the pending order and reserved hold and sets matching
  test-session IDs. Check webhook/settlement lock ordering and side effects.
- Compare deployed `staging-controlled-checkout` and `staging-provider-probe`
  source/version with the pinned baseline and local files. Verify all callers
  and old workers: no caller may bypass token-fenced reservation for new
  attempt IDs, and no older worker may create a Stripe session without first
  persisting a snapshot. Check service-only access to reconciliation.
- Reconcile pending or inconsistent orders, holds and Stripe test sessions,
  including unbound sessions and lost create/bind responses. The previously
  reported six deducted holds, one released hold, and zero reserved holds are
  historical observations, not proof of current state or of no open sessions.

## Remaining risks and required approvals

- Two-minute recovery is safe only when every applicable worker uses the
  fenced reservation RPC and Stripe requests follow a durable snapshot.
  An older or bypassing worker invalidates that safety argument.
- Snapshot, order, hold or session ambiguity still requires authorized
  reconciliation. Do not blindly retry, release inventory, reset claims or
  alter paid history. The automatic session reconciliation only accepts a
  verified matching open, unpaid test session with its saved snapshot and
  reserved hold.
- Deployed schema, function source, permissions, webhook behavior and actual
  inventory interaction remain unverified. Service-only permissions must be
  checked in the deployed environment, not inferred from the synthetic test.
- A staged rollout has incompatible frontend/controller/provider contracts.
  Freeze controlled checkout throughout. Confirm backup restoration and
  rollback strategy before any approved change; do not assume reapplying this
  migration or reverting code preserves active attempt state.

## Proposed staging deployment sequence

Only after explicit approval and successful read-only comparison:

1. Verify the staging target, capture exact deployed versions, take and verify
   a staging backup, and prepare a reviewed rollback plan. Keep public checkout
   and registration disabled.
2. Pause invitation-only controlled checkout and every other caller able to
   create these test orders. Drain in-flight requests and older workers;
   verify no old worker can resume after the fence is enabled. Continue
   processing verified test webhooks as appropriate.
3. Reconcile all existing ambiguous orders, holds and Stripe test sessions;
   preserve paid orders and history. If any cannot be resolved, stop.
4. With separate authorization, apply the reviewed migration to staging only.
   Verify objects and grants. Then deploy the matched provider, controller,
   and staging frontend build, in that order, while checkout remains paused.
5. Verify deployed versions and gates. With separate owner approval, perform
   controlled synthetic/test-mode integration checks for both modes, retries,
   settlement and inventory; reopen invitation-only testing only if all pass.

## Rollback sequence

Pause controlled checkout and drain all in-flight workers first. Preserve the
attempt table, snapshots, orders, holds, sessions and webhook history; reconcile
any ambiguous payment or reservation before changing versions. Restore the
previous matching frontend, controller and provider versions only after their
compatibility with the current schema and remaining attempts is verified; do
not resume checkout merely because older code has been restored. Do not drop
attempt objects, replay migrations, restore a whole backup, or alter inventory
as an automatic rollback: each can discard or conflict with newer history.
Any database repair or restore needs its own reviewed plan and explicit
approval. Keep public checkout and registration disabled throughout.

## December 26 — verified mixed-cart database core (review only)
- `staging/sql/staging-mixed-lifecycle.REVIEW.sql` extends the existing stock/hold/order/event/outbox tables after the fenced attempt migration, rather than creating parallel shared stock. Individual pending quantities are counted under the same parent hold. Fixed legacy settlement rejects mixed orders. No migration has been deployed. `tests/staging-mixed-lifecycle.assertions.REVIEW.sql` is the assertion body used after both review SQL files were loaded inside a single explicit rollback-only transaction (remove their outer BEGIN/COMMIT when constructing the test). All assertions passed against real staging schema and rollback verified: no attempt/quote/individual hold table, fixture auth users or products/events remained; zero reserved holds. This is not real Stripe/Shippo end-to-end or concurrent multi-session load proof. Remaining: integrate controller/provider quote and locked-address Stripe session creation, persist and match snapshot (including all cart lines/tax and selected rate), signed webhook mixed route, mixed label and tracking lifecycle; compare deployed worker source, verify backup, then matched staging deployment. Do not deploy this SQL alone or use unsafe PR12 mixed migration. Product stock defaults zero for non-joint SKUs; seed only intentional synthetic stock for staging. Owner permissions candidates for available schema are tested transactionally; staging owner must enroll MFA before explicit mapping. No public checkout/registration, production merge, payment or DNS changes.

### December 26 continuation checkpoint
- Quote save now requires a confirmed invited actor and reservation matches that actor, including guest mode. Actual staging rollback-only assertions passed including a mismatched actor attempt rejected. No permanent staging migration.
- Production draft #8 commit a2df81fc62db7f28119409d546c0c17709edf8a4 includes the seven current owner prices and the corrected 1,000-pack SKU recognition; Cloudflare production-preview build succeeded. Cloudflare staging branch guard corrected; checkout remains disabled. Production Supabase SMTP was already configured, email confirmation on, signup off. Exact customer confirm/recovery URLs added to allowlist; existing owner URL retained. No payment, DNS, main merge or checkout/registration enablement. Review-only reset template now routes customer recovery to account.html with OTP and retains the link-based owner default; validate in staging and confirm owner recovery before installing. Production release still blocked; no provider mixed-cart end-to-end tests yet.
- Owner has authorized remaining development and test-mode work without per-task approval; production merge, live DNS, live payments and public checkout/registration require explicit approval. Backup/restore and older-worker drain/reconciliation remain objective safety gates, not routine approval requests. Continue the existing controller/webhook implementation and do not repeat previously successful fixed-cart provider or account tests unless affected by the new integration. Physical iPhone/iPad/laptop trusted-device tests require Adam's participation.

## December 26 — mixed checkout source integration (not deployed)

- PR #13 source now includes:
  - `0333572` / `120b3b1`: invited, staging-only mixed-cart Shippo quote; catalog-derived prices and parcel measurements; per-parcel test rate IDs stored in actor-bound, expiring quote; uses existing parcel planner. Synthetic TN/CA destinations only.
  - `7f30bc0` / `e4a0c5b` / `dfb5457`: reservation through existing fenced attempt and single-use quote; test-only locked Stripe customer/address and automatic tax; complete request form saved before session creation; provider customer and all actual line items checked before bind and redirect. New service-only `staging_mixed_payment_context` included in the review SQL, not deployed or executed.
  - `98de765` / `db001dd`: fixed recovery rejects mixed snapshots; signed webhook routes mixed payment/expiry to the shared database settlement, checks saved quote/session/amounts, and finalizes the attempt.
  - `9a0954a` / `8874b1c`: existing invited sandbox browser UI enables mixed rates and checkout only when STAGING_MIXED_CHECKOUT_ENABLED=true; preserves selected rate/quote/attempt after ambiguous response. Fixed recovery remains available for older browser attempts.
  - `b4e7da5` / `5c5881b`: enrolled mixed reservations in existing staging auto-mail queue; signed paid event requests dispatch to configured fixed test recipient (not customer email).
- Focused local Node tests: 7 quote, 6 payment/webhook, 22 fixed recovery (affected VM import/legacy guard), 1 additional mixed browser recovery passed. Tests mock providers and database, not real Stripe/Shippo or real browser. New SQL context is source review only; previous rollback-only database-core evidence still applies only to that earlier tested version.
- Read-only deployed staging evidence (project bclnypsfhfmsgyoapjxt): six migrations through staging_parcel_measurements_and_automatic_email_outbox; no mixed or attempt migration yet. Actual controller v1, provider v17 and webhook v6 source each exactly matches pinned baseline a4550727ab6e424e90996c67d822391df3f7b2c7. Reviewed live staging reserve/bind/settlement/auto-mail functions, relevant columns, service-role grants and RLS. Zero pending orders, zero reserved holds; six deducted, one released. Connected Stripe sandbox had zero open Checkout Sessions, no further page; still confirm that connected account matches the deployed key and drain all workers immediately before rollout. No staging storage bucket currently exists. Security advisor reported leaked-password protection disabled ([remediation](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)).
- **Backup gate remains:** connector does not expose backup history or restore verification. Supabase dashboard opened but requires sign-in; no verified restorable current staging backup found in this session. Do not apply either SQL file, deploy mixed workers or enable mixed flag until suitable encrypted backup and isolated restore verification are available. Do not restore over live staging to test a backup.
- **Remaining implementation:** paid multi-parcel Shippo label/tracking/owner fulfillment (existing staging auto-mail label model stores one transaction/number; do not treat aggregate UUID as a Shippo rate ID), staging owner-specific dashboard and image storage contract, owner recovery and physical trusted-device checks, and all actual mixed-cart sandbox payment/expiry/email/label tests. The new code deliberately fails closed on ambiguous create/bind or incomplete tax. No automatic replacement session, stock release, or blind label retry.
- Deployment must bundle module dependencies from staging-controlled-checkout and staging-locked-checkout with both controller and webhook. After verified backup, freeze invited workers, reconcile provider/DB, review/test the complete SQL in isolated/rollback-only staging, deploy matched sources with mixed flag still off, then run targeted sandbox tests. PR #8 remains a separate production release draft; synchronize only verified changes. Public checkout/registration, live payment, DNS, production merge and postage remain untouched.

## December 26 — backup gate satisfied and full candidate SQL verified
- Owner performed local manual PostgreSQL custom-format dumps for staging (507,787 bytes) and production separately (1,794,754 bytes), kept EFS-encrypted copies and password-protected certificate recovery material, and verified both dumps by restoring with exit-on-error/single-transaction to isolated, network-disabled compatible PostgreSQL containers. Staging restored 55 tables across auth (27), public (9), storage (10), store_internal (9); production restored 82. Both copied to an encrypted removable drive with matching checksums; drive removed and temporary restore containers/volumes removed. Evidence from owner's interactive local checks, not a cloud-accessible dump. No dump, recovery keys, passwords or connection strings committed. Logical database restoration is verified; hosted settings, external provider secrets, storage object bytes and exact hosted roles/Vault keys are outside that proof. Do not repeat the backup absent a material change.
- Fixed invalid dollar quoting in the new mixed payment context SQL (07840be); added context integrity and service-only privilege assertions (32bdf75). Complete attempt + mixed migrations and expanded assertions passed in a single rollback-only transaction against staging. Follow-up read confirmed neither candidate table persisted; zero pending orders and reserved holds, seven linked historical orders.
- Owner explicitly authorized remaining staging implementation/testing. Production changes, public activation, live payment/postage remain prohibited absent separate approval. Next: pause/drain old staging workers, reconcile actual sandbox sessions, then apply matching migration and deploy guarded workers. Keep mixed flag disabled until verification and leave public checkout/registration off.

## December 26 — guarded staging backend deployed
- Paused old checkout-creating workers: staging-provider-probe v18, staging-controlled-checkout v2, staging-locked-checkout v2. Free organization verified; waited 169 seconds after the last pause (exceeds published 150-second worker wall-clock limit). Historical linked staging Checkout Session retrieved from connected Stripe sandbox, confirms account correspondence; post-drain zero open sessions (no next page), zero pending orders and zero reserved holds.
- Added fenced cutover: direct service_role execute revoked for legacy reserve and bind while postgres-owned fenced wrappers retain execution. Expanded rollback-only assertions passed. Applied one atomic staging-only migration with lock and no-pending/no-reserved guard: `20261226205026_staging_fenced_mixed_checkout_lifecycle`. Exact applied SQL archived under staging/sql/applied, not a production or automatic replay migration. Post-apply migration history and permissions confirmed, zero pending orders, holds, attempts or quotes; only service_role has mixed-context execute, anon/authenticated do not. Security advisor: expected informational no-policy notices on private service tables; preexisting leaked-password-protection warning remains, no plan upgrade.
- Matching candidate deployed to **staging only**: staging-provider-probe v19, staging-stripe-webhook v7, staging-controlled-checkout v3. Fetched deployed sources and every bundled file exactly matches candidate. Diagnostic staging-locked-checkout remains paused v2 intentionally. New opt-in `STAGING_CHECKOUT_ROLLOUT_ENABLED=true` required by controller and provider create action; `STAGING_MIXED_CHECKOUT_ENABLED=true` separately required for mixed checkout/quote. New gate has not been enabled; no assumption about runtime secret values beyond default-deny source. Affected 24 local recovery tests passed (including default-off gate). No actual mixed payment or postage executed.
- Next: verify staging preview frontend serves matched source from PR13 at the exact allowed origin, provision synthetic non-joint stock only with explicit test fixture, confirm both staging-only rollout switches via Edge Function Secrets (never expose credentials), run affected real sandbox mixed guest/account plus abandonment, signed settlement, receipt and inventory verification. Multi-parcel label/tracking fulfillment, secure owner dashboard, account recovery and physical trusted devices still pending. PR13 and PR8 remain unmerged. No production settings, DNS, public checkout/registration, live payment or postage changed.
