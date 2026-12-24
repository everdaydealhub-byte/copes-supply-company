import assert from "node:assert/strict";
import {
  REQUIRED_EDGE_FUNCTIONS,
  REQUIRED_FUNCTIONS,
  REQUIRED_RELATIONS,
  STAGING_DB_HOST,
  STAGING_PROJECT_REF,
  verifyStagingCheckout,
} from "./verify-staging-checkout.mjs";

const credentials = {
  STAGING_PROJECT_REF,
  STAGING_DB_USER: "readonly_fixture",
  STAGING_DB_PASSWORD: "fixture-db-password",
  SUPABASE_ACCESS_TOKEN: "fixture-management-token",
  PGSSLROOTCERT: "/fixture/staging-ca.crt",
  PATH: process.env.PATH,
  HOME: process.env.HOME,
};

function makeDatabase({
  checkoutGate = { count: 1, enabled: false },
  accountGate = { count: 1, enabled: false },
  policyActive = true,
  missingRelation = null,
  rlsError = false,
} = {}) {
  const relations = Object.fromEntries(REQUIRED_RELATIONS.map(([schema, name, rlsRequired]) => [
    `${schema}.${name}`,
    {
      exists: `${schema}.${name}` !== missingRelation && !name.endsWith("checkout_attempts"),
      rls_enabled: rlsRequired,
      policy_count: rlsRequired ? 1 : 0,
    },
  ]));
  return {
    read_only: true,
    relations,
    functions: REQUIRED_FUNCTIONS.map(([schema, name, arguments_, securityDefiner]) => ({
      schema,
      name,
      arguments: arguments_,
      security_definer: securityDefiner,
      service_role_execute: true,
      anon_execute: false,
      authenticated_execute: false,
    })),
    checkout_attempt_functions: [],
    checkoutGate,
    accountGate,
    policyActive,
    rlsError,
  };
}

function makeDependencies(database, edgeFunctionNames = REQUIRED_EDGE_FUNCTIONS) {
  const psqlCalls = [];
  const requests = [];
  const spawnSyncImpl = (binary, args, options) => {
    psqlCalls.push({ binary, args, options });
    const sql = args[args.indexOf("-c") + 1];
    if (database.rlsError && !sql.includes("WITH expected_relations")) {
      return { status: 1, stdout: "", stderr: "sensitive fixture error" };
    }
    let stdout;
    if (sql.includes("WITH expected_relations")) stdout = JSON.stringify({
      read_only: true,
      relations: database.relations,
      functions: database.functions,
      checkout_attempt_functions: database.checkout_attempt_functions,
    });
    else if (sql.includes("FROM public.live_checkout_gate")) stdout = JSON.stringify(database.checkoutGate);
    else if (sql.includes("FROM public.storefront_customer_account_gate")) stdout = JSON.stringify(database.accountGate);
    else if (sql.includes("jsonb_agg(version")) stdout = JSON.stringify(
      database.policyActive ? ["2026-12-21.prelaunch-v1"] : [],
    );
    else throw new Error("Unexpected SQL query in verification test.");
    return { status: 0, stdout, stderr: "" };
  };
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => edgeFunctionNames.map(slug => ({ slug, version: 7, verify_jwt: true })),
    };
  };
  return { psqlCalls, requests, spawnSyncImpl, fetchImpl };
}

const db = makeDatabase();
const deps = makeDependencies(db);
let logged;
const report = await verifyStagingCheckout({
  env: credentials,
  spawnSyncImpl: deps.spawnSyncImpl,
  fetchImpl: deps.fetchImpl,
  log: value => { logged = value; },
});

