const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function harness() {
  const state = {}; const files = new Map(); let listener; let changed; let id = 0;
  const chrome = {
    runtime: { onMessage: { addListener: fn => listener = fn } },
    storage: { local: { get: async () => structuredClone(state), set: async value => Object.assign(state, structuredClone(value)) } },
    downloads: { search: async query => files.has(query.id) ? [structuredClone(files.get(query.id))] : [], download: async options => { files.set(++id, { id, state: 'in_progress', exists: true, filename: options.filename, options }); return id; }, onChanged: { addListener: fn => changed = fn } }
  };
  const sandbox = vm.createContext({ chrome, URL, TextDecoder, Uint8Array, atob, console, setTimeout: (fn,ms) => setTimeout(fn,ms).unref(), clearTimeout });
  sandbox.importScripts = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension', file), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/background.js'), 'utf8'), sandbox);
  const sender = { tab: { id: 7 }, url: 'https://seller.shopee.cn/portal/finance/income/invoice?nsc_shop_id=1' };
  return { state, files, send: (msg, who = sender) => new Promise(resolve => listener(msg, who, resolve)), change: changed };
}
const context = { shopId: '1', shopName: 'Test', month: '2026-11' };
const url = 'https://seller.shopee.cn/api/v4/invoice/cbsc/download_invoice?invoice_id=55&format=1';
const job = '11111111-1111-1111-1111-111111111111';
const data = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.7\nfixture').toString('base64');
test('startup handshake responds only to an allowed invoice page', async () => {
  const h = harness();
  assert.equal((await h.send({ type: 'PING' })).ok, true);
  assert.equal((await h.send({ type: 'PING' }, { tab: { id: 9 }, url: 'https://evil.test/' })).ok, false);
  assert.equal(h.files.size, 0);
});
test('records success only after browser completion; deleted files are not skipped', async () => {
  const h = harness();
  assert.equal((await h.send({ type: 'HISTORY', context, url })).exists, false);
  assert.equal((await h.send({ type: 'SAVE_PDF', context, url, job, data, filename: 'original.pdf' })).ok, true);
  assert.equal((await h.send({ type: 'HISTORY', context, url })).exists, false);
  assert.equal((await h.send({ type: 'SAVE_PDF', context, url, job, data })).ok, false);
  h.files.get(1).state = 'complete';
  assert.equal((await h.send({ type: 'STATUS', job })).status, 'complete');
  assert.equal((await h.send({ type: 'HISTORY', context, url })).exists, true);
  assert.equal(h.files.get(1).options.saveAs, false);
  assert.equal(h.files.get(1).filename, 'Shopee发票/Test_1/2026-11/original.pdf');
  h.files.get(1).exists = false;
  assert.equal((await h.send({ type: 'HISTORY', context, url })).exists, false);
});
test('rejects HTML masquerading as PDF, unsupported URLs and senders', async () => {
  const h = harness();
  assert.equal((await h.send({ type: 'SAVE_PDF', context, url, job, data: 'data:application/pdf;base64,' + Buffer.from('<html>login</html>').toString('base64') })).ok, false);
  assert.equal((await h.send({ type: 'SAVE_PDF', context, url: 'https://evil.test/pdf', job, data })).ok, false);
  assert.equal((await h.send({ type: 'SAVE_PDF', context, url, job, data }, { tab: { id: 9 }, url: 'https://evil.test/' })).ok, false);
  assert.equal(h.files.size, 0);
});
test('interrupted downloads remain retryable and never become history successes', async () => {
  const h = harness();
  await h.send({ type: 'SAVE_PDF', context, url, job, data });
  h.files.get(1).state = 'interrupted'; h.files.get(1).error = 'USER_CANCELED';
  assert.equal((await h.send({ type: 'STATUS', job })).status, 'failed');
  assert.equal((await h.send({ type: 'HISTORY', context, url })).exists, false);
  assert.equal((await h.send({ type: 'SAVE_PDF', context, url, job, data })).ok, true);
});
test('saves and deduplicates on pages without shop ID, while rejecting ID mismatches', async () => {
  const h = harness();
  const named = { shopId: '', shopName: 'example.th', month: '2026-11' };
  const sender = { tab: { id: 7 }, url: 'https://seller.shopee.cn/portal/finance/income/invoice' };
  assert.equal((await h.send({ type: 'SAVE_PDF', context: named, url, job, data, filename: 'original.pdf' }, sender)).ok, true);
  assert.equal(h.files.get(1).filename, 'Shopee发票/example.th/2026-11/original.pdf');
  h.files.get(1).state = 'complete';
  assert.equal((await h.send({ type: 'STATUS', job }, sender)).status, 'complete');
  assert.equal((await h.send({ type: 'HISTORY', context: named, url }, sender)).exists, true);
  assert.equal((await h.send({ type: 'HISTORY', context: { ...named, shopName: 'other.th' }, url }, sender)).exists, false);
  assert.equal((await h.send({ type: 'HISTORY', context, url }, sender)).ok, false);
  assert.equal((await h.send({ type: 'HISTORY', context: named, url })).ok, false);
});
