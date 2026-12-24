import { spawnSync as defaultSpawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// Catalog-only staging preflight. Uses a fixed project, read-only SQL transactions,
// and a GET-only Management API request; never calls checkout or provider endpoints.
export const STAGING_PROJECT_REF = "bclnypsfhfmsgyoapjxt";
export const STAGING_DB_HOST = `db.${STAGING_PROJECT_REF}.supabase.co`;

export const REQUIRED_RELATIONS = [
  ["public", "products", false, true],
  ["public", "staging_customer_access", true, true],
  ["public", "customer_order_summaries", true, true],
  ["public", "shipping_boxes", false, true],
  ["public", "staging_checkout_attempts", false, false],
  ["public", "live_checkout_gate", false, false],
  ["public", "storefront_customer_account_gate", false, false],
  ["store_internal", "staging_orders", true, true],
  ["store_internal", "staging_policy_versions", true, true],
  ["store_internal", "staging_policy_acceptances", true, true],
  ["store_internal", "staging_notification_outbox", true, true],
  ["store_internal", "staging_test_stock", true, true],
  ["store_internal", "staging_test_holds", true, true],
  ["store_internal", "staging_test_events", true, true],
  ["store_internal", "staging_auto_mail_orders", true, true],
  ["store_internal", "staging_auto_mail_outbox", true, true],
  ["store_internal", "staging_checkout_attempts", false, false],
];

export const REQUIRED_FUNCTIONS = [
  ["store_internal", "stage_create_order", "uuid, uuid, text, jsonb, integer, integer, text, boolean, text", false],
  ["public", "staging_test_reserve", "uuid, uuid, integer, text, boolean, text", true],
  ["public", "staging_test_bind", "uuid, text", true],
  ["public", "staging_test_apply_event", "text, uuid, text, text, integer", true],
  ["public", "staging_auto_mail_enable", "uuid", true],
  ["public", "staging_auto_mail_claim", "uuid", true],
  ["public", "staging_auto_mail_finish", "uuid, text, uuid, text, text", true],
];

export const REQUIRED_EDGE_FUNCTIONS = [
  "staging-controlled-checkout",
  "staging-provider-probe",
  "staging-stripe-webhook",
  "staging-auto-mail",
];

const sqlLiteral = value => `'${value.replaceAll("'", "''")}'`;
const relationValues = REQUIRED_RELATIONS
  .map(([schema, name]) => `(${sqlLiteral(schema)}, ${sqlLiteral(name)})`)
  .join(",\n");
const functionValues = REQUIRED_FUNCTIONS
  .map(([schema, name]) => `(${sqlLiteral(schema)}, ${sqlLiteral(name)})`)
  .join(",\n");

export const CATALOG_QUERY = `
WITH expected_relations(schema_name, relation_name) AS (
  VALUES ${relationValues}
), expected_functions(schema_name, function_name) AS (
  VALUES ${functionValues}
)
SELECT jsonb_build_object(
  'read_only', current_setting('transaction_read_only') = 'on',
  'role_attributes_safe', coalesce((
    SELECT NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
      AND NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN expected_relations e ON e.schema_name = n.nspname AND e.relation_name = c.relname
        WHERE c.relowner = r.oid
      )
    FROM pg_roles r WHERE r.rolname = current_user
  ), false),
  'relations', coalesce((
    SELECT jsonb_object_agg(
      format('%s.%s', e.schema_name, e.relation_name),
      jsonb_build_object(
        'exists', c.oid IS NOT NULL,
        'rls_enabled', coalesce(c.relrowsecurity, false),
        'policy_count', coalesce(p.policy_count, 0)
      )
    )
    FROM expected_relations e
    LEFT JOIN pg_namespace n ON n.nspname = e.schema_name
    LEFT JOIN pg_class c
      ON c.relnamespace = n.oid AND c.relname = e.relation_name AND c.relkind IN ('r', 'p')
    LEFT JOIN LATERAL (
      SELECT count(*)::integer AS policy_count
      FROM pg_policies pol
      WHERE pol.schemaname = e.schema_name AND pol.tablename = e.relation_name
    ) p ON true
  ), '{}'::jsonb),
  'functions', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'schema', n.nspname,
      'name', f.proname,
      'arguments', oidvectortypes(f.proargtypes),
      'security_definer', f.prosecdef,
      'service_role_execute', has_function_privilege('service_role', f.oid, 'EXECUTE'),
      'anon_execute', has_function_privilege('anon', f.oid, 'EXECUTE'),
      'authenticated_execute', has_function_privilege('authenticated', f.oid, 'EXECUTE')
    ) ORDER BY n.nspname, f.proname, pg_get_function_identity_arguments(f.oid))
    FROM pg_proc f
    JOIN pg_namespace n ON n.oid = f.pronamespace
    JOIN expected_functions e ON e.schema_name = n.nspname AND e.function_name = f.proname
  ), '[]'::jsonb),
  'checkout_attempt_functions', coalesce((
    SELECT jsonb_agg(format('%s.%s(%s)', n.nspname, f.proname, pg_get_function_identity_arguments(f.oid))
      ORDER BY n.nspname, f.proname)
    FROM pg_proc f
    JOIN pg_namespace n ON n.oid = f.pronamespace
    WHERE f.proname ILIKE '%checkout%attempt%'
  ), '[]'::jsonb)
)::text;
`;

function readOnlyQuery(sql, { env, spawnSyncImpl, psqlBin }) {
  const childEnv = {
    PATH: env.PATH,
    HOME: env.HOME,
    PGHOST: STAGING_DB_HOST,
    PGPORT: "5432",
    PGDATABASE: env.STAGING_DB_NAME || "postgres",
    PGUSER: env.STAGING_DB_USER,
    PGSSLMODE: "verify-full",
    PGCONNECT_TIMEOUT: "10",
  };
  for (const name of ["PGPASSFILE", "PGSSLROOTCERT"]) {
    if (env[name]) childEnv[name] = env[name];
  }
  if (env.STAGING_DB_PASSWORD) childEnv.PGPASSWORD = env.STAGING_DB_PASSWORD;

  const wrappedSql = `BEGIN TRANSACTION READ ONLY; SET LOCAL statement_timeout = '15s'; SET LOCAL row_security = off; ${sql} ROLLBACK;`;
  const result = spawnSyncImpl(psqlBin, [
    "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-h", STAGING_DB_HOST, "-p", "5432",
    "-U", env.STAGING_DB_USER, "-d", childEnv.PGDATABASE,
    "-c", wrappedSql,
  ], { encoding: "utf8", env: childEnv, timeout: 20000, maxBuffer: 1024 * 1024 });

  if (result.error || result.status !== 0) {
    throw new Error(`Read-only staging database query failed (psql exit ${result.status ?? "unknown"}). Check psql, IPv6/direct-host connectivity, trusted CA/hostname, privileges, and whether RLS prevents an unfiltered read.`);
  }
  try {
    return JSON.parse(result.stdout.trim());
  } catch {
    throw new Error("Read-only staging database query returned invalid catalog data.");
  }
}

function normalizeFunctionName(fn) {
  return fn.slug || fn.name || fn.id || "";
}

function normalizeEdgeFunctions(payload) {
  const functions = Array.isArray(payload) ? payload : payload?.functions;
  if (!Array.isArray(functions)) throw new Error("Supabase Management API returned an unexpected function inventory.");
  return functions.map(fn => ({
    name: normalizeFunctionName(fn),
    version: fn.version ?? fn.version_number ?? null,
    status: fn.status ?? null,
    verify_jwt: typeof fn.verify_jwt === "boolean" ? fn.verify_jwt : null,
  })).filter(fn => fn.name);
}

export async function verifyStagingCheckout({
  env = process.env,
  fetchImpl = fetch,
  spawnSyncImpl = defaultSpawnSync,
  log = () => {},
} = {}) {
  if (env.STAGING_PROJECT_REF !== STAGING_PROJECT_REF) {
    throw new Error(`Set STAGING_PROJECT_REF exactly to ${STAGING_PROJECT_REF}.`);
  }
  if (!env.STAGING_DB_USER) throw new Error("Set STAGING_DB_USER to the authorized staging database role.");
  if (!env.SUPABASE_ACCESS_TOKEN) throw new Error("Set SUPABASE_ACCESS_TOKEN locally for read-only function inventory.");
  if (!env.PGSSLROOTCERT) throw new Error("Set PGSSLROOTCERT to the trusted staging database CA certificate file.");

  const psqlBin = env.PSQL_BIN || "psql";
  const database = readOnlyQuery(CATALOG_QUERY, { env, spawnSyncImpl, psqlBin });
  if (database.read_only !== true) throw new Error("Database query did not run in a read-only transaction.");
  if (database.role_attributes_safe !== true) throw new Error("Staging database role attributes or memberships are unsafe.");

  const relations = database.relations || {};
  const missingRelations = REQUIRED_RELATIONS
    .filter(([schema, name, , required]) => required && relations[`${schema}.${name}`]?.exists !== true)
    .map(([schema, name]) => `${schema}.${name}`);
  const missingRls = REQUIRED_RELATIONS
    .filter(([schema, name, rlsRequired]) => rlsRequired && relations[`${schema}.${name}`]?.exists === true && relations[`${schema}.${name}`]?.rls_enabled !== true)
    .map(([schema, name]) => `${schema}.${name}`);

  const functions = database.functions || [];
  const missingFunctions = REQUIRED_FUNCTIONS
    .filter(([schema, name, args, securityDefiner]) => !functions.some(fn =>
      fn.schema === schema &&
      fn.name === name &&
      fn.arguments === args &&
      fn.security_definer === securityDefiner &&
      fn.service_role_execute === true &&
      fn.anon_execute === false &&
      fn.authenticated_execute === false
    ))
    .map(([schema, name]) => `${schema}.${name}`);

  const functionResponse = await fetchImpl(
    `https://api.supabase.com/v1/projects/${STAGING_PROJECT_REF}/functions`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!functionResponse.ok) {
    throw new Error(`Supabase Management API function inventory failed (HTTP ${functionResponse.status}).`);
  }
  const edgeFunctions = normalizeEdgeFunctions(await functionResponse.json());
  const deployed = new Set(edgeFunctions.map(fn => fn.name));
  const missingEdgeFunctions = REQUIRED_EDGE_FUNCTIONS.filter(name => !deployed.has(name));
  const unexpectedEdgeFunctions = REQUIRED_EDGE_FUNCTIONS.filter(name => {
    const matches = edgeFunctions.filter(fn => fn.name === name);
    if (matches.length !== 1 || matches[0].status !== "ACTIVE") return true;
    // Stripe authenticates the webhook with its signature, not a Supabase JWT.
    if (name === "staging-stripe-webhook") return matches[0].verify_jwt !== false;
    // Private functions support non-JWT secret keys; their gateway setting needs review.
    return typeof matches[0].verify_jwt !== "boolean";
  });

  const readGate = name => relations[`public.${name}`]?.exists === true
    ? readOnlyQuery(
      `SELECT jsonb_build_object('count', count(*), 'enabled', bool_or(enabled))::text FROM public.${name};`,
      { env, spawnSyncImpl, psqlBin },
    )
    : null;
  const checkoutGate = readGate("live_checkout_gate");
  const accountGate = readGate("storefront_customer_account_gate");
  const gateClosed = gate => gate?.count === 1 && gate.enabled === false;
  const activeStagingPolicies = relations["store_internal.staging_policy_versions"]?.exists === true
    ? readOnlyQuery(
      "SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb)::text FROM store_internal.staging_policy_versions WHERE active;",
      { env, spawnSyncImpl, psqlBin },
    )
    : [];
  const expectedPolicyActive = Array.isArray(activeStagingPolicies) &&
    activeStagingPolicies.length === 1 && activeStagingPolicies[0] === "2026-12-21.prelaunch-v1";

  const result = {
    project_ref: STAGING_PROJECT_REF,
    read_only: true,
    role_attributes_safe: database.role_attributes_safe,
    role_privileges: "unverified",
    relations,
    missing_relations: missingRelations,
    missing_rls: missingRls,
    rls_policy_adequacy: "unverified",
    checkout_attempt_tables: {
      public: relations["public.staging_checkout_attempts"]?.exists === true,
      store_internal: relations["store_internal.staging_checkout_attempts"]?.exists === true,
    },
    checkout_attempt_functions: database.checkout_attempt_functions || [],
    functions,
    missing_functions: missingFunctions,
    edge_functions: edgeFunctions,
    missing_edge_functions: missingEdgeFunctions,
    unexpected_edge_functions: unexpectedEdgeFunctions,
    edge_authentication_adequacy: "unverified",
    live_checkout_gate: checkoutGate,
    storefront_customer_account_gate: accountGate,
    supabase_auth_signup: "unverified",
    active_staging_policy_versions: activeStagingPolicies,
    expected_staging_policy_active: expectedPolicyActive,
  };

  log(result);
  if (missingRelations.length || missingRls.length || missingFunctions.length || missingEdgeFunctions.length || unexpectedEdgeFunctions.length ||
      !gateClosed(checkoutGate) || !gateClosed(accountGate) || !expectedPolicyActive) {
    throw new Error("Staging checkout verification found missing or unsafe prerequisites.");
  }
  throw new Error("Staging checkout verification incomplete: role privileges, RLS policy adequacy, and Edge Function authentication require review.");
}

async function main() {
  try {
    await verifyStagingCheckout({ log: report => {
      console.log(JSON.stringify(report, null, 2));
    } });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Staging verification failed.");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
