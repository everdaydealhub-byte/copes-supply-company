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
  PATH: process.env.PATH,
  HOME: process.env.HOME,
};

function makeDatabase({ gateEnabled = false, policyActive = true, missingRelation = null } = {}) {
  const relations = Object.fromEntries(REQUIRED_RELATIONS.map(([schema, name, rlsRequired]) => [
    `${schema}.${name}`,
    {
      exists: `${schema}.${name}` !== missingRelation &&
        !name.endsWith("checkout_attempts") &&
        name !== "live_checkout_gate",
      rls_enabled: rlsRequired,
      policy_count: rlsRequired ? 1 : 0,
    },
  ]));
  if (gateEnabled !== null) {
    relations["public.live_checkout_gate"] = { exists: true, rls_enabled: true, policy_count: 1 };
  }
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
    gateEnabled,
    policyActive,
  };
}

function makeDependencies(database, edgeFunctionNames = REQUIRED_EDGE_FUNCTIONS) {
  const psqlCalls = [];
  const requests = [];
  const spawnSyncImpl = (binary, args, options) => {
    psqlCalls.push({ binary, args, options });
    const sql = args[args.indexOf("-c") + 1];
    let stdout;
    if (sql.includes("WITH expected_relations")) stdout = JSON.stringify({
      read_only: true,
      relations: database.relations,
      functions: database.functions,
      checkout_attempt_functions: database.checkout_attempt_functions,
    });
    else if (sql.includes("bool_or(enabled)")) stdout = JSON.stringify(database.gateEnabled);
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
assert.equal(deps.psqlCalls.length, 3);
assert.ok(deps.psqlCalls.every(({ binary, args, options }) => {
  assert.equal(binary, "psql");
  assert.equal(args[args.indexOf("-h") + 1], STAGING_DB_HOST);
  const query = args[args.indexOf("-c") + 1];
  assert.match(query, /^BEGIN TRANSACTION READ ONLY;/);
  assert.match(query, /ROLLBACK;$/);
  assert.doesNotMatch(query, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
  assert.equal(options.env.PGPASSWORD, credentials.STAGING_DB_PASSWORD);
  assert.equal(options.env.SUPABASE_ACCESS_TOKEN, undefined);
  assert.equal(options.env.STAGING_DB_PASSWORD, undefined);
  return true;
}));
assert.equal(deps.requests.length, 1);
assert.equal(deps.requests[0].options.method, "GET");
assert.equal(deps.requests[0].url, `https://api.supabase.com/v1/projects/${STAGING_PROJECT_REF}/functions`);
assert.equal(deps.requests[0].options.headers.Authorization, `Bearer ${credentials.SUPABASE_ACCESS_TOKEN}`);
assert.equal(JSON.stringify(report).includes("fixture-"), false);

const unsafeDatabase = makeDatabase({ gateEnabled: true });
const unsafeDeps = makeDependencies(unsafeDatabase);
await assert.rejects(
  verifyStagingCheckout({
    env: credentials,
    spawnSyncImpl: unsafeDeps.spawnSyncImpl,
    fetchImpl: unsafeDeps.fetchImpl,
  }),
  /missing or unsafe prerequisites/,
);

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

console.log("PASS read-only staging verifier: project pin, catalog-only SQL, service-only RPCs, missing-attempt tolerance, closed live gate, active test policy, and GET-only Edge Function inventory.");
