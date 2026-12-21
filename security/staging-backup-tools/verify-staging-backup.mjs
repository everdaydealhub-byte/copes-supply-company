import { spawnSync } from 'node:child_process';
import { createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';

const { COPE_BACKUP_PASSPHRASE: passphrase, ...inherited } = process.env;
const bin = join(homedir(), 'Documents', 'Codex', '2026-12-08', 'new-chat', 'cope-edb', 'pgsql', 'bin');
const backupName = process.argv[2];
if (!/^Cope-Staging-Database-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z$/.test(backupName||"")) throw Error("Use the exact staging backup folder name.");
if (!passphrase) throw Error("Use the PowerShell verifier launcher.");
const backup = join(homedir(), 'Cope-Encrypted-Backups', backupName);
const magic = Buffer.from('COPEBACKUP1');

async function decrypt(name) {
  const file = await readFile(join(backup, name));
  if (file.length < 55 || !file.subarray(0, 11).equals(magic)) throw new Error(`Invalid encrypted file: ${name}`);
  const key = scryptSync(passphrase, file.subarray(11, 27), 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  const decoder = createDecipheriv('aes-256-gcm', key, file.subarray(27, 39));
  key.fill(0);
  decoder.setAAD(file.subarray(0, 39));
  decoder.setAuthTag(file.subarray(-16));
  try {
    return Buffer.concat([decoder.update(file.subarray(39, -16)), decoder.final()]);
  } catch {
    throw new Error(`Could not authenticate ${name}. Check the backup passphrase or file integrity.`);
  }
}

const archive = await decrypt('database.dump.enc');
const roles = await decrypt('roles.sql.enc');
const jobsJson = (await decrypt('scheduled-jobs.json.enc')).toString('utf8').trim();
const jobs = JSON.parse(jobsJson);
if (!Array.isArray(jobs) || jobs.some(job => !job.schedule || !job.command)) throw new Error('Invalid scheduled-job export.');
const baseline=JSON.parse((await decrypt('staging-baseline.json.enc')).toString('utf8'));
console.log('All four encrypted staging backup files authenticated.');

const socket = createServer();
const port = await new Promise((resolve, reject) => {
  socket.once('error', reject);
  socket.listen(0, '127.0.0.1', () => {
    const allocatedPort = socket.address().port;
    socket.close(error => error ? reject(error) : resolve(allocatedPort));
  });
});
const localPassword = randomBytes(32).toString('hex');
const env = Object.fromEntries(Object.entries(inherited).filter(([name]) => !/^PG/i.test(name)));
Object.assign(env, { PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'cope_restore_admin',
  PGDATABASE: 'postgres', PGCONNECT_TIMEOUT: '5', PGPASSWORD: localPassword });
const scratch = await mkdtemp(join(tmpdir(), 'cope-restore-'));
const data = join(scratch, 'data');
const passwordFile = join(scratch, 'bootstrap-password');
const log = join(scratch, 'postgres.log');
let started = false;

function run(tool, args, input) {
  const result = spawnSync(join(bin, `${tool}.exe`), args, { env, cwd: scratch, input,
    windowsHide: true, encoding: 'utf8', timeout: 90000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) {
    const diagnostic = result.stderr?.split(/\r?\n/).find(line => /(?:error|fatal):/i.test(line));
    throw new Error(`${tool} failed (${result.error?.code ?? result.status})${diagnostic ? `: ${diagnostic}` : ''}`);
  }
  return result.stdout.trim();
}

const sql = input => run('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], input);
// A standalone PostgreSQL cluster does not have Supabase's grantor chain.
// Replay the same role memberships and options under the local bootstrap role.
function localRoleSql(dump) {
  let rewritten = 0;
  const statement = /^(GRANT [^\r\n]+?)\s+GRANTED BY (?:"(?:[^"]|"")*"|[a-z_][a-z_0-9$]*);[\t ]*\r?$/gim;
  const result = dump.toString('utf8').replace(statement, (_, grant) => {
    rewritten++;
    return `${grant};`;
  });
  console.log(`Replaying role memberships locally (${rewritten} managed grantor clauses adapted).`);
  return result;
}
try {
  if (!Number.isInteger(port)) throw new Error('Could not allocate a loopback port.');
  await writeFile(passwordFile, localPassword + '\n', { flag: 'wx' });
  run('initdb', ['-D', data, '-U', env.PGUSER, '--auth=scram-sha-256', '--encoding=UTF8', '--no-locale', `--pwfile=${passwordFile}`]);
  await rm(passwordFile);
  run('pg_ctl', ['-D', data, '-l', log, '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start']);
  started = true;
  if (sql('SELECT inet_server_addr()') !== '127.0.0.1') throw new Error('Restore target was not loopback.');
  sql(localRoleSql(roles));
  const archiveContents = run('pg_restore', ['--list'], archive);
  const restoreList = join(scratch, 'restore.list');
  await writeFile(restoreList, archiveContents.replace(/^\d+; \d+ \d+ SCHEMA - (?:public|auth|private|store_internal) .*$/gm, '; Schema created before filtered restore'), { flag: 'wx' });
  sql(`CREATE SCHEMA auth AUTHORIZATION supabase_admin;
       CREATE SCHEMA store_internal AUTHORIZATION postgres;
       CREATE SCHEMA extensions AUTHORIZATION postgres;
       CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
       CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
       CREATE EXTENSION pg_stat_statements WITH SCHEMA extensions;`);
  console.log('Restoring the business and Auth schemas to the temporary local cluster.');
  run('pg_restore', ['--dbname=postgres', '--exit-on-error', '--single-transaction', '--schema=public', '--schema=auth', '--schema=store_internal', '--use-list', restoreList], archive);
  const restored=JSON.parse(sql("SET TIME ZONE 'UTC'; SELECT jsonb_build_object('products',(SELECT count(*) FROM public.products),'auth_users',(SELECT count(*) FROM auth.users),'fixture_orders',(SELECT count(*) FROM store_internal.staging_orders),'cart_items',(SELECT count(*) FROM public.customer_cart_items),'favorites',(SELECT count(*) FROM public.customer_favorites),'addresses',(SELECT count(*) FROM public.customer_shipping_addresses),'policy_acceptances',(SELECT count(*) FROM store_internal.staging_policy_acceptances),'outbox',(SELECT count(*) FROM store_internal.staging_notification_outbox),'public_rls_tables',(SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relrowsecurity),'public_policies',(SELECT count(*) FROM pg_policies WHERE schemaname='public'));"));
  const comparisons=Object.fromEntries(Object.keys(baseline).map(k=>[k,baseline[k]===restored[k]?"match":"differs"]));
  console.log('Restored staging comparison:',JSON.stringify(comparisons));
  console.log('Saved scheduled jobs:',jobs.length,'(local scheduler not installed).');
  if(Object.values(comparisons).includes("differs"))throw Error("Staging backup counts differ from original baseline.");

} finally {
  if (started) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  const rel=relative(resolve(tmpdir()),resolve(scratch));
  if (!/^cope-restore-[a-zA-Z0-9]+$/.test(rel)) throw Error('Refusing to delete unexpected temporary directory');
  await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 300 });
  console.log('Temporary local restore cleaned up.');
}

