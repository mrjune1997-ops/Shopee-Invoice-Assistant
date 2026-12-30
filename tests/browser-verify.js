async (page) => {
  await page.getByRole('button', { name: '试下载 1 张', exact: true }).click();
  await page.getByText('已处理 1 / 1　成功 1　跳过 0　失败 0', { exact: true }).waitFor();
  await page.getByRole('button', { name: '开始批量下载', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '开始批量下载', exact: true }).click();
  await page.getByText('已处理 3 / 3　成功 2　跳过 1　失败 0', { exact: true }).waitFor();
  await page.getByText('已处理 2 页，并识别到末页；请与页面总数核对', { exact: true }).waitFor();
  await page.getByRole('button', { name: '导出清单', exact: true }).click();
  await page.getByText('清单已提交下载，位于对应月份文件夹。', { exact: true }).waitFor();
  const worker = page.context().serviceWorkers().find(item => item.url().endsWith('/background.js'));
  if (!worker) throw new Error('Missing extension worker');
  let result;
  for (let attempt = 0; attempt < 50; attempt++) {
    result = await worker.evaluate(async () => {
    const downloads = await chrome.downloads.search({ limit: 20, orderBy: ['-startTime'] });
    const history = (await chrome.storage.local.get('history')).history || {};
    return { history: Object.keys(history).length, downloads: downloads.map(item => ({ filename: item.filename, state: item.state, exists: item.exists, error: item.error })) };
    });
    if (result.downloads.length === 4 && result.downloads.every(item => item.state === 'complete')) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const pdfs = result.downloads.filter(item => item.filename.endsWith('.pdf'));
  if (pdfs.length !== 3 || pdfs.some(item => item.state !== 'complete' || !item.exists)) throw new Error('Expected exactly 3 complete PDFs, got ' + JSON.stringify(result));
  const csv = result.downloads.find(item => item.filename.endsWith('.csv'));
  if (!csv || csv.state !== 'complete' || !csv.exists) throw new Error('CSV missing or incomplete: ' + JSON.stringify(result));
  if (result.history !== 3) throw new Error('Expected exactly 3 history entries');
  const suffix = new URL(page.url()).searchParams.has('nsc_shop_id') ? '_100000001' : '';
  for (const id of ['61305052', '61305053', '61305054']) if (!pdfs.some(item => new RegExp('/Shopee发票/example\\.th' + suffix + '/2026-11/收据/ORIGINAL_' + id + '(?: \\(\\d+\\))?\\.pdf$').test(item.filename.replace(/\\/g, '/')))) throw new Error('Original filename/folder mismatch: ' + JSON.stringify(result));
  console.log(JSON.stringify(result));
  await page.screenshot({ path: 'output/playwright/batch-success.png', fullPage: true });
}
