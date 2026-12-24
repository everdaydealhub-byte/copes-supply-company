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
  activePolicies = policyActive ? ["2026-12-21.prelaunch-v1"] : [],
  missingRelation = null,
  rlsError = false,
  restrictedRole = true,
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
    role_attributes_safe: restrictedRole,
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
    activePolicies,
    rlsError,
  };
}

function makeDependencies(database, edgeFunctions = REQUIRED_EDGE_FUNCTIONS.map(slug => ({
  slug, version: 7, status: "ACTIVE", verify_jwt: slug !== "staging-stripe-webhook",
}))) {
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
      role_attributes_safe: database.role_attributes_safe,
      relations: database.relations,
      functions: database.functions,
      checkout_attempt_functions: database.checkout_attempt_functions,
    });
    else if (sql.includes("FROM public.live_checkout_gate")) stdout = JSON.stringify(database.checkoutGate);
    else if (sql.includes("FROM public.storefront_customer_account_gate")) stdout = JSON.stringify(database.accountGate);
    else if (sql.includes("jsonb_agg(version")) stdout = JSON.stringify(database.activePolicies);
    else throw new Error("Unexpected SQL query in verification test.");
    return { status: 0, stdout, stderr: "" };
  };
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => edgeFunctions,
    };
  };
  return { psqlCalls, requests, spawnSyncImpl, fetchImpl };
}

const db = makeDatabase();
const deps = makeDependencies(db);
let logged;
await assert.rejects(verifyStagingCheckout({
  env: credentials,
  spawnSyncImpl: deps.spawnSyncImpl,
  fetchImpl: deps.fetchImpl,
  log: value => { logged = value; },
}), /incomplete: role privileges, RLS policy adequacy, and Edge Function authentication/);

const report = logged;
assert.equal(report.read_only, true);
assert.equal(report.role_attributes_safe, true);
assert.equal(report.role_privileges, "unverified");
assert.equal(report.rls_policy_adequacy, "unverified");
assert.equal(report.edge_authentication_adequacy, "unverified");
assert.deepEqual(report.checkout_attempt_tables, { public: false, store_internal: false });
assert.deepEqual(report.checkout_attempt_functions, []);
assert.equal(report.expected_staging_policy_active, true);
assert.deepEqual(report.missing_relations, []);
assert.deepEqual(report.missing_functions, []);
assert.deepEqual(report.missing_edge_functions, []);
assert.deepEqual(report.unexpected_edge_functions, []);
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

const incompleteEdgeDeps = makeDependencies(makeDatabase(), REQUIRED_EDGE_FUNCTIONS.slice(1).map(slug => ({
  slug, status: "ACTIVE", verify_jwt: slug !== "staging-stripe-webhook",
})));
await assert.rejects(
  verifyStagingCheckout({
    env: credentials,
    spawnSyncImpl: incompleteEdgeDeps.spawnSyncImpl,
    fetchImpl: incompleteEdgeDeps.fetchImpl,
  }),
  /missing or unsafe prerequisites/,
);

for (const unsafeEdge of [
  { slug: "staging-stripe-webhook", status: "ACTIVE", verify_jwt: true },
  { slug: "staging-stripe-webhook", status: "REMOVED", verify_jwt: false },
  { slug: "staging-stripe-webhook", status: "ACTIVE", verify_jwt: null },
]) {
  const validOtherEdges = REQUIRED_EDGE_FUNCTIONS
    .filter(slug => slug !== unsafeEdge.slug)
    .map(slug => ({ slug, status: "ACTIVE", verify_jwt: true }));
  const unsafeEdgeDeps = makeDependencies(makeDatabase(), [...validOtherEdges, unsafeEdge]);
  let edgeReport;
  await assert.rejects(verifyStagingCheckout({
    env: credentials, spawnSyncImpl: unsafeEdgeDeps.spawnSyncImpl, fetchImpl: unsafeEdgeDeps.fetchImpl,
    log: value => { edgeReport = value; },
  }), /missing or unsafe prerequisites/);
  assert.ok(edgeReport.unexpected_edge_functions.includes(unsafeEdge.slug));
}

for (const restrictedRole of [false, null]) {
  const roleDeps = makeDependencies(makeDatabase({ restrictedRole }));
  await assert.rejects(verifyStagingCheckout({
    env: credentials, spawnSyncImpl: roleDeps.spawnSyncImpl, fetchImpl: roleDeps.fetchImpl,
  }), /role attributes or memberships are unsafe/);
  assert.equal(roleDeps.requests.length, 0);
}
assert.match(deps.psqlCalls[0].args.at(-1), /rolsuper OR r\.rolbypassrls/);
assert.match(deps.psqlCalls[0].args.at(-1), /pg_auth_members/);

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

const multiplePolicyDeps = makeDependencies(makeDatabase({
  activePolicies: ["2026-12-21.prelaunch-v1", "another-version"],
}));
let multiplePolicyReport;
await assert.rejects(verifyStagingCheckout({
  env: credentials, spawnSyncImpl: multiplePolicyDeps.spawnSyncImpl,
  fetchImpl: multiplePolicyDeps.fetchImpl, log: value => { multiplePolicyReport = value; },
}), /missing or unsafe prerequisites/);
assert.equal(multiplePolicyReport.expected_staging_policy_active, false);

await assert.rejects(
  verifyStagingCheckout({ env: {}, fetchImpl: async () => { throw new Error("Must not call network"); } }),
  /Set STAGING_PROJECT_REF/,
);

await assert.rejects(
  verifyStagingCheckout({ env: { ...credentials, PGSSLROOTCERT: "" } }),
  /PGSSLROOTCERT/,
);

console.log("PASS read-only staging verifier fixtures: role, edge status, policy uniqueness and incomplete RLS/auth review fail closed.");
