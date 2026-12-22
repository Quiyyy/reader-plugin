import {test,expect} from '@playwright/test';

test('hidden tab bars release their space, remain navigable and survive reload',async({page})=>{
  await page.goto('/');await expect(page.getByRole('tab',{name:'书库',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'打开页面',exact:true}).click();await page.getByRole('menuitem',{name:'笔记',exact:true}).click();
  await page.getByRole('button',{name:'分栏操作',exact:true}).click();await page.getByRole('menuitem',{name:'移到右侧分栏',exact:true}).click();
  const before=await page.locator('[data-visible=true]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().y));
  await page.getByRole('button',{name:'分栏操作',exact:true}).last().click();await page.getByRole('menuitem',{name:'隐藏标签栏',exact:true}).click();
  await expect(page.getByRole('tablist')).toHaveCount(0);await expect(page.getByRole('button',{name:'页面菜单',exact:true})).toHaveCount(2);
  const after=await page.locator('[data-visible=true]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().y));expect(after).toEqual(before.map(y=>y-36));
  await page.getByRole('button',{name:'页面菜单',exact:true}).first().click();await page.getByRole('menuitem',{name:'打开页面…',exact:true}).click();await page.getByRole('menuitem',{name:'搜索',exact:true}).click();
  await expect(page.getByRole('main',{name:'书库搜索'})).toBeVisible();await page.getByRole('button',{name:'页面菜单',exact:true}).first().click();await page.getByRole('menuitemradio',{name:'书库',exact:true}).click();await expect(page.getByRole('heading',{name:'书库',exact:true})).toBeVisible();
  await page.reload();await expect(page.getByRole('tablist')).toHaveCount(0);await expect(page.getByRole('button',{name:'页面菜单',exact:true})).toHaveCount(2);
  await page.screenshot({path:'artifacts/hidden-tabs-split.png'});
  await page.getByRole('button',{name:'页面菜单',exact:true}).first().click();await page.getByRole('menuitem',{name:'显示标签栏',exact:true}).click();await expect(page.getByRole('tablist')).toHaveCount(2);
});

test('stacked readers reclaim both footers without losing the reading position',async({page})=>{
  await page.setViewportSize({width:960,height:720});
  await page.goto('/');
  for(const name of ['山行','河岸']){
    const body='第一章 '+name+'\n\n'+Array.from({length:80},(_,i)=>name+'的第'+(i+1)+'段原创文字。').join('\n\n');
    await page.getByLabel('选择 TXT、EPUB 或 PDF 书籍').setInputFiles({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(body)});
    await expect(page.locator('[data-visible=true] .reading-scroll')).toContainText(name+'的第1段');
    if(name==='山行')await page.getByRole('tab',{name:'书库',exact:true}).click();
  }
  const menu=page.getByRole('button',{name:'分栏操作',exact:true});
  const choose=async(name:string)=>page.getByRole('menuitem',{name,exact:true}).click();
  await menu.click();await choose('移到下方分栏');
  await page.getByRole('tab',{name:'山行',exact:true}).click();
  const footers=page.locator('[data-visible=true] .reading-footer:visible');
  const readers=page.locator('[data-visible=true] .reading-scroll');
  await expect(footers).toHaveCount(2);
  await expect(readers).toHaveCount(2);
  const heights=()=>readers.evaluateAll(nodes=>nodes.map(el=>el.clientHeight));
  const before=await heights();
  // A real scroll interrupts the previous split's pending anchor restoration.
  // Check that Reader recorded it before testing the next layout change.
  const saved=page.waitForResponse(response=>{
    if(!response.url().endsWith('/api/tool'))return false;
    const call=response.request().postDataJSON();
    return call.name==='reader_progress'&&call.arguments.locator.paragraph>0;
  },{timeout:15000});
  await readers.first().dispatchEvent('pointerdown');
  await readers.first().evaluate(el=>{el.scrollTop=480;});
  expect((await saved).ok()).toBe(true);
  await expect.poll(()=>readers.first().evaluate(el=>el.scrollTop)).toBe(480);
  await menu.last().click();await choose('隐藏底部栏');
  await expect(footers).toHaveCount(0);
  await expect.poll(heights).toEqual(before.map(h=>h+32));
  await readers.first().evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await expect.poll(()=>readers.first().evaluate(el=>el.scrollTop)).toBe(480);
  await page.screenshot({path:'artifacts/hidden-footers-stacked.png',style:'.reader-tabs-toast { visibility: hidden; }'});
  await menu.first().click();await choose('隐藏标签栏');
  await page.setViewportSize({width:720,height:320});
  await expect.poll(()=>page.locator('.reader-tabs-viewport').evaluate(el=>el.scrollHeight-el.clientHeight)).toBe(0);
  await page.reload();
  await expect(readers).toHaveCount(2);await expect(footers).toHaveCount(0);
  const pages=page.getByRole('button',{name:'页面菜单',exact:true});
  await pages.last().click();await choose('显示底部栏');
  await expect(footers).toHaveCount(2);
  await expect(pages).toHaveCount(2);
  await pages.first().click();await choose('显示标签栏');
  await expect(menu).toHaveCount(2);
});
