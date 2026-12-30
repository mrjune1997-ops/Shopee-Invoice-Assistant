document.getElementById('show').addEventListener('click', async () => {
  const status = document.getElementById('status');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https:\/\/seller\.shopee\.cn\/portal\/finance\/income\/invoice(?:[/?#]|$)/.test(tab.url || '')) throw new Error('请先切换到 Shopee 电子税务发票页面。');
    const response = await chrome.tabs.sendMessage(tab.id, { type: 'SHOW_PANEL' });
    if (!response?.ok) throw new Error('请刷新发票页面后重试。');
    window.close();
  } catch (error) { status.textContent = /Receiving end|connection/i.test(error.message) ? '请刷新发票页面后重试。' : error.message; }
});
