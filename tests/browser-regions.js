async page => {
  const worker = page.context().serviceWorkers().find(w => w.url().endsWith('/background.js'));
  const panel = page.locator('#sie-extension-root');
  await page.goto('https://seller.shopee.cn/portal/finance/income/invoice');
  await panel.locator('#detected').waitFor();
  await page.evaluate(() => {
    document.querySelector('.shopee-pagination').remove();
    document.querySelector('table').style.width = '900px';
    document.querySelector('h1').textContent = '电子税务发票 · 多店铺本地模拟';
    window.clicks = [];
  });
  const results = {};
  async function fixture(shop, month, headers, values, rows, labels, counts) {
    await page.evaluate(({ shop, month, headers, values, rows, labels }) => {
      document.querySelector('body > input').value = shop;
      document.querySelector('div input').value = month;
      document.querySelector('thead tr').innerHTML = [...headers,'操作'].map(name=>'<th>'+name+'</th>').join('');
      const body = document.querySelector('#rows');
      body.innerHTML = '';
      for (let i=0;i<rows;i++) {
        const row = body.insertRow();
        values.forEach(v=>row.insertCell().textContent=v);
        const cell = row.insertCell();
        labels.forEach((label, j)=>{
          if (shop.endsWith('.vn') && i === 1 && j === 1) return;
          if (j) cell.append(' | ');
          const el = document.createElement(j === 1 ? 'a' : 'span');
          el.style.cssText = 'cursor:pointer;color:#2764ce';
          el.textContent = label;
          const url = '/api/v4/invoice/cbsc/download_invoice?invoice_id='+(71001+i)+'&format='+j;
          if (label === 'Itemised Billing') el.onclick = () => { window.clicks.push('billing'); window.open(url); };
          else if (j === 1) el.href = url;
          else el.onclick = () => { window.clicks.push(label); window.open(url); };
          cell.append(el);
        });
      }
      if (shop.endsWith('.vn')) {
        const row = body.insertRow(); row.insertCell().textContent = 'Grand Total';
        row.insertCell().textContent = '₫19.870.301';
        const button = document.createElement('button'); button.textContent = 'Download All';
        button.onclick = () => window.clicks.push('all'); document.querySelector('table').before(button);
      }
    }, {shop,month,headers,values,rows,labels});
    const [invoices,receipts,billing] = counts;
    const target = '发票 '+invoices+' 份 · 收据 '+receipts+' 份 · 明细 '+billing+' 份';
    await panel.getByText(target,{exact:true}).waitFor({timeout:5000});
    if (await panel.locator('#shop').inputValue() !== shop.split(' / ')[1] || await panel.locator('#month').inputValue() !== month) throw Error(shop+' context mismatch');
    if (await panel.locator('#report').isEnabled()) throw Error('Old report enabled after switch');
    results[shop] = counts;
  }
  async function verifyDownload(n, amount, period) {
    await panel.locator('#start').click();
    await panel.locator('#progress').filter({hasText:'已处理 '+n+' / '+n+'　成功 '+n+'　跳过 0　失败 0'}).waitFor({timeout:42000});
    await panel.locator('#scope').filter({hasText:'无法确认是否覆盖整月'}).waitFor({timeout:6000});
    await panel.locator('#report').click();
    await panel.getByText('清单已提交下载，位于对应月份文件夹。').waitFor({timeout:5000});
    const csv = await worker.evaluate(async()=>decodeURIComponent((await chrome.downloads.search({orderBy:['-startTime'],limit:1}))[0].url));
    if (!csv.includes('账单明细') || !csv.includes(amount) || !csv.includes(period) || (n===12 && amount.includes('₱') && !csv.includes('"收据"'))) throw Error('Invalid CSV values for '+amount);
  }
  await fixture('马来西亚 / demo.my','2026-12',['发票','总支付金额','日期'],['SVS E-Invoice','RM432.00','2026年12月15日'],6,['Master Invoice','Itemised Billing'],[6,0,6]);
  await verifyDownload(12,'RM432.00','2026-12-15');
  await fixture('菲律宾 / demo.ph','2026-11',['发票','Total Amount','Total Tax','日期'],['SPX invoices','₱6,722','₱720','2026年11月30日'],4,['Invoice','Official Receipt','Itemised Billing'],[4,4,4]);
  await verifyDownload(12,'₱6,722','2026-11-30');
  await fixture('越南 / demo.vn','2026-12',['发票','发票中包含的费用','Invoice Period','总支付金额','Total VAT Paid'],['Shopee - TSF(MS)','Technical Support Fee','2026年12月1日 - 12月27日','₫4.163.925','₫308.439'],2,['Master Invoice','Itemised Billing'],[2,0,1]);
  await page.screenshot({path:'output/playwright/vietnam.png',fullPage:true});
  await verifyDownload(3,'₫4.163.925','2026年12月1日 - 12月27日');
  const clicks = await page.evaluate(()=>window.clicks);
  if (clicks.includes('all') || clicks.filter(x=>x==='billing').length !== 11) throw Error('Unexpected non-invoice action');
  await panel.locator('#start').click();
  await panel.locator('#progress').filter({hasText:'已处理 3 / 3　成功 0　跳过 3　失败 0'}).waitFor({timeout:8000});
  return {results, saved:27, reports:3, skipped:3, includedBilling:true};
}
