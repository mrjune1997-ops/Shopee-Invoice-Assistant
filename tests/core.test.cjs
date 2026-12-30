const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../extension/core.js');
const url = 'https://seller.shopee.cn/api/v4/invoice/cbsc/download_invoice?invoice_id=61305052&format=1';
test('document URLs allow same-origin invoice exports and temporary blobs only', () => {
  assert.equal(C.documentId('/api/v4/invoice/export_itemised_billing?billing_id=123'),'billing_id_123');
  assert.equal(C.documentId('/api/v4/invoice/download_master_invoice?master_invoice_id=41'),'master_invoice_id_41');
  assert.ok(C.documentUrl('blob:https://seller.shopee.cn/12345678-abcd-1234-abcd-123456789012'));
  for (const value of ['https://other.example/api/v4/invoice/download','/api/v4/account/download','/api/v4/invoice/delete','/api/v4/invoice/download?invoice_id=../','javascript:void(0)','blob:https://other.example/12345678-abcd-1234-abcd-123456789012']) assert.equal(C.documentUrl(value), null);
});
test('separates all three document types, including identical file IDs', () => {
  const contexts=['invoice','receipt','billing'].map(kind=>({kind,shopName:'example',month:'2026-11'}));
  assert.deepEqual(contexts.map(c=>C.folder(c).split('/').pop()), ['发票','收据','账单明细']);
  assert.equal(new Set(contexts.map(c=>C.key(c,url))).size,3);
  assert.throws(()=>C.key(contexts[0],'/api/v4/invoice/download'));
});
test('preserves billing filenames and rejects HTML masquerading as a spreadsheet', () => {
  assert.equal(C.documentName('attachment; filename="billing.xlsx"','33','xlsx'),'billing.xlsx');
  assert.equal(C.fileType(new Uint8Array([80,75,3,4]),'application/octet-stream','report.xlsx'),'xlsx');
  assert.equal(C.fileType(new Uint8Array([80,75,3,4]),'application/zip'),'zip');
  assert.equal(C.fileType(new TextEncoder().encode('a,b\n1,2'),'text/csv'),'csv');
  assert.equal(C.fileType(new TextEncoder().encode('<html>login,again</html>'),'text/csv','billing.csv'),'');
});
test('classifies invoice, receipt and itemised billing actions without matching headings or batch controls', () => {
  for (const label of ['Master Invoice', 'Master\u00a0Invoice', 'INVOICE', '下载电子发票', 'Tax Invoice', 'E-Invoice']) assert.equal(C.invoiceActionKind(label), 'invoice');
  for (const label of ['Official Receipt', '电子收据', '電子收據', 'E-Receipt']) assert.equal(C.invoiceActionKind(label), 'receipt');
  for (const label of ['Itemised Billing', 'Itemized Billing', '账单明细']) assert.equal(C.invoiceActionKind(label), 'billing');
  for (const label of ['Download All', 'Grand Total', 'My Tax E-Invoices', 'Invoice Period', 'Invoice MKP', 'Total Amount']) assert.equal(C.invoiceActionKind(label), '');
});
test('keeps existing receipt history but handles an invoice with the same ID separately', () => {
  const shop = { shopName: 'demo.ph' };
  assert.equal(C.key(shop, url), C.key({ ...shop, kind: 'receipt' }, url));
  assert.notEqual(C.key(shop, url), C.key({ ...shop, kind: 'invoice' }, url));
});
test('accepts the screenshot URL and rejects unrelated destinations and IDs', () => {
  assert.equal(C.invoiceUrl(url), url);
  for (const bad of [url.replace('seller.shopee.cn', 'evil.test'), url.replace('61305052', '../other'), 'https://seller.shopee.cn/api/v4/account/download?invoice_id=1', 'javascript:alert(1)']) assert.equal(C.invoiceUrl(bad), null);
  assert(C.isInvoicePage('https://seller.shopee.cn/portal/finance/income/invoice?nsc_shop_id=100000001'));
  assert(!C.isInvoicePage('https://evil.test/portal/finance/income/invoice'));
});
test('preserves original PDF filenames and confines output to a relative folder', () => {
  assert.equal(C.filename('attachment; filename="ABSPEMKP00-00000-261130-0051832.pdf"', '1'), 'ABSPEMKP00-00000-261130-0051832.pdf');
  assert.equal(C.filename("attachment; filename*=UTF-8''%E5%8F%91%E7%A5%A8.pdf", '1'), '发票.pdf');
  assert.equal(C.filename('', '1'), 'invoice_1.pdf');
  assert(!C.sanitize('../../CON<>:*?').includes('/'));
  assert.equal(C.sanitize('CON.pdf'), '_CON.pdf');
  assert.equal(C.folder({ shopId: '100000001', shopName: 'example.th', month: '2026-11' }), 'Shopee发票/example.th_100000001/2026-11');
  assert.throws(() => C.folder({ shopId: '../escape', month: '2026-11' }));
  assert.throws(() => C.folder({ shopId: '1', month: '2026-13' }));
});
test('validates PDF bytes instead of trusting extension or MIME', () => {
  assert(C.isPdf(new TextEncoder().encode('%PDF-1.7\nfixture')));
  assert(!C.isPdf(new TextEncoder().encode('<!doctype html>login %PDF-1.7')));
  assert(!C.isPdf(new TextEncoder().encode('{"error":"expired"}')));
  assert(!C.isPdf(new Uint8Array()));
});
test('supports named shops without a URL ID and separates their download histories', () => {
  const named = { shopId: '', shopName: 'example.th', month: '2026-11' };
  assert.equal(C.folder(named), 'Shopee发票/example.th/2026-11');
  assert.notEqual(C.key(named, url), C.key({ ...named, shopName: 'other.th' }, url));
  assert.equal(C.key({ ...named, shopId: '1' }, url), C.ORIGIN + '|1|61305052');
  assert.throws(() => C.folder({ ...named, shopName: '' }), /填写店铺名称/);
});
test('normalizes months without guessing and quotes CSV with formula neutralization', () => {
  assert.equal(C.normalizeMonth('2026年11月'), '2026-11');
  assert.equal(C.normalizeMonth('2026/1'), '2026-01');
  assert.equal(C.normalizeMonth('2026年13月'), '');
  assert.equal(C.normalizeMonth('2026年11月30日'), '');
  assert.equal(C.csv([['a,b', 'a"b', '=HYPERLINK("bad")']]), '\ufeff"a,b","a""b","\'=HYPERLINK(""bad"")"');
});
