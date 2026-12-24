# Read-only staging checkout verification

The `Read-only staging checkout verification` workflow is manually triggered and
only queries the staging project's database metadata and Supabase Edge Function
inventory. It does not deploy functions, call checkout or provider endpoints,
write to the database, or change checkout or registration gates. It does not
read customer or order rows. Its report contains schema/function metadata and
checkout-gate and active-policy status.

## Before enabling the workflow

The workflow refers to a GitHub Environment; the YAML does not configure that
environment's protection rules. Before merging the workflow to `main`, an
owner must create **Settings > Environments > `staging-readonly`** and:

1. Add the repository owner as a required reviewer. Do not enable bypass for
   administrators.
2. Restrict deployments to the `main` branch.
3. Add the following secrets to this environment only:
   - `STAGING_DB_USER`
   - `STAGING_DB_PASSWORD`
   - `SUPABASE_ACCESS_TOKEN`
4. Confirm there are no repository- or organization-level secrets with those
   names. Environment-only secrets ensure the reviewer gate is the only path
   that provides these credentials to the job.

Use a dedicated staging database login, not `postgres`, `service_role`, or a
production account. It should have no write privileges, should default to
read-only transactions, and should have only the catalog visibility and
`SELECT` access needed to inspect `public.live_checkout_gate` and
`store_internal.staging_policy_versions`. The workflow connects only to the
fixed project `bclnypsfhfmsgyoapjxt` over TLS. The Supabase token should be a
scoped personal access token restricted to that project and the
`edge_functions_read` permission required by the Management API endpoint.

The GitHub-hosted runner must be able to reach
`db.bclnypsfhfmsgyoapjxt.supabase.co:5432` and `api.supabase.com`. Do not open
database access broadly to accommodate runner networking. If the project's
network restrictions block GitHub-hosted runners, use an isolated ephemeral
runner with tightly restricted egress instead.

The verifier source is checked out from `staging/preview`. The checkout
verification implementation must first be reviewed and merged to that branch.
The workflow file itself must be on the repository's default branch for
`workflow_dispatch` to be available. This pull request targets `main` only
because it adds an inert, manually triggered workflow; merging it does not
run the workflow or deploy application code.

## Running it

After the environment protections and secrets are verified, and the verifier
is present on `staging/preview`, an owner can merge the reviewed workflow to
`main`. Then open **Actions > Read-only staging checkout verification > Run
workflow**, select `main`, and explicitly check the read-only confirmation.
GitHub will require approval from the configured environment reviewer before
the job starts and receives the environment secrets.

The workflow installs `postgresql-client` only when `psql` is unavailable.
The verifier uses read-only SQL transactions and a GET-only Management API
request. It prints no credential values and does not dump table contents. Do
not add credentials at repository or organization scope, echo secret
environment variables, or change this workflow to run on push, pull request,
schedule, or deployment events.

## References

- [Manually running a workflow](https://docs.github.com/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
- [GitHub Actions environments](https://docs.github.com/actions/deployment/targeting-different-environments/using-environments-for-deployment)
- [Supabase Management API: scoped access tokens](https://supabase.com/docs/reference/api/introduction)
- [Supabase Management API: list Edge Functions](https://supabase.com/docs/reference/api/v1-list-all-functions)
