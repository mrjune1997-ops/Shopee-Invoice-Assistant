// Same validator in the page bridge, the isolated content script and the worker.
(() => {
  const origin = 'https://seller.shopee.cn';
  function documentUrl(value) {
    if (!value) return null;
    try {
      const u = new URL(value, origin);
      if (u.origin !== origin || u.username || u.password) return null;
      if (u.protocol === 'blob:') return /^blob:https:\/\/seller\.shopee\.cn\/[\da-f-]{36}$/i.test(u.href) ? u.href : null;
      if (u.protocol !== 'https:' || !/^\/api\/v\d+\/[\w/-]+$/i.test(u.pathname)) return null;
      if (!/(?:^|[/_-])(?:e_?invoice|invoice|tax_document|receipt|itemi[sz]ed_billing)(?:[/_-]|$)/i.test(u.pathname)) return null;
      if (!/(?:^|[/_-])(?:download|export)(?:[/_-]|$)/i.test(u.pathname)) return null;
      const ids = u.searchParams.getAll('invoice_id');
      if (ids.length && (ids.length > 1 || !/^[\w-]{1,120}$/.test(ids[0]))) return null;
      return u.href;
    } catch { return null; }
  }
  globalThis.SIEDocumentUrl = documentUrl;
  if (typeof module !== 'undefined' && module.exports) module.exports = documentUrl;
})();
