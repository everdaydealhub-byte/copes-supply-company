import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const webhookPath = 'supabase/functions/stripe-test-webhook/index.ts';
const checkoutPath = 'supabase/functions/sandbox-cart-checkout/index.ts';
const migrationPath = 'supabase/migrations/20261223050100_sandbox_inventory_lifecycle.sql';
const webhook = await readFile(webhookPath, 'utf8');
const checkout = await readFile(checkoutPath, 'utf8');
const migration = await readFile(migrationPath, 'utf8');
const originalWebhook = execFileSync('git', ['show', `HEAD:${webhookPath}`], { encoding: 'utf8' });

function notificationHelpers(source) {
  const start = source.indexOf('async function confirmSandbox');
  const end = source.indexOf('\nconst out=', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  return source.slice(start, end);
}

function notificationGate(source) {
  const line = source.split('\n').find((entry) => entry.includes('if(updated.length)'));
  assert.ok(line);
  return line.slice(line.indexOf('if(updated.length)'));
}

test('notification helpers and calls remain byte-for-byte unchanged', () => {
  assert.equal(notificationHelpers(webhook), notificationHelpers(originalWebhook));
  assert.equal(
    notificationGate(webhook),
    'if(updated.length){await confirmSandbox(base,h,id);await notifyOwner("TEST ONLY - Paid order","Sandbox payment: $"+(canonical.amount_total/100).toFixed(2)+". "+o.protector_count+" protectors. No real stock deducted.","sandbox-paid-"+id);}',
  );
});

test('notification gate is fed only by first-time successful finalization', () => {
  assert.match(webhook, /const finalized=await finished\.json\(\);/);
  assert.match(webhook, /const updated=finalized===true\?\[\{id\}\]:\[\];/);
  assert.ok(webhook.indexOf('const finalized=') < webhook.indexOf('if(updated.length)'));
  assert.match(webhook, /if\(updated\.length\)\{await confirmSandbox\(base,h,id\);await notifyOwner\(/);
});

test('webhook verifies canonical test-mode sessions and handles paid and release events', () => {
  for (const event of [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.expired',
    'checkout.session.async_payment_failed',
  ]) {
    assert.ok(webhook.includes(`"${event}"`));
  }
  assert.match(webhook, /STRIPE_TEST_SECRET_KEY/);
  assert.match(webhook, /https:\/\/api\.stripe\.com\/v1\/checkout\/sessions\//);
  assert.match(webhook, /rpc\/finish_sandbox_order/);
  assert.match(webhook, /rpc\/release_sandbox_inventory/);
  assert.match(webhook, /canonical\.status==="expired"&&canonical\.payment_status!=="paid"/);
  assert.match(webhook, /canonical\.status==="complete"&&canonical\.payment_status!=="paid"/);
  assert.ok(webhook.indexOf('if(expired||failed)') < webhook.indexOf('rpc/finish_sandbox_order'));
  assert.ok(webhook.indexOf('rpc/finish_sandbox_order') < webhook.indexOf('if(updated.length)'));
});

test('checkout compensates uncertain reservations and releases expired unpaid sessions', () => {
  assert.match(checkout, /catch\{await release\(id,null,"session_create_failed"\);return out\(\{error:"Sandbox reservation requires reconciliation"\},503\);\}/);
  assert.match(checkout, /if\(!reservationCreated\)\{\s*await release\(id,null,"session_create_failed"\);/);
  assert.doesNotMatch(checkout, /sandbox_orders\?id=eq\."\+id\+"&status=eq\.pending".*method:"DELETE"/);
  assert.ok(checkout.indexOf('if(session.status==="expired"') < checkout.indexOf('if(!validAmounts(session,order))'));
});

test('sandbox lifecycle serializes inventory transitions and flags payment after release', () => {
  assert.match(migration, /from public\.sandbox_orders where id=p_order for update/i);
  assert.match(migration, /order by stock_sku/i);
  assert.match(migration, /if o\.status='paid' and o\.inventory_state='deducted' then return false/i);
  assert.match(migration, /if o\.status='expired' and o\.inventory_state='released' then raise exception/i);
  assert.match(migration, /if o\.status<>'pending' or o\.inventory_state<>'reserved' then raise exception/i);
  assert.match(migration, /delete from public\.sandbox_inventory_reservations where order_id=p_order/i);
});

test('sandbox inventory functions never reference live inventory or live-order RPCs', () => {
  assert.doesNotMatch(migration, /public\.(?:products|live_orders|live_stock_holds)\b/i);
  assert.doesNotMatch(migration, /finish_live_order|expire_live_order/i);
});
