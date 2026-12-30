async page => {
  const panel = page.locator('#sie-extension-root');
  const count = n => panel.getByText('当前页识别到 ' + n + ' 份文件', { exact: true }).waitFor({ timeout: 6000 });
  const check = async (shop, month, total) => {
    await count(total);
    const actual = [await panel.locator('#shop').inputValue(), await panel.locator('#month').inputValue()];
    if (actual[0] !== shop || actual[1] !== month) throw new Error('Unexpected shop or month ' + JSON.stringify(actual));
  };
  const root = 'https://seller.shopee.cn/portal/finance/income/invoice';
  await page.route('**/portal/finance/income/invoice*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><meta charset="utf-8"><title>切换店铺模拟测试</title><style>body{font:16px sans-serif;margin:32px}td,th{padding:12px;border-bottom:1px solid #ddd}table{width:68%}button{color:#c42}input{padding:8px}</style>' +
      '<h2>电子税务发票 · 本地模拟</h2><section><label>当前店铺</label><input id="current"></section><input id="period"><button>下载</button><button>电子发票</button>' +
      '<table><thead><tr><th>发票</th><th>费用</th><th>金额</th><th>日期</th><th>操作</th></tr></thead><tbody id="rows"></tbody></table>'
  }));
  await page.goto(root + '?nsc_shop_id=101');
  await check('', '', 0);
  const render = (name, month, labels, query = '') => page.evaluate(({ name, month, labels, query }) => {
    history.replaceState(null, '', location.pathname + query);
    document.querySelector('#current').value = name;
    document.querySelector('#period').value = month;
    document.querySelector('#rows').innerHTML = labels.map(label => '<tr><td><span>电子发票</span></td><td>服务费</td><td>100</td><td>' + month + '-03</td><td>' + label + '</td></tr>').join('');
  }, { name, month, labels, query });
  await render('泰国 / demo.th', '2026-11', ['<span>电子收据</span>','<span>电子收据</span>'], '?nsc_shop_id=101');
  await check('demo.th', '2026-11', 2);
  await panel.locator('#shop').fill('我的店');
  await page.locator('#rows').evaluate(el => el.lastElementChild.remove());
  await check('我的店', '2026-11', 1);
  const direct = '<a href="/api/v4/invoice/cbsc/download_invoice?invoice_id=9001">本地语言</a>';
  const actions = [
    '<button><span>电子发票</span></button>', '<span><span>电子税务发票</span></span>',
    '<span role="button">下载发票</span>', '<button>Download PDF</button>', '<button aria-label="下载">↓</button>',
    '<button title="E-Invoice">↓</button>', '<span>Tax Invoice</span>', direct + direct,
    '<button>电子收据</button> <button>发票 (PDF)</button>',
    '<button hidden>下载发票</button><button disabled>下载</button><button>批量下载</button><button>下载全部</button>',
    '<a href="https://example.org/">下载</a><span aria-hidden="true">电子发票</span>'
  ];
  await render('马来西亚 / demo.my', '2026-12', actions, '?nsc_shop_id=202');
  await check('demo.my', '2026-12', 10);
  await page.screenshot({path:'output/playwright/multi-shop.png', fullPage:true});
  await page.reload();
  await check('', '', 0);
  const many = Array(60).fill('<button>电子发票</button>');
  await render('越南 / demo.vn', '2026-10', many.slice(0, 20));
  await check('demo.vn', '2026-10', 20);
  await render('越南 / demo.vn', '2026-10', many);
  await check('demo.vn', '2026-10', 60);
  await page.locator('#current').evaluate(el => el.value = '菲律宾 / demo.ph');
  await page.waitForFunction(() => document.querySelector('#sie-extension-root').shadowRoot.querySelector('#shop').value === 'demo.ph', null, {timeout: 5000});
  await check('demo.ph', '2026-10', 60);
  await render('', '', []);
  await check('', '', 0);
  await render('新店 / demo.sg', '2026-12', ['<span><a href="/other/document">Master Invoice</a></span>']);
  await check('demo.sg', '2026-12', 1);
  await page.locator('#rows a').evaluate(a => a.addEventListener('click', event => event.preventDefault()));
  await panel.locator('#test').click();
  await panel.locator('#progress').filter({hasText:'待核对 1'}).waitFor({timeout:9000}).catch(async()=>{throw Error(await panel.locator('#body').innerText());});
  return { switchedWithoutReload:true, mixedActions:10, delayedAfterReload:[20,60], sameUrlValueOnly:true, oldFieldsCleared:true };
}
