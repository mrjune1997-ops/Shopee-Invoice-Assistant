async page => {
  const worker = page.context().serviceWorkers().find(w=>w.url().endsWith('/background.js'));
  const panel = page.locator('#sie-extension-root');
  await page.goto('https://seller.shopee.cn/portal/finance/income/invoice');
  await panel.locator('#detected').waitFor();
  await page.context().route('https://seller.shopee.cn/files/native*', route=>route.fulfill({
    status:200, contentType:'application/pdf', headers:{'content-disposition':'attachment; filename="native.pdf"'}, body:'%PDF-1.7\nnative fixture'
  }));
  await page.route('**/api/v4/invoice/export_itemised_billing*', route=>route.fulfill({
    status:200, contentType:'text/csv', headers:{'content-disposition':'attachment; filename="detail.csv"'}, body:'item,amount\ntest,123'
  }));
  await page.evaluate(()=>{
    document.querySelector('body > input').value='马来西亚 / fixture.my';
    document.querySelector('.shopee-pagination').remove();
    document.querySelector('thead tr').innerHTML='<th>发票</th><th>总支付金额</th><th>日期</th><th>操作</th>';
    const tbody=document.querySelector('tbody'); tbody.innerHTML=''; window.pressed=[];
    for(let i=0; i<9; i++) {
      const tr=tbody.insertRow(); tr.className='eds-table__row';
      tr.innerHTML='<td>Invoice '+i+'</td><td>RM 10</td><td>2026年11月22日</td><td></td>';
      for(const label of ['Master Invoice','Itemised Billing']) {
        const el=document.createElement('button'); el.className='eds-button eds-button--link eds-button--normal';
        el.innerHTML='<span>'+label+'</span>';
        el.onclick=()=>{
          const billing=label==='Itemised Billing';
          window.pressed.push([i,label]);
          if(i===0 && !billing) {window.testWindow=window.open('about:blank','_blank');return;}
          if(i===0 && billing) {window.open('/api/v4/invoice/export_itemised_billing?billing_id=567');return;}
          if(i===1 && !billing) {window.open('/files/native?invoice=42');return;}
          if(i===1 && billing) {
            const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['item,amount\nabc,222'],{type:'text/csv'}));
            a.download='blob.csv';document.body.append(a);a.click();URL.revokeObjectURL(a.href);a.remove();return;
          }
          if(i===2 && !billing) {window.open('/api/v4/invoice/download_missing?invoice_id=missing');return;}
          if(i===2 && billing) {window.open(URL.createObjectURL(new Blob(['%PDF-1.7\nblank'],{type:'application/pdf'})));return;}
          window.open('/api/v4/invoice/cbsc/download_invoice?invoice_id='+(88100+i)+'&format='+(billing ? 2 : 1));
        };
        tr.lastElementChild.append(el);
      }
    }
  });
  await panel.getByText('发票 9 份 · 收据 0 份 · 明细 9 份',{exact:true}).waitFor({timeout:5000});
  await panel.locator('#start').click();
  await panel.locator('#scope').filter({hasText:'无法确认是否覆盖整月'}).waitFor({timeout:65000});
  const progress=await panel.locator('#progress').innerText();
  const [pressed,blank]=await page.evaluate(()=>[window.pressed.length,!!window.testWindow]);
  await panel.locator('#report').click();
  await panel.locator('#log').filter({hasText:'清单已提交下载'}).waitFor({timeout:5000});
  const csv=await worker.evaluate(async()=>decodeURIComponent((await chrome.downloads.search({orderBy:['-startTime'],limit:1}))[0].url));
  if(pressed!==18 || !blank || !progress.includes('成功 16') || !progress.includes('待核对 1') || !progress.includes('失败 1') || !['账单明细\\detail','账单明细\\blob','发票\\native'].every(name=>csv.includes(name))) {
    throw Error(JSON.stringify({pressed,blank,progress,first:csv.split('\n').slice(0,7)}));
  }
  return {pressed,blank,progress, native:true, blob:true, csv:true};
}
