async (page) => {
  // Playwright normally saves downloads under UUIDs; use normal naming to verify folders.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: true });
  const worker = page.context().serviceWorkers().find(item => item.url().endsWith('/background.js'));
  if (worker) await worker.evaluate(async () => { await chrome.storage.local.clear(); await chrome.downloads.erase({}); });
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Shopee 发票模拟测试</title><style>body{font:16px sans-serif;padding:35px}td,th{padding:20px;border-bottom:1px solid #ddd}a,button{cursor:pointer;color:#ee4d2d}table{width:850px}input{padding:8px}</style><label>当前店铺</label><input value="泰国 / example.th"><div><input value="2026年11月" readonly></div><h1>电子税务发票 · 本地模拟页面</h1><table><thead><tr><th>发票</th><th>费用</th><th>金额</th><th>日期</th><th>操作</th></tr></thead><tbody id="rows"></tbody></table><div class="shopee-pagination"><span class="shopee-pager__page active" id="number">1</span><button class="shopee-pager__button-next" aria-label="下一页" id="next">下一页</button></div><script>let current=1;function render(){document.getElementById("number").textContent=current;document.getElementById("next").disabled=current===2;const tbody=document.getElementById("rows");tbody.innerHTML="";const ids=current===1?[61305052,61305053]:[61305054];ids.forEach(id=>{const tr=document.createElement("tr");tr.innerHTML="<td>Invoice MKP</td><td>服务费</td><td>฿2,411</td><td>2026年11月"+(current===1?30:29)+"日</td><td></td>";const a=document.createElement("a");a.textContent="电子收据";const url="/api/v4/invoice/cbsc/download_invoice?invoice_id="+id+"&format=1";if(id===61305053){a.href=url;a.target="_blank";}else{a.onclick=()=>window.open(url);}tr.lastElementChild.append(a);tbody.append(tr);});}document.getElementById("next").onclick=()=>{current++;render();};render();</script></html>';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = 'BT /F1 18 Tf 30 100 Td (Mock invoice PDF) Tj ET';
  objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, index) => { offsets.push(pdf.length); pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'; });
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
  const fixtureHtml = html.replace('<script>', '<script nonce="sie-local-fixture">').replace('const a=document.createElement("a");', 'tr.className="eds-table__row";const a=document.createElement(id===61305053?"a":"span");');
  await page.unroute('https://seller.shopee.cn/**');
  await page.route('https://seller.shopee.cn/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('download_invoice')) {
      const id = url.searchParams.get('invoice_id');
      await route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'content-disposition': 'attachment; filename="ORIGINAL_' + id + '.pdf"' }, body: pdf });
    } else if (url.pathname.startsWith('/portal/')) await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': "script-src 'nonce-sie-local-fixture'; object-src 'none'" }, body: fixtureHtml });
    else await route.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://seller.shopee.cn/portal/finance/income/invoice?nsc_shop_id=100000001');
  await page.getByText('当前页识别到 2 份文件').waitFor();
  console.log('Extension workers:', page.context().serviceWorkers().map(worker => worker.url()));
  console.log('Local fixture loaded; no requests reach Shopee.');
}
