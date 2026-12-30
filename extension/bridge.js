// Only arm the bridge for one explicit click from the invoice panel.
(() => {
  'use strict';
  if (window.__sieBridgeInstalled) return;
  window.__sieBridgeInstalled = true;
  const valid = window.SIEDocumentUrl;
  delete window.SIEDocumentUrl;
  const originalOpen = window.open;
  let pending = null;
  function finish(result) {
    if (!pending) return;
    const { id, timer } = pending;
    clearTimeout(timer);
    pending = null;
    window.postMessage({ source: 'SIE_BRIDGE', id, ...result }, location.origin);
  }
  function capture(url, name) {
    if (!url.startsWith('blob:')) { finish({url, name}); return; }
    // Hold a separate reference before a site's temporary download link is revoked.
    const current = pending;
    fetch(url).then(async response => {
      if (Number(response.headers.get('content-length')) > 20 * 1024 * 1024) throw Error();
      const blob = await response.blob();
      if (pending !== current) return;
      const copy = URL.createObjectURL(blob);
      finish({url:copy, name});
      setTimeout(() => URL.revokeObjectURL(copy), 90000);
    }).catch(() => { if (pending === current) finish({error:'网页临时文件读取失败，请重新尝试。'}); });
  }
  function address(value) {
    try { return new URL(String(value), document.baseURI); } catch { return null; }
  }
  window.open = function (value, ...args) {
    if (!pending) return Reflect.apply(originalOpen, this, arguments);
    const blank = value == null || !String(value).trim() || /^about:blank(?:#.*)?$/i.test(value);
    const u = blank ? null : address(value);
    const match = valid(u?.href);
    if (match) { capture(match); return null; }
    if (!blank && (u?.protocol !== 'https:' || u.username || u.password)) {
      finish({error:'不支持此链接类型，请手动核对。'}); return null;
    }
    // The real WindowProxy must reach the site for async navigation of an empty tab.
    const opened = Reflect.apply(originalOpen, this, arguments);
    finish({native: blank ? 'blank' : 'window', target:u?.href, opened:!!opened});
    return opened;
  };
  document.addEventListener('click', event => {
    if (!pending || event.isTrusted) return;
    const a = event.target.closest?.('a[href]');
    if (!a || /^(?:#|javascript:(?:void\(0\))?;?)?$/i.test(a.getAttribute('href').trim())) return;
    const match = valid(a.href);
    if (match) { event.preventDefault(); event.stopImmediatePropagation(); capture(match, a.download); return; }
    const u = address(a.href);
    if (u?.protocol !== 'https:' || u.username || u.password) {
      event.preventDefault(); finish({error:'不支持此链接类型，请手动核对。'}); return;
    }
    const target = a.getAttribute('target');
    if (!a.hasAttribute('download')) {
      a.target = '_blank';
      setTimeout(() => target === null ? a.removeAttribute('target') : a.setAttribute('target',target), 0);
    }
    finish({native:'anchor', target:u.href});
  }, true);
  window.addEventListener('message', event => {
    const msg = event.data;
    if (event.source !== window || event.origin !== location.origin || msg?.source !== 'SIE_CONTENT' || !['PING','CAPTURE','CANCEL'].includes(msg.type)) return;
    if (!/^[a-f0-9-]{36}$/.test(msg.id || '')) return;
    if (msg.type === 'PING') {
      window.postMessage({source:'SIE_BRIDGE',type:'PONG',id:msg.id},location.origin);
      return;
    }
    if (msg.type === 'CANCEL') { if (pending?.id === msg.id) finish({error:'已停止'}); return; }
    if (pending) return;
    const element = document.querySelector('[data-sie-capture="' + msg.id + '"]');
    if (!element || !/^\/portal\/finance\/income\/invoice\/?$/.test(location.pathname)) return;
    pending = { id:msg.id, timer:setTimeout(() => finish({native:'unobserved'}), 8000) };
    try { element.click(); } catch { finish({error:'网页按钮点击失败，请手动核对。'}); }
  });
})();
