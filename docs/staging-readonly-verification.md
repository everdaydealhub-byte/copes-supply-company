# Read-only staging checkout verification

The `Read-only staging checkout verification` workflow is manually triggered and
only queries the staging project's database metadata and Supabase Edge Function
inventory. It does not deploy functions, call checkout or provider endpoints,
write to the database, or change checkout or registration gates. It does not
read customer or order rows. Its report contains schema/function metadata and
database gate and active-policy status. It does not inspect the Supabase Auth
signup configuration, which must be verified separately before any launch.

**Not ready for activation:** the current verifier always exits unsuccessfully,
even if its other checks pass. RLS policy adequacy, effective role privileges,
and Edge Function authentication lack a reviewed baseline and are explicitly
reported as unverified. Review and implement these checks before adding
credentials or running the workflow.

## Before enabling the workflow

The workflow refers to a GitHub Environment; the YAML does not configure that
environment's protection rules. Before merging the workflow to `main`, an
owner must verify **Settings > Environments > `staging-readonly`**:

1. Add the repository owner as a required reviewer. Do not enable bypass for
   administrators.
2. Restrict deployments to the `main` branch.
3. Only after resolving the blockers below, add these environment secrets:
   - `STAGING_DB_USER`
   - `STAGING_DB_PASSWORD`
   - `SUPABASE_ACCESS_TOKEN`
   - `STAGING_DB_CA_CERT`: the trusted staging database CA certificate in PEM
     format, obtained through the project's authenticated Supabase dashboard.
4. Confirm there are no repository- or organization-level secrets with those
   names. Keep credentials environment-scoped and review the workflow before
   approving a run.

Use a dedicated staging database login, not `postgres`, `service_role`, or a
production account. It must not be a superuser, table owner, RLS bypass role,
or a member of a privileged role. Audit access inherited from `PUBLIC`,
including security-definer functions; defaulting to read-only transactions is
not an authorization boundary. Grant only the catalog visibility and `SELECT`
access needed for `public.live_checkout_gate(enabled)`,
`public.storefront_customer_account_gate(enabled)`, and
`store_internal.staging_policy_versions(version, active)`.
The verifier rejects elevated role attributes, role membership, and ownership
of checked tables. It does not establish that direct grants, `PUBLIC` grants,
or callable security-definer functions are safe; those still need review.

The verifier sets `row_security` to `off`, so PostgreSQL rejects a query when
RLS would apply instead of silently filtering its results. Ordinary restricted
roles may therefore be unable to inspect these RLS-protected tables, even with
an allow policy. Do not solve this by granting bypass or broad privileges. A
narrowly scoped, reviewed way to verify complete visibility may require a
separately approved staging database change; until then the verifier fails
closed. Missing gates, missing/multiple gate rows, and enabled gates also fail.
The existing staging account gate may intentionally be enabled for invited
users; this check reports that as unsafe rather than changing it.
Enabled RLS and a policy count do not establish that policy expressions are
safe; no reviewed policy baseline has yet been established.

The workflow connects only to the fixed project `bclnypsfhfmsgyoapjxt`.
PostgreSQL uses `verify-full` with the supplied trusted CA, validating the
certificate chain and hostname. The Supabase token should be a
scoped personal access token restricted to that project and the
`edge_functions_read` permission required by the Management API endpoint.
The inventory requires each function to be ACTIVE and the signed Stripe
webhook to have JWT verification disabled. The other functions' gateway
settings and the deployed code's authentication are not yet verified.

The GitHub-hosted runner must be able to reach
`db.bclnypsfhfmsgyoapjxt.supabase.co:5432` and `api.supabase.com`. Supabase
direct database hosts can be IPv6-only unless the project has IPv4 support;
standard GitHub-hosted runners may not have IPv6 access. The verifier reports
connectivity as a possible cause without printing database errors. There is no
pooler fallback: adding one requires a reviewed change that pins the correct
staging endpoint and verifies its hostname. Do not broadly open database
access. If needed, separately approve an isolated ephemeral runner with
restricted networking.

The verifier source is pinned to the immutable commit in the workflow. Review
that exact commit and its dependencies before allowing a run; updating the pin
requires another review. The checkout verification implementation should also
be reviewed for its separate `staging/preview` pull request.
The workflow file itself must be on the repository's default branch for
`workflow_dispatch` to be available. This pull request targets `main` only
because it adds an inert, manually triggered workflow; merging it does not
run the workflow or deploy application code.

## Running it

After the environment protections, credentials, exact verifier commit, and
RLS and network prerequisites are reviewed, an owner can approve merging the
workflow to `main`. Then open **Actions > Read-only staging checkout verification > Run
workflow**, select `main`, and explicitly check the read-only confirmation.
GitHub will require approval from the configured environment reviewer before
the job starts and receives the environment secrets.

The workflow installs `postgresql-client` only when `psql` is unavailable.
The verifier uses read-only SQL transactions and a GET-only Management API
request. It prints no credential values and does not dump table contents. A
successful database gate check is not proof that public Supabase Auth signup
is disabled; that remains a separate approval and verification requirement. Do
not add credentials at repository or organization scope, echo secret
environment variables, or change this workflow to run on push, pull request,
schedule, or deployment events.

## References

- [Manually running a workflow](https://docs.github.com/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
- [GitHub Actions environments](https://docs.github.com/actions/deployment/targeting-different-environments/using-environments-for-deployment)
- [Supabase Management API: scoped access tokens](https://supabase.com/docs/reference/api/introduction)
- [Supabase Management API: list Edge Functions](https://supabase.com/docs/reference/api/v1-list-all-functions)
