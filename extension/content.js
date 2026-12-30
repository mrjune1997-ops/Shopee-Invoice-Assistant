(() => {
  'use strict';
  if (globalThis.__sieContentInstalled) return;
  globalThis.__sieContentInstalled = true;
  const C = globalThis.SIECore;
  const VERSION = chrome.runtime.getManifest().version;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
  let host, ui, running = false, stopped = false, aborter = null, records = [], runContext = null;
  let coverage = '尚未运行';
  let lastAction = null, lastError = '', cancelCapture = null;
  function select(id) { return ui.getElementById(id); }
  function log(text) { select('log').textContent = text; }
  function errorText(error) {
    return String(error?.message || error || '未知错误').replace(/https?:\/\/[^\s<>"']+/gi, '[地址]').slice(0, 500);
  }
  async function message(data) {
    let response, timer;
    try {
      response = await Promise.race([
        chrome.runtime.sendMessage(data),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 8000); })
      ]);
    } catch (error) {
      throw new Error(error.message === 'timeout' ? '插件后台响应超时，请在扩展管理页重新加载插件，再刷新发票页面。' : '插件已更新或连接中断，请刷新发票页面。');
    } finally { clearTimeout(timer); }
    if (!response?.ok) throw new Error(response?.error || '插件后台未响应，请刷新页面。');
    return response;
  }
  function checkBridge() {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const finish = error => { clearTimeout(timer); window.removeEventListener('message', listener); error ? reject(new Error(error)) : resolve(); };
      const listener = event => {
        if (event.source === window && event.origin === location.origin && event.data?.source === 'SIE_BRIDGE' && event.data.id === id && event.data.type === 'PONG') finish();
      };
      const timer = setTimeout(() => finish('页面下载连接未就绪。请重新加载扩展并刷新发票页面后重试。'), 2500);
      window.addEventListener('message', listener);
      window.postMessage({ source: 'SIE_CONTENT', type: 'PING', id }, location.origin);
    });
  }
  const ROW = 'tr,[role="row"],.shopee-table__row,.eds-table__row,.ant-table-row';
  const CELL = 'td,[role="cell"],[role="gridcell"],.shopee-table__cell,.eds-table__cell,.ant-table-cell';
  const CONTROL = 'a,button,[role="button"],[role="link"],[onclick]';
  const DATE = /20\d{2}\s*(?:年|[-/.])\s*\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}/;
  function rowFor(action) {
    const known = action.closest(ROW);
    if (known) return known;
    let parent = action.parentElement;
    for (let i = 0; parent && parent !== document.body && i < 7; i++, parent = parent.parentElement) {
      const text = clean(parent.innerText);
      if (text.length < 1800 && DATE.test(text) && !parent.querySelector(ROW)) return parent;
    }
    return null;
  }
  function findActions() {
    const actions = new Map(), ids = new Set();
    for (const el of document.querySelectorAll(CONTROL + ',span,[title],[aria-label],div[class*="link"],div[class*="download"],td div,[role="cell"] div,.eds-table__cell div,.shopee-table__cell div')) {
      if (el.matches('div') && el.childElementCount && !el.matches(CONTROL)) continue;
      const direct = el.matches('a[href]') && C.documentUrl(el.href);
      const kind = [el.textContent, el.getAttribute('aria-label'), el.title]
        .filter(label => label && label.length < 100).map(C.invoiceActionKind).find(Boolean) || (direct && 'invoice');
      if (!kind || !visible(el)) continue;
      const action = el.closest(CONTROL) || el;
      if (actions.has(action) || action.closest('thead,th,[role="columnheader"],[aria-hidden="true"],[aria-disabled="true"],:disabled,[inert]')) continue;
      if (!action.matches(CONTROL) && action.querySelector(CONTROL)) continue;
      const href = action.getAttribute('href');
      const url = direct || (href && C.documentUrl(action.href));
      const type = kind === 'generic' ? 'invoice' : kind;
      const row = rowFor(action);
      const unsupported = !!href && !url && !/^(?:#|javascript:(?:void\(0\))?;?)$/i.test(href.trim());
      if (url) {
        const id = type + '|' + (C.documentId(url) || url);
        if (ids.has(id)) continue;
        ids.add(id);
      } else {
        if (unsupported && kind === 'generic') continue;
        if (!row) continue;
        const cells = row.querySelectorAll(CELL);
        // Plain spans also occur in the invoice name/type columns.
        if (cells.length > 1 && !cells[cells.length - 1].contains(action)) continue;
        if (kind === 'generic') {
          const text = clean(row.innerText);
          if (!DATE.test(text) && !/发票|收据|發票|收據|invoice|receipt/i.test(text)) continue;
        }
      }
      actions.set(action, { element: action, kind: type, row: row || action.parentElement });
    }
    // Keep the actual clickable element when its label is wrapped in several spans.
    for (const action of actions.keys()) {
      for (let parent = action.parentElement; parent && !parent.matches(ROW); parent = parent.parentElement) {
        if (actions.has(parent)) { actions.delete(action); break; }
      }
    }
    return [...actions.values()];
  }
  function columnsFor(row, cells, text) {
    const table = row?.closest('table,[role="table"],[role="grid"],.eds-table,.shopee-table');
    const headers = [...(table?.querySelectorAll('thead th,[role="columnheader"],.eds-table__header-cell,.shopee-table__header-cell') || [])];
    const column = headers.findIndex(el => /^(?:总支付金额|总金额|金额|total amount|amount)$/i.test(clean(el.innerText)));
    const period = headers.findIndex(el => /^(?:invoice period|发票期间|账期)$/i.test(clean(el.innerText)));
    // Some fixed-header tables render their headings in a different table.
    const money = /-?\s*(?:RM|[₫đ₱฿¥￥$€])\s*[-\d][\d,.]*/i;
    return { amount: cells[column] || cells.find(cell => money.test(cell)) || clean(text.match(money)?.[0]), period: cells[period] || '' };
  }
  function scan() {
    const actions = findActions();
    showCount(actions);
    return actions.map(({ element, kind, row }, index) => {
      const text = clean(row?.innerText);
      const cells = [...(row?.querySelectorAll(CELL) || [])].map(el => clean(el.innerText));
      const dates = [...text.matchAll(/(20\d{2})\s*(?:年|[-/])\s*(\d{1,2})\s*(?:月|[-/])\s*(\d{1,2})\s*日?/g)];
      const last = dates.at(-1);
      const date = last ? last[1] + '-' + last[2].padStart(2, '0') + '-' + last[3].padStart(2, '0') : '';
      const href = element.closest('a[href]')?.href;
      return { element, kind, index, text, title: cells[0] || text.slice(0, 100), ...columnsFor(row, cells, text), date, url: C.documentUrl(href) || '', status: '待下载', error: '', filename: '' };
    });
  }
  function detectMonth() {
    const values = [...document.querySelectorAll('input,select,.shopee-select__selected-label,.eds-select__selected-label,[class*="selected-label"]')].filter(visible).map(el => el.value || el.innerText);
    for (const value of values) { const month = C.normalizeMonth(clean(value)); if (month) return month; }
    const candidates = [...document.querySelectorAll('span,div')].filter(el => el.childElementCount <= 1 && visible(el)).map(el => C.normalizeMonth(clean(el.innerText))).filter(Boolean);
    return new Set(candidates).size === 1 ? candidates[0] : '';
  }
  function detectShop() {
    const labels = [...document.querySelectorAll('label,span,div')].filter(el => el.childElementCount === 0 && /^(?:当前店铺|當前店鋪|current shop)\s*[:：]?$/i.test(clean(el.textContent)) && visible(el));
    const shopName = value => {
      const name = clean(value).replace(/^.*?\s+\/\s+/, '');
      return name.length <= 100 && !C.normalizeMonth(name) && !DATE.test(name) ? name : '';
    };
    for (const label of labels) {
      let parent = label.parentElement;
      for (let i = 0; parent && i < 3; i++, parent = parent.parentElement) {
        const input = [...parent.querySelectorAll('input,[class*="selected-label"]')].find(el => visible(el) && shopName(el.value || el.innerText));
        if (input) return shopName(input.value || input.innerText);
        const text = shopName(clean(parent.innerText).replace(clean(label.textContent), ''));
        if (text && !parent.querySelector(ROW)) return text;
      }
    }
    return '';
  }
  function context() {
    const shopId = new URL(location.href).searchParams.get('nsc_shop_id') || '';
    const result = { shopId, shopName: select('shop').value.trim(), month: select('month').value, pageShopName: detectShop() };
    C.folder(result);
    return result;
  }
  function assertContext(expected) {
    if (!C.isInvoicePage(location.href) || (new URL(location.href).searchParams.get('nsc_shop_id') || '') !== expected.shopId) throw new Error('店铺或页面已切换，任务已停止。');
    if (expected.pageShopName !== undefined && detectShop() !== expected.pageShopName) throw new Error('页面当前店铺已变化，任务已停止。请重新识别后再下载。');
    const month = detectMonth();
    if (month && month !== expected.month) throw new Error('页面月份与归档月份不一致。请先在 Shopee 页面选择对应月份，再重新识别。');
  }
  function validateRows(rows, expected) {
    assertContext(expected);
    const wrong = rows.find(row => row.date && !row.date.startsWith(expected.month));
    if (wrong) throw new Error('识别到其他月份的发票日期（' + wrong.date + '），已停止。请检查页面月份。');
  }
  let observed = null, refreshTimer;
  function pageState() {
    return { id: new URL(location.href).searchParams.get('nsc_shop_id') || '', shop: detectShop(), month: detectMonth() };
  }
  function showCount(actions) {
    const counts = { invoice: 0, receipt: 0, billing: 0 };
    for (const action of actions) counts[action.kind]++;
    const count = actions.length;
    select('detected').textContent = '当前页识别到 ' + count + ' 份文件';
    select('breakdown').textContent = '发票 ' + counts.invoice + ' 份 · 收据 ' + counts.receipt + ' 份 · 明细 ' + counts.billing + ' 份';
    return count;
  }
  function refresh(manual = false, page = pageState()) {
    if (running || !ui || !C.isInvoicePage(location.href)) return;
    const switched = observed && (observed.id !== page.id || observed.shop !== page.shop);
    if (switched) {
      records = []; runContext = null; lastAction = null; lastError = '';
      coverage = '店铺已变化，请核对新店铺和月份';
      update();
    }
    // Preserve manual edits on unrelated page updates, never inherit them from another shop.
    if (!observed || switched || (manual && page.shop)) select('shop').value = page.shop;
    if (!observed || switched || page.month !== observed.month || (manual && page.month)) select('month').value = page.month;
    const count = showCount(findActions());
    if (manual || !observed || switched || (!lastAction && count !== observed.count)) {
      log(count ? '请核对店铺、月份和数量，建议先试下载 1 张。批量处理请从第 1 页开始。' : '暂未识别到可下载的发票或收据。列表更新后会自动重扫，仍为 0 可导出诊断。');
    }
    observed = { ...page, count };
  }
  function scheduleRefresh() {
    if (running || !ui || refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!running && ui) refresh();
    }, 300);
  }
  const observer = new MutationObserver(scheduleRefresh);
  function update() {
    const counts = { success: 0, skip: 0, failed: 0, pending: 0 };
    records.forEach(row => { if (row.status === '成功') counts.success++; if (row.status === '跳过') counts.skip++; if (row.status === '失败') counts.failed++; if (row.status === '待核对') counts.pending++; });
    const done = counts.success + counts.skip + counts.failed + counts.pending;
    select('progress').textContent = '已处理 ' + done + ' / ' + records.length + '　成功 ' + counts.success + '　跳过 ' + counts.skip + '　失败 ' + counts.failed + (counts.pending ? '　待核对 ' + counts.pending : '');
    select('scope').textContent = coverage;
    for (const id of ['scan', 'test', 'start', 'shop', 'month', 'autonext', 'skip']) select(id).disabled = running;
    select('retry').disabled = running || !counts.failed;
    select('report').disabled = running || !records.length;
    select('stop').disabled = !running;
    select('bar').value = records.length ? done / records.length : 0;
  }
  function capture(row) {
    if (row.url) return Promise.resolve({url:row.url, name:row.element?.download});
    if (!row.element?.isConnected) return Promise.reject(new Error('该发票所在页已离开，回到该页重新运行即可重试。'));
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      row.element.setAttribute('data-sie-capture', id);
      const finish = (error, result) => { cancelCapture = null; clearTimeout(timer); window.removeEventListener('message', listener); row.element.removeAttribute('data-sie-capture'); error ? reject(new Error(error)) : resolve(result); };
      cancelCapture = () => { window.postMessage({source:'SIE_CONTENT',type:'CANCEL',id},location.origin); finish('已停止'); };
      const listener = event => {
        if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'SIE_BRIDGE' || event.data.id !== id) return;
        const url = C.documentUrl(event.data.url);
        if (event.data.native) { finish(null, event.data); return; }
        finish(url ? null : event.data.error || '未识别到支持的下载地址。', {url,name:event.data.name});
      };
      const timer = setTimeout(() => finish('下载地址捕获超时。安装后需刷新页面；仍失败可导出诊断。'), 12000);
      window.addEventListener('message', listener);
      window.postMessage({ source: 'SIE_CONTENT', type: 'CAPTURE', id }, location.origin);
    });
  }
  async function fileData(url, name, context) {
    aborter = new AbortController();
    const timer = setTimeout(() => aborter?.abort(), 60000);
    try {
      const response = await fetch(url, { credentials: 'include', redirect: 'manual', signal: aborter.signal, cache: 'no-store' });
      if (response.type === 'opaqueredirect') return {redirect:true};
      if (!response.ok) throw new Error('服务器返回 HTTP ' + response.status + '；请检查登录状态或稍后重试。');
      if (Number(response.headers.get('content-length')) > 20 * 1024 * 1024) throw new Error('单份文件超过 20 MB，建议手动下载。');
      // Stream with a hard cap rather than trusting Content-Length.
      const reader = response.body.getReader();
      const chunks = []; let size = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 20 * 1024 * 1024) { await reader.cancel(); throw new Error('单份文件超过 20 MB，建议手动下载。'); }
        chunks.push(part.value);
      }
      const blob = new Blob(chunks);
      const disposition = response.headers.get('content-disposition') || (name ? 'filename="'+String(name).replace(/"/g,'')+'"' : '');
      const original = C.filename(disposition, 'document').replace(/\.pdf$/i,'');
      const fileType = C.fileType(new Uint8Array(await blob.slice(0,1024).arrayBuffer()), response.headers.get('content-type'), original);
      if (!fileType) throw new Error('返回内容不是支持的文件，可能是空响应、登录页或错误信息。');
      if (!C.documentId(url)) {
        const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        context.digest = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
      }
      const mime = fileType === 'pdf' ? 'application/pdf' : fileType === 'csv' ? 'text/csv' : 'application/octet-stream';
      const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('读取文件失败。')); reader.readAsDataURL(blob.slice(0,blob.size,mime)); });
      return { data, fileType, filename: C.documentName(disposition, C.documentId(url) || context.digest.slice(0,16), fileType) };
    } finally { clearTimeout(timer); aborter = null; }
  }
  async function openDocument(row, context, redirect = false) {
    if (!redirect && row.url) return capture(row);
    const job = crypto.randomUUID();
    const native = (action, target) => message({type:'NATIVE', job, action, context, target});
    await native('arm');
    try {
      assertContext(context);
      if (stopped) return null;
      let result;
      if (redirect) {
        const a = document.createElement('a');
        a.href = row.url; a.target = '_blank'; a.rel = 'noopener';
        a.click();
        result = {native:'redirect', target:row.url};
      } else result = await capture(row);
      if (!result.native) return result;
      row.method = ['window','blank','anchor','unobserved','redirect'].includes(result.native) ? result.native : 'unknown';
      if (result.target) {
        let status = await native('match', result.target);
        for (let n=0; status.status === 'waiting' && n<14 && !stopped; n++) {
          await sleep(300);
          status = await native('status');
        }
        if (status.status === 'complete') { row.status = '成功'; row.filename = status.filename; return null; }
        if (status.status === 'interrupted') throw new Error('浏览器下载中断。');
      }
      row.status = '待核对';
      row.error = (row.method === 'blank' ? '网页先打开空白窗口。' : '已点击网页按钮。') + '未确认文件保存，请检查浏览器下载记录和弹窗。';
      return null;
    } finally { await native('end').catch(() => {}); }
  }
  async function processRow(row, expected, seenInvoices) {
    try {
      assertContext(expected);
      row.status = '处理中'; row.error = '';
      log('正在处理' + C.category(row.kind) + ' ' + (row.date || '') + ' ' + row.title.slice(0, 60)); update();
      const context = { ...expected, kind: row.kind };
      const result = await openDocument(row, context);
      if (!result) { if (row.status === '处理中') row.status = '待下载'; return; }
      row.url = result.url;
      row.method = row.url.startsWith('blob:') ? 'blob' : 'api';
      if (stopped) { row.status = '待下载'; return; }
      assertContext(expected);
      const file = C.documentId(row.url) ? null : await fileData(row.url, result.name, context);
      if (file?.redirect) { await openDocument(row, context, true); return; }
      const key = C.key(context, row.url);
      if (seenInvoices.has(key)) { row.status = '跳过'; row.error = '本次任务内重复项'; return; }
      if (select('skip').checked) {
        const history = await message({ type: 'HISTORY', context, url: row.url });
        if (history.exists) { row.status = '跳过'; row.filename = history.filename; return; }
      }
      if (stopped) { row.status = '待下载'; return; }
      assertContext(expected);
      const documentFile = file || await fileData(row.url, result.name, context);
      if (documentFile.redirect) { await openDocument(row, context, true); return; }
      if (stopped) { row.status = '待下载'; return; }
      assertContext(expected);
      const job = crypto.randomUUID();
      await message({ type: 'SAVE_PDF', context, url: row.url, job, ...documentFile });
      const deadline = Date.now() + 10 * 60 * 1000;
      while (Date.now() < deadline) {
        const status = await message({ type: 'STATUS', job });
        if (status.status === 'complete') { seenInvoices.add(key); row.status = '成功'; row.filename = status.filename; return; }
        if (status.status !== 'in_progress') throw new Error(status.error || '下载任务丢失，请检查浏览器下载记录。');
        log('等待浏览器保存文件；如出现保存提示，请完成保存。停止操作会在这份文件结束后生效。');
        await sleep(1000);
      }
      throw new Error('等待保存超时，请先检查浏览器下载记录，再重试。');
    } catch (error) {
      if (stopped && (error.name === 'AbortError' || error.message === '已停止')) { row.status = '待下载'; return; }
      row.status = '失败'; row.error = error.name === 'AbortError' ? '请求超时，请稍后重试。' : errorText(error);
      if (row.url.startsWith('blob:') || !row.element?.closest('a[href]')) row.url = '';
      lastError = row.error;
      if (/HTTP (?:401|403|429)|店铺已|当前店铺已变化|店铺或页面|月份与归档|插件后台|插件已更新|正在下载，请等待|等待保存超时/.test(lastError)) stopped = true;
      log((stopped ? '已暂停：' : '该项失败：') + row.error);
    } finally { if (stopped && row.status === '处理中') row.status = '待下载'; update(); }
  }
  function pagination() {
    const roots = [...document.querySelectorAll('.shopee-pagination,.eds-pagination,[class*="pagination"],[class*="Pagination"],nav[aria-label*="分页"],nav[aria-label*="pagination"]')].filter(visible);
    const root = roots.find(el => /下一页|next/i.test(el.innerText + ' ' + el.outerHTML)) || roots[0];
    const selectors = '.shopee-pager__button-next,.shopee-pagination__next,.eds-pager__button-next,[aria-label="Next"],[aria-label="Next page"],[aria-label="下一页"],[title="下一页"],button[class*="next"],li[class*="next"]';
    let next = [...document.querySelectorAll(selectors)].find(visible);
    if (!next && root) next = [...root.querySelectorAll('button,a,li,[role="button"]')].find(el => visible(el) && /^(下一页|Next|›|»|>)$/i.test(clean(el.innerText)));
    const disabled = el => el.disabled || el.getAttribute('aria-disabled') === 'true' || /(?:^|[\s_-])disabled(?:$|[\s_-])/.test(el.className?.baseVal ?? el.className ?? '') || !!el.closest('[aria-disabled="true"]');
    const active = root?.querySelector('[aria-current="page"],.shopee-pager__page.active,.shopee-pager__page--active,[class*="page"][class*="active"]');
    return { next: next && !disabled(next) ? next : null, end: !!next && disabled(next), current: Number(clean(active?.innerText)) || null, found: !!root || !!next };
  }
  function fingerprint(rows) { return rows.map(row => row.kind + '|' + row.text + '|' + row.url).join('\n'); }
  function isLoading() {
    return [...document.querySelectorAll('[aria-busy="true"],.shopee-loading-mask,.eds-loading-mask')].some(visible);
  }
  async function advance(next, previous, expected) {
    assertContext(expected);
    next.click();
    let stable = '', stableCount = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (stopped) return [];
      assertContext(expected);
      const rows = scan(); const signature = fingerprint(rows);
      if (!isLoading() && rows.length && signature !== previous) { stableCount = signature === stable ? stableCount + 1 : 1; stable = signature; if (stableCount >= 3) return rows; }
      else stableCount = 0;
    }
    throw new Error('翻页后未确认列表更新，已停止。请手动检查当前页后继续。');
  }
  async function run(mode) {
    if (running) return;
    const page = pageState();
    if (observed && (page.id !== observed.id || page.shop !== observed.shop)) {
      refresh(false, page);
      log('店铺刚刚切换，请等待列表加载完成，核对店铺后再下载。');
      return;
    }
    running = true; stopped = false; lastError = '';
    lastAction = { action: mode, time: new Date().toISOString() };
    coverage = '正在启动：' + (mode === 'test' ? '试下载 1 张' : mode === 'retry' ? '重试失败' : '批量下载');
    update(); log('已收到点击，正在检查店铺、月份和插件连接…');
    let expected, initial;
    try {
      if (isLoading()) throw new Error('发票列表正在加载，请稍后再下载。');
      expected = mode === 'retry' ? runContext : context();
      if (!expected) throw new Error('请先运行一次下载。');
      initial = mode === 'retry' ? records.filter(row => row.status === '失败') : scan();
      if (!initial.length) throw new Error('没有可处理的发票，请重新识别页面。');
      validateRows(initial, expected);
      if (mode === 'all' && select('autonext').checked && pagination().current > 1) throw new Error('请先返回列表第 1 页，再下载整月。');
      await message({ type: 'PING' });
      if (initial.some(row => !row.url)) await checkBridge();
    } catch (error) {
      lastError = errorText(error); coverage = '未启动：' + lastError;
      running = false; update(); log(lastError); return;
    }
    if (stopped) { coverage = '已取消启动'; running = false; update(); return; }
    runContext = { ...expected };
    if (mode !== 'retry') records = [];
    coverage = mode === 'test' ? '试下载：仅处理 1 张' : mode === 'retry' ? '重试上次失败项' : '处理中：从当前页开始';
    update();
    try {
      let rows = mode === 'test' ? initial.slice(0, 1) : initial;
      const seenPages = new Set(); const seenInvoices = new Set(); let pageCount = 0;
      while (rows.length && !stopped) {
        validateRows(rows, expected);
        const signature = fingerprint(rows);
        if (seenPages.has(signature)) throw new Error('检测到重复页面，已停止，避免循环翻页。');
        seenPages.add(signature); pageCount++;
        if (mode !== 'retry') { records.push(...rows); update(); }
        for (const row of rows) {
          if (stopped) break;
          assertContext(expected);
          await processRow(row, expected, seenInvoices);
          if (!stopped) await sleep(1000);
        }
        if (stopped) { coverage = '已暂停；尚未处理的发票需要继续下载'; break; }
        if (mode !== 'all' || !select('autonext').checked) { coverage = mode === 'test' ? '试下载结束：仅 1 张' : '仅处理当前页／本次重试项，未检查整月'; break; }
        const paging = pagination();
        if (paging.end) { coverage = '已处理 ' + pageCount + ' 页，并识别到末页；请与页面总数核对'; break; }
        if (!paging.next) { coverage = '已处理 ' + pageCount + ' 页；未识别到下一页，无法确认是否覆盖整月'; break; }
        if (pageCount >= 200) throw new Error('已到 200 页上限，请核对后分批处理。');
        log('正在翻到下一页…');
        rows = await advance(paging.next, signature, expected);
      }
      if (stopped) coverage = '已暂停；请检查失败原因／未处理项后继续';
      if (!stopped) log(records.some(item => item.status === '待核对' || item.status === '失败')
        ? '本次处理结束。请导出清单，检查失败项和待核对项。待核对项请先查看浏览器下载记录，避免重复下载。'
        : '本次处理结束。请核对数量；点击“导出清单”保存处理结果。');
    } catch (error) { lastError = errorText(error); coverage = '未完成：' + lastError; log(lastError); }
    finally { running = false; update(); scheduleRefresh(); }
  }
  async function report() {
    try {
      const rows = [['店铺', '店铺ID', '归档月份', '发票日期或账期', '发票名称', '文件类型', '金额（页面原值）', '发票ID', '结果', '文件路径', '说明', '处理范围']];
      records.forEach(row => rows.push([runContext.shopName, runContext.shopId, runContext.month, row.period || row.date, row.title, C.category(row.kind), row.amount, C.documentId(row.url), row.status, row.filename, row.error, coverage]));
      await message({ type: 'REPORT', context: runContext, csv: C.csv(rows) });
      log('清单已提交下载，位于对应月份文件夹。');
    } catch (error) { log(error.message); }
  }
  function diagnostic() {
    const rows = scan();
    const data = { version: VERSION, time: new Date().toISOString(), path: location.pathname, actions: rows.length, results: records.slice(-100).map(r => ({ kind:r.kind, method:r.method || '', status:r.status })), counts: select('breakdown').textContent, visibleRows: [...document.querySelectorAll(ROW)].filter(row => visible(row) && row.querySelector(CELL)).length, monthDetected: detectMonth(), startup: { lastAction, lastError, running, coverage, hasShopId: !!new URL(location.href).searchParams.get('nsc_shop_id'), runtimeConnected: !!chrome.runtime?.id }, pagination: { ...pagination(), next: !!pagination().next }, sample: rows.slice(0, 2).map(row => ({ tag: row.element.tagName, classes: row.element.className, hasHref: !!row.element.closest('a[href]'), rowTag: rowFor(row.element)?.tagName, rowClasses: rowFor(row.element)?.className, children: [...(rowFor(row.element)?.children || [])].map(el => ({ tag: el.tagName, classes: el.className })) })) };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = 'Shopee插件诊断.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    log('诊断已导出：包含页面结构、月份和启动状态，不含 Cookie、下载链接、金额或发票内容。');
  }
  function mount() {
    if (host || !C.isInvoicePage(location.href) || !document.body) return;
    host = document.createElement('div'); host.id = 'sie-extension-root';
    ui = host.attachShadow({ mode: 'open' });
    ui.innerHTML = '<style>:host{all:initial;position:fixed;right:22px;bottom:22px;z-index:2147483600;color:#1f2937;font:13px/1.6 "Microsoft YaHei",sans-serif}*{box-sizing:border-box}.panel{width:355px;background:#fff;border:1px solid #f0d8d0;border-radius:14px;box-shadow:0 12px 48px #0003;overflow:hidden}header{background:#fff6f2;padding:13px 16px;display:flex;align-items:center;justify-content:space-between}strong{font-size:15px;color:#c94422}.body{padding:14px 16px}.hint{font-size:12px;color:#6b7280;margin:0 0 10px}label{display:block;margin:7px 0}input[type=text],input[type=month]{width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font:inherit;background:white;color:#111827}button{font:inherit;cursor:pointer;border:1px solid #d5d9df;border-radius:6px;background:#fff;color:#374151;padding:6px 9px}button:hover{background:#f7f7f7}button:disabled{opacity:.45;cursor:default}.primary{background:#ee4d2d;color:white;border-color:#ee4d2d}.primary:hover{background:#d94528}.buttons{display:flex;gap:7px;margin-top:10px;flex-wrap:wrap}.check{font-size:12px}input[type=checkbox]{accent-color:#ee4d2d;vertical-align:middle}#detected{font-weight:bold;margin-top:8px}#breakdown{color:#525c6c;font-size:12px}.panel{max-height:calc(100vh - 44px);overflow-y:auto}progress{width:100%;height:7px;accent-color:#ee4d2d}#progress,#scope{font-size:12px;margin-top:5px}#scope{color:#9a4e18}#log{white-space:pre-wrap;overflow-wrap:anywhere;background:#f7f8fa;padding:9px;border-radius:6px;min-height:60px;margin:9px 0;font-size:12px;max-height:130px;overflow:auto}#collapse{padding:0 7px;border:0;background:none}a{color:#d94528}.hidden{display:none}</style><section class="panel"><header><strong>Shopee 发票助手 · 试用版</strong><button id="collapse" title="收起面板">收起</button></header><div class="body" id="body"><p class="hint">默认下载发票、收据和账单明细。请从第 1 页开始，任务中勿切换店铺或月份。</p><label>店铺名称（用于文件夹）<input id="shop" type="text" maxlength="60" placeholder="请填写当前店铺名称"></label><label>归档月份<input id="month" type="month"></label><div id="detected">等待识别…</div><div id="breakdown"></div><label class="check"><input id="autonext" type="checkbox" checked> 自动处理后续页面</label><label class="check"><input id="skip" type="checkbox" checked> 跳过本插件已记录且仍在本机的文件</label><div class="buttons"><button id="scan">重新识别</button><button id="test">试下载 1 张</button><button class="primary" id="start">开始批量下载</button></div><div class="buttons"><button id="stop" disabled>停止</button><button id="retry" disabled>重试失败</button><button id="report" disabled>导出清单</button></div><progress id="bar" max="1" value="0"></progress><div id="progress">尚未开始</div><div id="scope">尚未运行</div><div id="log" role="status" aria-live="polite"></div><p class="hint">保存到：浏览器下载目录 / Shopee发票 / 店铺_ID / 月份。沿用原始 PDF 名称；如未提供则用发票ID。</p><button id="diagnostic">导出诊断</button></div></section>';
    document.body.append(host);
    ui.querySelector('strong').textContent = 'Shopee 发票助手 · ' + VERSION;
    ui.querySelectorAll('.hint')[1].textContent = '保存到 Shopee发票 / 店铺 / 月份 / 发票、收据或账单明细。网页自行下载的文件请同时核对浏览器下载记录。';
    const actions = {
      scan: () => refresh(true), test: () => run('test'), start: () => run('all'), retry: () => run('retry'),
      stop: () => { stopped = true; aborter?.abort(); cancelCapture?.(); log('已请求停止。正在保存的文件完成后结束任务。'); },
      report, diagnostic,
      collapse: () => { select('body').classList.toggle('hidden'); select('collapse').textContent = select('body').classList.contains('hidden') ? '展开' : '收起'; }
    };
    ui.addEventListener('click', event => {
      const button = event.target.closest?.('button');
      if (!button || button.disabled || !actions[button.id]) return;
      event.preventDefault(); event.stopImmediatePropagation();
      Promise.resolve().then(actions[button.id]).catch(error => {
        lastError = errorText(error); coverage = '操作失败：' + lastError; running = false;
        update(); log(lastError);
      });
    }, true);
    observed = null;
    refresh(); update();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['href', 'title', 'aria-label', 'aria-hidden', 'aria-disabled', 'hidden', 'disabled', 'value', 'class', 'style'] });
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg?.type === 'CURRENT_PAGE' && sender.id === chrome.runtime.id) {
      respond({invoice:C.isInvoicePage(location.href), shopId:new URL(location.href).searchParams.get('nsc_shop_id') || '', name:detectShop()});
      return;
    }
    if (msg?.type !== 'SHOW_PANEL') return;
    mount();
    if (ui) { select('body').classList.remove('hidden'); select('collapse').textContent = '收起'; }
    respond({ ok: !!ui });
  });
  setInterval(() => {
    const invoicePage = C.isInvoicePage(location.href);
    if (host && !running && (!invoicePage || !host.isConnected)) {
      observer.disconnect(); clearTimeout(refreshTimer); refreshTimer = null;
      host.remove(); host = null; ui = null; observed = null;
      records = []; runContext = null; lastAction = null; lastError = ''; coverage = '尚未运行';
    }
    if (!invoicePage || running) return;
    if (!host) { mount(); return; }
    // pushState and assigning input.value do not necessarily cause DOM mutations.
    const page = pageState();
    if (page.id !== observed.id || page.shop !== observed.shop || page.month !== observed.month) refresh(false, page);
  }, 1500);
  mount();
})();