assert.equal(report.read_only, true);
assert.deepEqual(report.checkout_attempt_tables, { public: false, store_internal: false });
assert.deepEqual(report.checkout_attempt_functions, []);
assert.equal(report.expected_staging_policy_active, true);
assert.deepEqual(report.missing_relations, []);
assert.deepEqual(report.missing_functions, []);
assert.deepEqual(report.missing_edge_functions, []);
assert.equal(logged, report);
assert.deepEqual(report.live_checkout_gate, { count: 1, enabled: false });
assert.deepEqual(report.storefront_customer_account_gate, { count: 1, enabled: false });
assert.equal(report.supabase_auth_signup, "unverified");
assert.equal(deps.psqlCalls.length, 4);
assert.ok(deps.psqlCalls.every(({ binary, args, options }) => {
  assert.equal(binary, "psql");
  assert.equal(args[args.indexOf("-h") + 1], STAGING_DB_HOST);
  const query = args[args.indexOf("-c") + 1];
  assert.match(query, /^BEGIN TRANSACTION READ ONLY;/);
  assert.match(query, /SET LOCAL row_security = off;/);
  assert.match(query, /ROLLBACK;$/);
  assert.doesNotMatch(query, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
  assert.equal(options.env.PGPASSWORD, credentials.STAGING_DB_PASSWORD);
  assert.equal(options.env.PGSSLMODE, "verify-full");
  assert.equal(options.env.PGSSLROOTCERT, credentials.PGSSLROOTCERT);
  assert.equal(options.env.SUPABASE_ACCESS_TOKEN, undefined);
  assert.equal(options.env.STAGING_DB_PASSWORD, undefined);
  return true;
}));
assert.match(deps.psqlCalls[0].args.at(-1), /oidvectortypes\(f\.proargtypes\)/);
assert.doesNotMatch(deps.psqlCalls[0].args.at(-1), /'arguments', pg_get_function_identity_arguments/);
assert.equal(deps.requests.length, 1);
assert.equal(deps.requests[0].options.method, "GET");
assert.equal(deps.requests[0].url, `https://api.supabase.com/v1/projects/${STAGING_PROJECT_REF}/functions`);
assert.equal(deps.requests[0].options.headers.Authorization, `Bearer ${credentials.SUPABASE_ACCESS_TOKEN}`);
assert.equal(JSON.stringify(report).includes("fixture-"), false);

const unsafeDatabase = makeDatabase({ checkoutGate: { count: 1, enabled: true } });
const unsafeDeps = makeDependencies(unsafeDatabase);
await assert.rejects(
  verifyStagingCheckout({
    env: credentials,
    spawnSyncImpl: unsafeDeps.spawnSyncImpl,
    fetchImpl: unsafeDeps.fetchImpl,
  }),
  /missing or unsafe prerequisites/,
);

for (const unsafeGate of [
  { count: 0, enabled: null },
  { count: 2, enabled: false },
  { count: 1, enabled: null },
  { count: 1, enabled: true },
]) {
  for (const field of ["checkoutGate", "accountGate"]) {
    const unsafeGateDeps = makeDependencies(makeDatabase({ [field]: unsafeGate }));
    await assert.rejects(verifyStagingCheckout({
      env: credentials, spawnSyncImpl: unsafeGateDeps.spawnSyncImpl, fetchImpl: unsafeGateDeps.fetchImpl,
    }), /missing or unsafe prerequisites/);
  }
}

for (const missingRelation of ["public.live_checkout_gate", "public.storefront_customer_account_gate"]) {
  const missingGateDeps = makeDependencies(makeDatabase({ missingRelation }));
  await assert.rejects(verifyStagingCheckout({
    env: credentials, spawnSyncImpl: missingGateDeps.spawnSyncImpl, fetchImpl: missingGateDeps.fetchImpl,
  }), /missing or unsafe prerequisites/);
}

const rlsDeps = makeDependencies(makeDatabase({ rlsError: true }));
await assert.rejects(verifyStagingCheckout({
  env: credentials, spawnSyncImpl: rlsDeps.spawnSyncImpl, fetchImpl: rlsDeps.fetchImpl,
}), error => {
  assert.match(error.message, /RLS prevents an unfiltered read/);
  assert.doesNotMatch(error.message, /sensitive fixture error/);
  return true;
});

const incompleteDatabase = makeDatabase({ missingRelation: "public.staging_customer_access" });
const incompleteDeps = makeDependencies(incompleteDatabase);
await assert.rejects(
  verifyStagingCheckout({
    env: credentials,
    spawnSyncImpl: incompleteDeps.spawnSyncImpl,
    fetchImpl: incompleteDeps.fetchImpl,
  }),
  /missing or unsafe prerequisites/,
);

const incompleteEdgeDeps = makeDependencies(makeDatabase(), REQUIRED_EDGE_FUNCTIONS.slice(1));
await assert.rejects(
  verifyStagingCheckout({
    env: credentials,
    spawnSyncImpl: incompleteEdgeDeps.spawnSyncImpl,
    fetchImpl: incompleteEdgeDeps.fetchImpl,
  }),
  /missing or unsafe prerequisites/,
);

const incompatibleFunctionDatabase = makeDatabase();
incompatibleFunctionDatabase.functions[0].arguments = "uuid, text";
const incompatibleFunctionDeps = makeDependencies(incompatibleFunctionDatabase);
await assert.rejects(verifyStagingCheckout({
  env: credentials, spawnSyncImpl: incompatibleFunctionDeps.spawnSyncImpl, fetchImpl: incompatibleFunctionDeps.fetchImpl,
}), /missing or unsafe prerequisites/);

const inactivePolicyDatabase = makeDatabase({ policyActive: false });
const inactivePolicyDeps = makeDependencies(inactivePolicyDatabase);
await assert.rejects(
  verifyStagingCheckout({
    env: credentials,
    spawnSyncImpl: inactivePolicyDeps.spawnSyncImpl,
    fetchImpl: inactivePolicyDeps.fetchImpl,
  }),
  /missing or unsafe prerequisites/,
);

await assert.rejects(
  verifyStagingCheckout({ env: {}, fetchImpl: async () => { throw new Error("Must not call network"); } }),
  /Set STAGING_PROJECT_REF/,
);

await assert.rejects(
  verifyStagingCheckout({ env: { ...credentials, PGSSLROOTCERT: "" } }),
  /PGSSLROOTCERT/,
);

console.log("PASS read-only staging verifier: TLS identity, RLS fail-closed, exact function types, both database gates, active policy, and GET-only Edge Function inventory.");
