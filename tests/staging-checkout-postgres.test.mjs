// Uses only a cached image and a new network-isolated container, never a remote database.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const version = process.argv[2] ?? '15.10';
const supportedVersions = { '15.10': '150010', '17.12': '170012' };
if (!Object.hasOwn(supportedVersions, version) || process.argv.length > 3) {
 throw new Error('Specify PostgreSQL version 15.10 or 17.12');
}
const image = `postgres:${version}`;
const socket = 'unix:///var/run/docker.sock';
const fixture = readFileSync(new URL('./staging-checkout-postgres-fixture.sql', import.meta.url), 'utf8');
const checks = readFileSync(new URL('./staging-checkout-postgres.test.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../security/staging-checkout-attempts.REVIEW.sql', import.meta.url), 'utf8');
const prefix = ['--host', socket];
let container;

function docker(args, input, allowFailure = false) {
 const result = spawnSync('docker', [...prefix, ...args], { input, encoding: 'utf8', timeout: 30000 });
 if (result.error) throw result.error;
 if (result.status !== 0 && !allowFailure) throw new Error(`docker ${args[0]} failed: ${result.stderr.trim()}`);
 return result;
}
function sql(db, text, allowFailure = false) {
 return docker(['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], text, allowFailure);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, description) {
 const deadline = Date.now() + 15000;
 while (Date.now() < deadline) {
  if (check()) return;
  await sleep(100);
 }
 throw new Error(`Timed out waiting for ${description}`);
}
function session(app) {
 const child = spawn('docker', [...prefix, 'exec', '-i', '-e', `PGAPPNAME=${app}`, container,
  'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'checkout_test'],
 { stdio: ['pipe', 'pipe', 'pipe'] });
 const output = { stdout: '', stderr: '', child };
 child.stdout.on('data', data => { output.stdout += data; });
 child.stderr.on('data', data => { output.stderr += data; });
 child.on('error', error => { output.stderr += error.message; });
 child.stdin.on('error', error => { output.stderr += error.message; });
 return output;
}
function lockWaiter(app) {
 return sql('checkout_test', `select count(*) from pg_stat_activity where application_name='${app}' and wait_event_type='Lock';`).stdout.trim() === '1';
}
async function concurrency() {
 const actor = '00000000-0000-4000-8000-000000000003';
 const firstId = '30000000-0000-4000-8000-000000000001';
 const secondId = '30000000-0000-4000-8000-000000000002';
 const app = 'checkout_fixture_waiter';
 const first = session('checkout_fixture_holder');
 const second = session(app);
 try {
  first.child.stdin.write(`begin;\nselect public.staging_checkout_attempt_begin('${firstId}','${actor}','guest','fixture-policy','en');\n\\echo LOCK_HELD\n`);
  await until(() => first.stdout.includes('LOCK_HELD') || first.child.exitCode !== null, 'first transaction');
  if (!first.stdout.includes('LOCK_HELD')) throw new Error(`First session failed: ${first.stderr}`);
  second.child.stdin.write(`select public.staging_checkout_attempt_begin('${secondId}','${actor}','guest','fixture-policy','en');\n\\echo SECOND_DONE\n`);
  await until(() => lockWaiter(app) || second.child.exitCode !== null, 'second transaction to block on the lock');
  if (second.child.exitCode !== null) throw new Error(`Second session failed: ${second.stderr}`);
  first.child.stdin.end('commit;\n');
  await until(() => second.stdout.includes('SECOND_DONE') || second.child.exitCode !== null, 'second transaction to resume');
  if (!second.stdout.includes('SECOND_DONE')) throw new Error(`Second session failed: ${second.stderr}`);
  const result = JSON.parse(second.stdout.split('\n').find(line => line.startsWith('{')));
  if (result.id !== firstId || result.created !== false) throw new Error('Concurrent attempt was not reused');
  const count = sql('checkout_test', `select count(*) from store_internal.staging_checkout_attempts where actor_id='${actor}' and state<>'terminal';`).stdout.trim();
  if (count !== '1') throw new Error(`Expected one active attempt, got ${count}`);
  console.log('PASS concurrent sessions: lock blocks and same attempt is reused');
 } finally {
  first.child.stdin.destroy();
  second.child.stdin.destroy();
  first.child.kill();
  second.child.kill();
 }
 const token = sql('checkout_test', `select preflight_token from store_internal.staging_checkout_attempts where id='${firstId}';`).stdout.trim();
 if (!/^[a-f0-9-]{36}$/.test(token)) throw new Error('Invalid synthetic preflight token');
 if (sql('checkout_test', `select public.staging_checkout_attempt_preflight_retry('${firstId}','${token}');`).stdout.trim() !== 't') throw new Error('Retry setup failed');
 const retry = session('checkout_fixture_retry_holder');
 const stale = session('checkout_fixture_stale_waiter');
 try {
  retry.child.stdin.write(`begin;\nselect public.staging_checkout_attempt_begin('${firstId}','${actor}','guest','fixture-policy','en');\n\\echo RETRY_HELD\n`);
  await until(() => retry.stdout.includes('RETRY_HELD') || retry.child.exitCode !== null, 'retry claim');
  if (!retry.stdout.includes('RETRY_HELD')) throw new Error(`Retry session failed: ${retry.stderr}`);
  stale.child.stdin.write(`select public.staging_checkout_attempt_preflight_retry('${firstId}','${token}');\n\\echo STALE_DONE\n`);
  await until(() => stale.stdout.includes('STALE_DONE') || lockWaiter('checkout_fixture_stale_waiter') || stale.child.exitCode !== null, 'stale reset to finish or block');
  if (stale.child.exitCode !== null) throw new Error(`Stale reset session failed: ${stale.stderr}`);
  retry.child.stdin.end('commit;\n');
  await until(() => stale.stdout.includes('STALE_DONE') || stale.child.exitCode !== null, 'stale reset to resume');
  if (!/^f$/m.test(stale.stdout)) throw new Error(`Stale reset was not rejected: ${stale.stdout} ${stale.stderr}`);
  await until(() => retry.child.exitCode !== null, 'retry transaction to commit');
  if (retry.child.exitCode !== 0) throw new Error(`Retry commit failed: ${retry.stderr}`);
  const intact = sql('checkout_test', `select state='creating' and preflight_token<>'${token}' from store_internal.staging_checkout_attempts where id='${firstId}';`).stdout.trim();
  if (intact !== 't') throw new Error('Concurrent retry claim was not preserved');
  console.log('PASS concurrent retry rejects stale reset and preserves the claim');
 } finally {
  retry.child.stdin.destroy();
  stale.child.stdin.destroy();
  retry.child.kill();
  stale.child.kill();
 }
}
async function interruptedTransaction() {
 const actor = '00000000-0000-4000-8000-000000000005';
 const id = '40000000-0000-4000-8000-000000000001';
 const app = 'checkout_fixture_crash';
 const client = session(app);
 try {
  client.child.stdin.write(`begin;\nselect public.staging_checkout_attempt_begin('${id}','${actor}','guest','fixture-policy','en');\n\\echo CRASH_READY\n`);
  await until(() => client.stdout.includes('CRASH_READY') || client.child.exitCode !== null, 'uncommitted claim');
  if (!client.stdout.includes('CRASH_READY')) throw new Error(`Crash session failed: ${client.stderr}`);
  const killed = sql('checkout_test', `select pg_terminate_backend(pid) from pg_stat_activity where application_name='${app}';`).stdout.trim();
  if (killed !== 't') throw new Error('Could not terminate disposable test backend');
  await until(() => sql('checkout_test', `select count(*) from pg_stat_activity where application_name='${app}';`).stdout.trim() === '0', 'terminated backend');
  const result = JSON.parse(sql('checkout_test', `select public.staging_checkout_attempt_begin('${id}','${actor}','guest','fixture-policy','en');`).stdout.trim());
  if (result.id !== id || result.created !== true) throw new Error('Uncommitted claim did not roll back');
  console.log('PASS interrupted database transaction rolls back its claim');
 } finally {
  client.child.stdin.destroy();
  client.child.kill();
 }
}

try {
 const cached = docker(['image', 'inspect', image], undefined, true);
 if (cached.status !== 0) throw new Error(`BLOCKED: ${image} is not cached locally; no image was downloaded.`);
 const name = `checkout-pg-test-${randomUUID()}`;
 container = docker(['run', '--detach', '--pull=never', '--network=none', '--name', name,
  '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image]).stdout.trim();
 if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Unexpected container ID');
 await until(() => {
  const logs = docker(['logs', container], undefined, true);
  return logs.status === 0 && logs.stdout.includes('PostgreSQL init process complete; ready for start up.')
   && docker(['exec', container, 'pg_isready', '-U', 'postgres'], undefined, true).status === 0;
 }, 'disposable PostgreSQL initialization and final startup');
 const actualVersion = sql('postgres', 'show server_version_num;').stdout.trim();
 if (actualVersion !== supportedVersions[version]) throw new Error(`Unexpected PostgreSQL version: ${actualVersion}`);
 for (const db of ['checkout_test', 'checkout_rollback']) {
  docker(['exec', container, 'createdb', '-U', 'postgres', db]);
  sql(db, fixture);
 }
 sql('checkout_rollback', `create function public.staging_checkout_attempt_preflight_retry(uuid,uuid) returns boolean language sql as 'select false';`);
 const failedMigration = sql('checkout_rollback', migration, true);
 if (failedMigration.status === 0 || !failedMigration.stderr.includes('already exists')) throw new Error('Expected collision did not fail migration');
 const rolledBack = sql('checkout_rollback', `select to_regclass('store_internal.staging_checkout_attempts') is null
 and to_regprocedure('public.staging_checkout_attempt_begin(uuid,uuid,text,text,text)') is null
 and to_regprocedure('public.staging_checkout_attempt_preflight_retry(uuid,uuid)') is not null;`).stdout.trim();
 if (rolledBack !== 't') throw new Error('Migration failure left partial objects');
 console.log('PASS migration rollback on pre-existing function collision');
 sql('checkout_test', migration);
 console.log('PASS migration applied to synthetic schema');
 sql('checkout_test', checks);
 console.log('PASS synthetic permissions, state, retry fencing, and interrupted preflight checks');
 await concurrency();
 await interruptedTransaction();
 console.log('NOTE: interrupted preflight remains blocked; safe operator reconciliation still needs a defined procedure.');
 console.log('NOTE: synthetic bind stub does not validate real inventory or deployed schema.');
} catch (error) {
 console.error(error.message);
 process.exitCode = 1;
} finally {
 if (container && /^[a-f0-9]{64}$/.test(container)) {
  const removed = docker(['rm', '-f', '-v', container], undefined, true);
  if (removed.status !== 0) {
   console.error(`Cleanup failed for disposable container ${container}: ${removed.stderr.trim()}`);
   process.exitCode = 1;
  }
 }
}
