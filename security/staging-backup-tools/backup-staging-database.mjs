import { spawn } from 'node:child_process';
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pipeline } from 'node:stream/promises';

const host = process.argv[2];
const { COPE_BACKUP_PASSPHRASE: passphrase, ...connectionEnv } = process.env;
if (host !== 'aws-0-us-west-1.pooler.supabase.com' || !passphrase || !connectionEnv.PGPASSWORD) {
  throw new Error('Start this backup using the PowerShell launcher.');
}
const bin = join(homedir(), 'Documents','Codex','2026-12-08','new-chat','cope-edb','pgsql','bin');
const outputRoot = join(homedir(), 'Cope-Encrypted-Backups');
const backupName = `Cope-Staging-Database-${new Date().toISOString().replaceAll(':', '-')}`;
const pending = join(outputRoot, `${backupName}.partial`);
const output = join(outputRoot, backupName);
const env = {
  ...connectionEnv,
  PGHOST: host,
  PGUSER: 'postgres.bclnypsfhfmsgyoapjxt',
  PGPORT: '5432',
  PGDATABASE: 'postgres',
  PGSSLMODE: 'require',
  PGCONNECT_TIMEOUT: '20',
};

// File layout: ASCII COPEBACKUP1, 16-byte salt, 12-byte nonce, ciphertext, 16-byte GCM tag.
async function* encrypt(source) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const header = Buffer.concat([Buffer.from('COPEBACKUP1'), salt, nonce]);
  const key = scryptSync(passphrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  key.fill(0);
  cipher.setAAD(header);
  yield header;
  for await (const chunk of source) yield cipher.update(chunk);
  yield cipher.final();
  yield cipher.getAuthTag();
}

async function exportEncrypted(tool, args, filename) {
  console.log(`Exporting ${filename}.`);
  const child = spawn(join(bin, `${tool}.exe`), args, {
    env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`${tool} failed (${code}).`)));
  });
  try {
    await Promise.all([exit, pipeline(child.stdout, encrypt, createWriteStream(join(pending, filename), { flags: 'wx' }))]);
  } catch (error) {
    child.kill();
    await exit.catch(() => {});
    throw error;
  }
}

await mkdir(outputRoot, { recursive: true });
await mkdir(pending);
try {
  await exportEncrypted('pg_dump', ['--no-password', '--format=custom'], 'database.dump.enc');
  await exportEncrypted('pg_dumpall', ['--no-password', '--roles-only', '--no-role-passwords'], 'roles.sql.enc');
  await exportEncrypted('psql', ['--no-password', '--no-psqlrc', '--quiet', '--tuples-only', '--no-align',
    '--set=ON_ERROR_STOP=1', '--command',
    "SELECT '[]'::jsonb WHERE NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron')"], 'scheduled-jobs.json.enc');
  await exportEncrypted('psql',['--no-password','--no-psqlrc','--quiet','--tuples-only','--no-align','--set=ON_ERROR_STOP=1','--command',"SET TIME ZONE 'UTC'; SELECT jsonb_build_object('products',(SELECT count(*) FROM public.products),'auth_users',(SELECT count(*) FROM auth.users),'fixture_orders',(SELECT count(*) FROM store_internal.staging_orders),'cart_items',(SELECT count(*) FROM public.customer_cart_items),'favorites',(SELECT count(*) FROM public.customer_favorites),'addresses',(SELECT count(*) FROM public.customer_shipping_addresses),'policy_acceptances',(SELECT count(*) FROM store_internal.staging_policy_acceptances),'outbox',(SELECT count(*) FROM store_internal.staging_notification_outbox),'public_rls_tables',(SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relrowsecurity),'public_policies',(SELECT count(*) FROM pg_policies WHERE schemaname='public'));"],'staging-baseline.json.enc');
  await rename(pending, output);
  console.log(`Encrypted staging export saved to ${output}`);
} catch (error) {
  await rm(pending, { recursive: true, force: true });
  throw error;
}


// Verify after export, using another local process and no database password.
const verifyEnv={...process.env};delete verifyEnv.PGPASSWORD;
const verifier=spawn(process.execPath,[join(import.meta.dirname,'verify-staging-backup.mjs'),backupName],{env:verifyEnv,stdio:'inherit',windowsHide:true});
await new Promise((resolve,reject)=>{verifier.once('error',reject);verifier.once('close',code=>code===0?resolve():reject(new Error('Staging backup restore verification failed. Preserve encrypted export; do not migrate.')));});
