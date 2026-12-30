async (page) => {
  const month = page.locator('#sie-extension-root').locator('#month');
  const scope = page.locator('#sie-extension-root').locator('#scope');
  const test = page.getByRole('button', { name: '试下载 1 张', exact: true });
  await month.fill('2026-10');
  await test.click();
  await scope.filter({ hasText: '未启动：页面月份与归档月份不一致' }).waitFor();
  if (!await test.isEnabled()) throw new Error('Validation failure left controls disabled');
  await month.fill('2026-11');
  const worker = page.context().serviceWorkers().find(item => item.url().endsWith('/background.js'));
  if (!worker) throw new Error('Missing extension worker');
  // Fail the actual extension connection handshake, without changing the page code.
  await worker.evaluate(() => {
    globalThis.sieOriginalHandle = handle;
    handle = async (msg, sender) => {
      if (msg.type === 'PING') throw new Error('模拟后台连接失败');
      return globalThis.sieOriginalHandle(msg, sender);
    };
  });
  try {
    await test.click();
    await scope.filter({ hasText: '未启动：模拟后台连接失败' }).waitFor();
    if (!await test.isEnabled()) throw new Error('Connection failure left controls disabled');
  } finally {
    await worker.evaluate(() => { handle = globalThis.sieOriginalHandle; delete globalThis.sieOriginalHandle; });
  }
  // A slow handshake must show the click immediately and prevent a second start.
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
    if (await test.isEnabled()) throw new Error('Start remained enabled during handshake');
    await page.getByText('试下载结束：仅 1 张', { exact: true }).waitFor();
  } finally {
    await worker.evaluate(() => { handle = globalThis.sieOriginalHandle; delete globalThis.sieOriginalHandle; });
  }
  await page.screenshot({ path: 'output/playwright/startup-verified.png', fullPage: true });
  return { validationError: 'visible', connectionError: 'visible', immediateFeedback: 'passed', recovered: 'passed' };
}
