(function (root) {
  'use strict';
  const ORIGIN = 'https://seller.shopee.cn';
  const documentUrl = root.SIEDocumentUrl || require('./document-url.js');
  const kinds = Object.freeze({ invoice: '发票', receipt: '收据', billing: '账单明细' });
  function category(kind) { return Object.hasOwn(kinds, kind) ? kinds[kind] : ''; }
  function documentId(url) {
    const valid = documentUrl(url);
    if (!valid) return '';
    const params = new URL(valid).searchParams;
    for (const key of ['invoice_id', 'invoiceId', 'master_invoice_id', 'document_id', 'receipt_id', 'billing_id', 'file_id']) {
      const value = params.get(key);
      if (/^[\w-]{1,120}$/.test(value || '')) return key === 'invoice_id' ? value : key + '_' + value;
    }
    return '';
  }
  function isInvoicePage(value) {
    try { const u = new URL(value); return u.origin === ORIGIN && /^\/portal\/finance\/income\/invoice\/?$/.test(u.pathname); } catch { return false; }
  }
  function invoiceUrl(value) {
    try {
      const u = new URL(value, ORIGIN);
      if (u.origin !== ORIGIN || u.username || u.password || !/^\/api\/v\d+\/invoice\/[\w/-]*download[\w/-]*$/i.test(u.pathname)) return null;
      const id = u.searchParams.get('invoice_id');
      return id && /^[a-zA-Z0-9_-]{1,120}$/.test(id) ? u.href : null;
    } catch { return null; }
  }
  // Only match complete action labels. Generic controls need additional row evidence.
  function invoiceActionKind(value) {
    const label = String(value || '').normalize('NFKC').toLowerCase()
      .replace(/[\s\u200b-\u200d\ufeff_-]+/g, '').replace(/發/g, '发').replace(/電/g, '电')
      .replace(/稅/g, '税').replace(/務/g, '务').replace(/據/g, '据').replace(/載/g, '载');
    if (/^(?:下载|download|下载文件|下载文档|下载pdf|downloadpdf|pdf|pdf下载|pdfdownload|下载\(pdf\)|download\(pdf\))$/.test(label)) return 'generic';
    const name = label.replace(/^(?:下载|download)/, '').replace(/(?:\(pdf\)|\.pdf|pdf)$/, '').replace(/(?:下载|download)$/, '');
    if (/^(?:itemi[sz]edbilling|账单明细|费用明细|明细账单)$/.test(name)) return 'billing';
    if (/^(?:电子|正式|官方|电子税务)?收据$/.test(name) || /^(?:e|electronic|official|tax)?receipt$/.test(name)) return 'receipt';
    if (/^(?:电子)?(?:税务|税务电子|增值税|税收)?(?:发票|税票)$/.test(name) ||
        /^(?:master|e|electronic|digital)?(?:tax|vat|sales)?invoice$/.test(name)) return 'invoice';
    return '';
  }
  function sanitize(value, fallback = '未命名', limit = 100) {
    let s = String(value ?? '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/^[.\s]+|[.\s]+$/g, '');
    if (!s) s = fallback;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) s = '_' + s;
    return [...s].slice(0, limit).join('');
  }
  function filename(disposition, id) {
    let value = '';
    const utf = /filename\*\s*=\s*(?:UTF-8)?'[^']*'([^;]+)/i.exec(disposition || '');
    if (utf) { try { value = decodeURIComponent(utf[1].trim().replace(/^"|"$/g, '')); } catch { /* Use plain fallback. */ } }
    if (!value) { const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition || ''); value = plain?.[1] || plain?.[2]?.trim() || ''; }
    value = sanitize(value || ('invoice_' + id), 'invoice_' + id, 140);
    return /\.pdf$/i.test(value) ? value : value + '.pdf';
  }
  function validMonth(value) { return /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(value || ''); }
  function normalizeMonth(value) {
    const m = /^\s*(20\d{2})\s*(?:年|[-/])\s*(\d{1,2})\s*月?\s*$/.exec(value || '');
    const result = m ? m[1] + '-' + m[2].padStart(2, '0') : '';
    return validMonth(result) ? result : '';
  }
  function shopScope(context) {
    if (context?.shopId) {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(context.shopId)) throw new Error('店铺 ID 格式无效，请重新识别页面。');
      return context.shopId;
    }
    const name = String(context?.shopName || '').trim();
    if (!name || name.length > 100) throw new Error('页面未提供店铺 ID，请填写店铺名称后重试。');
    return 'name:' + encodeURIComponent(name);
  }
  function folder(context) {
    if (!context || !validMonth(context.month)) throw new Error('归档月份无效，请重新选择月份。');
    shopScope(context);
    const name = sanitize(context.shopName || '店铺', '店铺', 60);
    const subfolder = category(context.kind);
    return 'Shopee发票/' + name + (context.shopId ? '_' + context.shopId : '') + '/' + context.month + (subfolder ? '/' + subfolder : '');
  }
  function key(context, url) {
    const valid = documentUrl(url);
    const id = documentId(valid) || (/^[a-f0-9]{64}$/.test(context.digest || '') ? 'file:' + context.month + ':' + context.digest : '');
    if (!valid || !id) throw new Error('无法确定单据下载标识。');
    // v0.1.2 only saved receipts. Keep their keys, even if a new invoice shares the same ID.
    return ORIGIN + '|' + shopScope(context) + '|' + id + (context.kind === 'invoice' ? '|invoice' : context.kind === 'billing' ? '|billing' : '');
  }
  function isPdf(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const head = new TextDecoder('latin1').decode(data.slice(0, 1024));
    if (/^\s*(?:<!doctype\s+html|<html|[\[{])/i.test(head)) return false;
    return /^%PDF-\d\.\d/.test(head.replace(/^\u00ef\u00bb\u00bf/, '').trimStart());
  }
  function csvCell(value) {
    let text = String(value ?? '');
    if (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function csv(rows) { return '\ufeff' + rows.map(row => row.map(csvCell).join(',')).join('\r\n'); }
  function fileType(head, mime, name = '') {
    if (isPdf(head)) return 'pdf';
    if (head[0] === 80 && head[1] === 75 && head[2] === 3 && head[3] === 4) {
      return /\.xlsx$/i.test(name) || /spreadsheetml/i.test(mime) ? 'xlsx' : 'zip';
    }
    if ([208,207,17,224,161,177,26,225].every((val, i) => head[i] === val)) return 'xls';
    const text = new TextDecoder().decode(head).trimStart();
    if ((/^(?:text|application)\/csv(?:;|$)/i.test(mime) || /\.csv$/i.test(name)) && !/^[<{\[]/.test(text) && /[,;\t]/.test(text) && !text.includes('\0')) return 'csv';
    return '';
  }
  function documentName(disposition, fallback, type) {
    const name = filename(disposition, fallback).replace(/\.pdf$/i, '');
    return sanitize(name.replace(/\.(?:csv|xlsx?|zip|pdf)$/i, ''), 'document', 135) + '.' + type;
  }
  const api = { ORIGIN, isInvoicePage, invoiceUrl, documentUrl, documentId, category, fileType, documentName, invoiceActionKind, sanitize, filename, validMonth, normalizeMonth, folder, key, isPdf, csv };
  root.SIECore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
