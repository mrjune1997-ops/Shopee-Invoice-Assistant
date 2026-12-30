importScripts('document-url.js');
importScripts('core.js');
const C = globalThis.SIECore;
let serial = Promise.resolve();
function locked(fn) { const result = serial.then(fn, fn); serial = result.catch(() => {}); return result; }
async function verifyPage(sender, context) {
  if (!sender.tab || sender.frameId > 0 || !sender.url?.startsWith(C.ORIGIN + '/portal/')) throw new Error('请在 Shopee 电子税务发票页面使用。');
  const matches = url => C.isInvoicePage(url) && (!context || (new URL(url).searchParams.get('nsc_shop_id') || '') === (context.shopId || ''));
  // Chromium can keep the original document URL after history.replaceState.
  if (matches(sender.url) && (!sender.tab.url || matches(sender.tab.url))) return;
  if (sender.documentId && chrome.tabs?.sendMessage) {
    const page = await chrome.tabs.sendMessage(sender.tab.id, {type:'CURRENT_PAGE'}, {documentId:sender.documentId});
    if (page?.invoice && (!context || (page.shopId === (context.shopId || '') && page.name === context.pageShopName))) return;
  }
  throw new Error('店铺已切换，请刷新页面后重新识别。');
}
// A native download can start before the button returns its URL. Match only its
// exact address during this click. Never infer ownership from timing alone.
const nativeJobs = new Map();
const localFiles = new Set();
async function saveLocal(url, filename) {
  // A filename listener takes precedence over the filename in downloads.download.
  const file = {url, filename};
  localFiles.add(file);
  const timer = setTimeout(() => localFiles.delete(file), 30000);
  try {
    file.id = await chrome.downloads.download({ url, filename, conflictAction:'uniquify', saveAs:false });
    return file.id;
  } catch (error) { clearTimeout(timer); localFiles.delete(file); throw error; }
}
function currentNative(tabId) {
  const entry = nativeJobs.get(tabId);
  if (!entry || entry.until < Date.now()) { nativeJobs.delete(tabId); return null; }
  return entry;
}
chrome.downloads.onDeterminingFilename?.addListener((item, suggest) => {
  if (item.url.startsWith('data:') && item.byExtensionId === chrome.runtime.id) {
    const file = [...localFiles].find(entry => entry.id === item.id || (!entry.id && entry.url === item.url));
    if (file) {
      localFiles.delete(file);
      suggest({filename:file.filename, conflictAction:'uniquify'});
    }
    return;
  }
  if (item.byExtensionId || !item.url.startsWith('https://')) return;
  const candidates = [...nativeJobs.keys()].map(currentNative).filter(job => job && !job.downloadId);
  if (!candidates.length) return;
  function match() {
    const jobs = candidates.filter(job => job === currentNative(job.tabId) && !job.downloadId && job.target === item.url);
    const name = item.filename.split(/[\\/]/).pop();
    if (jobs.length !== 1 || !/\.(?:pdf|xlsx?|csv|zip)$/i.test(name) || /html|json/i.test(item.mime)) { suggest(); return; }
    const job = jobs[0];
    job.downloadId = item.id;
    job.target = '';
    suggest({filename: job.directory + '/' + C.sanitize(name,'document',180), conflictAction:'uniquify'});
  }
  if (candidates.some(job => job.target === item.url)) match();
  else if (candidates.some(job => job.target === null)) setTimeout(match, 450);
  else return;
  return true;
});
async function readState() { return (await chrome.storage.local.get(['history', 'active'])); }
async function reconcile() {
  const state = await readState();
  if (!state.active?.downloadId) return state;
  const a = state.active;
  const [item] = await chrome.downloads.search({ id: a.downloadId });
  if (!item || item.state === 'interrupted' || (item.state === 'complete' && !item.exists)) {
    a.status = 'failed'; a.error = item?.error || '下载中断或文件已移除';
  } else if (item.state === 'complete') {
    a.status = 'complete'; a.filename = item.filename;
    const history = state.history || {};
    history[a.key] = { downloadId: item.id, filename: item.filename, at: Date.now() };
    // Bound local metadata; PDFs themselves are never stored here.
    const keys = Object.keys(history).sort((x, y) => history[y].at - history[x].at);
    for (const key of keys.slice(10000)) delete history[key];
    state.history = history;
  }
  await chrome.storage.local.set({ active: a, ...(state.history ? { history: state.history } : {}) });
  return state;
}
async function handle(msg, sender) {
  await verifyPage(sender, msg.context);
  if (msg.type === 'PING') return {};
  if (msg.type === 'NATIVE') {
    const tabId = sender.tab.id;
    if (msg.action === 'arm') {
      const job = {tabId, id:msg.job, target:null, directory:C.folder(msg.context), until:Date.now()+12000};
      nativeJobs.set(tabId, job);
      setTimeout(() => currentNative(tabId), 12500);
      return {};
    }
    const job = currentNative(tabId);
    if (!job || job.id !== msg.job) return {status:'unknown'};
    if (msg.action === 'end') { nativeJobs.delete(tabId); return {}; }
    if (msg.action === 'match' && !job.downloadId && typeof msg.target === 'string' && msg.target.startsWith('https://')) job.target = msg.target;
    if (!job.downloadId) return {status:'waiting'};
    const [item] = await chrome.downloads.search({id:job.downloadId});
    if (item?.state === 'complete' && item.exists) return {status:'complete', filename:item.filename};
    if (item?.state === 'interrupted') return {status:'interrupted'};
    return {status:'waiting'};
  }
  if (msg.type === 'STATUS') {
    const { active } = await reconcile();
    if (active?.tabId !== sender.tab.id || active?.job !== msg.job) return { status: 'missing' };
    return { status: active.status, filename: active.filename, error: active.error };
  }
  if (msg.type === 'HISTORY') {
    C.folder(msg.context);
    const state = await reconcile();
    const record = state.history?.[C.key(msg.context, msg.url)];
    if (!record) return { exists: false };
    const [item] = await chrome.downloads.search({ id: record.downloadId });
    return { exists: item?.state === 'complete' && item.exists === true, filename: item?.filename || '' };
  }
  if (msg.type === 'SAVE_PDF') {
    const directory = C.folder(msg.context);
    const key = C.key(msg.context, msg.url);
    const state = await reconcile();
    if (state.active?.status === 'in_progress') throw new Error('还有一份文件正在下载，请等待它完成。');
    if (!/^[a-f0-9-]{36}$/.test(msg.job || '')) throw new Error('无效任务。');
    if (typeof msg.data !== 'string' || msg.data.length > 28 * 1024 * 1024 || !/^data:(?:application\/(?:pdf|octet-stream)|text\/csv);base64,[A-Za-z0-9+/=]+$/.test(msg.data)) throw new Error('文件数据无效或超过 20 MB。');
    const head = Uint8Array.from(atob(msg.data.split(',')[1].slice(0, 1368)), c => c.charCodeAt(0));
    const type = C.fileType(head, msg.data.slice(5, msg.data.indexOf(';')), msg.filename);
    if (!type || type !== (msg.fileType || 'pdf')) throw new Error('文件格式与实际内容不一致。');
    const filename = directory + '/' + C.documentName('filename="' + String(msg.filename || '').replace(/"/g, '') + '"', C.documentId(msg.url) || 'document', type);
    const downloadId = await saveLocal(msg.data, filename);
    await chrome.storage.local.set({ active: { job: msg.job, key, tabId: sender.tab.id, downloadId, status: 'in_progress', at: Date.now() } });
    return { job: msg.job, status: 'in_progress' };
  }
  if (msg.type === 'REPORT') {
    const directory = C.folder(msg.context);
    if (typeof msg.csv !== 'string' || msg.csv.length > 4 * 1024 * 1024) throw new Error('清单过大。');
    const suffix = new Date().toISOString().replace(/[:.]/g, '-');
    await saveLocal('data:text/csv;charset=utf-8,' + encodeURIComponent(msg.csv), directory + '/下载清单_' + suffix + '.csv');
    return {};
  }
  throw new Error('不支持的操作。');
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!['PING', 'SAVE_PDF', 'HISTORY', 'STATUS', 'REPORT', 'NATIVE'].includes(msg?.type)) return;
  locked(() => handle(msg, sender)).then(data => respond({ ok: true, ...data }), error => respond({ ok: false, error: error.message }));
  return true;
});
chrome.downloads.onChanged.addListener(delta => {
  if (delta.state || delta.error || delta.exists) locked(() => reconcile()).catch(() => {});
});
