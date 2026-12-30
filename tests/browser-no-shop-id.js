async (page) => {
  const worker = page.context().serviceWorkers().find(item => item.url().endsWith('/background.js'));
  await worker.evaluate(async () => { await chrome.storage.local.clear(); await chrome.downloads.erase({}); });
  await page.goto('https://seller.shopee.cn/portal/finance/income/invoice');
  await page.getByText('当前页识别到 2 份文件').waitFor();
  const scope = page.locator('#sie-extension-root').locator('#scope');
  const shop = page.locator('#sie-extension-root').locator('#shop');
  const test = page.getByRole('button', { name: '试下载 1 张', exact: true });
  await shop.fill('');
  await test.click();
  await scope.filter({ hasText: '页面未提供店铺 ID，请填写店铺名称后重试。' }).waitFor();
  await shop.fill('example.th');
  await worker.evaluate(() => {
    globalThis.sieOriginalHandle = handle;
    handle = async (msg, sender) => {
      if (msg.type === 'PING') await new Promise(resolve => setTimeout(resolve, 700));
      return globalThis.sieOriginalHandle(msg, sender);
    };
  });
  try {
    await test.click();
    await scope.filter({ hasText: '正在启动：试下载 1 张' }).waitFor();
    await page.locator('body > input').fill('泰国 / other.th');
    await scope.filter({ hasText: '页面当前店铺已变化' }).waitFor();
  } finally {
    await worker.evaluate(() => { handle = globalThis.sieOriginalHandle; delete globalThis.sieOriginalHandle; });
  }
  const saved = await worker.evaluate(async () => (await chrome.downloads.search({})).length);
  if (saved !== 0) throw new Error('Shop switch must stop before saving');
  await page.locator('body > input').fill('泰国 / example.th');
  await page.getByRole('button', { name: '重新识别', exact: true }).click();
  return { noShopId: true, missingNameBlocked: true, shopSwitchStopped: true };
}
