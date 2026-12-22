import {openDiscovery} from './navigation';
import { test, expect } from '@playwright/test';
import { fixtureSource } from '../online/source';

for (const width of [320, 390, 1280]) {
  test(`long directory continuation is explicit and keyboard accessible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const rpc = async (name: string, args: unknown) => {
      const response = await page.request.post('/api/tool', { headers: { 'X-Reader-Client': 'preview' }, data: { name, arguments: args } });
      expect(response.ok()).toBeTruthy(); return (await response.json())._meta.reader;
    };
    const raw = { ...fixtureSource, bookSourceName: `原创长目录 ${width}`, bookSourceUrl: `https://reader.example.com/long-${width}`, ruleBookInfo: { ...fixtureSource.ruleBookInfo, tocUrl: '@js:"https://reader.example.com/long-toc"' } };
    const preview = await rpc('reader_online_preview', { json: JSON.stringify(raw) });
    await rpc('reader_online_commit', { token: preview.token }); await rpc('reader_online_enable', { id: preview.sources[0].id, enabled: true });
    await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click(); await openDiscovery(page);
    await page.getByLabel('搜索书源').selectOption(preview.sources[0].id);
    await page.getByLabel('在线搜索关键词').fill('原创'); await page.getByRole('button', { name: '搜索', exact: true }).click();
    await page.getByRole('button', { name: /^原创河岸故事 Reader 测试作者/ }).click();
    await page.getByRole('button', { name: '开始阅读' }).click();
    await expect(page.getByRole('heading', { name: '原创分页第1章', exact: true })).toBeVisible();
    await expect(page.getByText('本书完', { exact: true })).toHaveCount(0);
    const resume = page.getByRole('button', { name: '目录尚未加载完 加载更多章节', exact: true });
    await expect(resume).toBeVisible(); await expect(page.getByRole('alert')).toHaveCount(0);
    await page.screenshot({ path: `artifacts/incremental-directory-${width}.png`, fullPage: true });
    await resume.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: /下一章 原创分页第2章/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: '原创分页第1章', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `artifacts/long-directory-reading-${width}.png`, fullPage: true });
  });
}

test('opens a 17-page chapter with one click', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rpc = async (name: string, args: unknown) => (await (await page.request.post('/api/tool', { headers: { 'X-Reader-Client': 'preview' }, data: { name, arguments: args } })).json())._meta.reader;
  const raw = { ...fixtureSource, bookSourceName: '原创长章测试', bookSourceUrl: 'https://reader.example.com/long-content-source', ruleBookInfo: { ...fixtureSource.ruleBookInfo, tocUrl: '@js:"https://reader.example.com/long-content-toc"' } };
  const preview = await rpc('reader_online_preview', { json: JSON.stringify(raw) });
  await rpc('reader_online_commit', { token: preview.token }); await rpc('reader_online_enable', { id: preview.sources[0].id, enabled: true });
  await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click(); await openDiscovery(page);
  await page.getByLabel('搜索书源').selectOption(preview.sources[0].id);
  await page.getByLabel('在线搜索关键词').fill('原创'); await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.getByRole('button', { name: /^原创河岸故事 Reader 测试作者/ }).click();
  await page.getByRole('button', { name: '开始阅读' }).click();
  await expect(page.getByRole('heading', { name: '第一章 河岸', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /下一章 原创长章/ }).click();
  await expect(page.getByRole('heading', { name: '原创长章', exact: true })).toBeVisible();
  await expect(page.locator('[data-visible=true] .reading-paragraphs')).toContainText('原创长章第 17 页');
});


test('neighbor cache returns immediately while progress saves are slow, and prefetch is bounded', async ({ page }) => {
  const rpc = async (name: string, args: unknown) => (await (await page.request.post('/api/tool', { headers: { 'X-Reader-Client': 'preview' }, data: { name, arguments: args } })).json())._meta.reader;
  const preview = await rpc('reader_online_preview', { json: JSON.stringify({ ...fixtureSource, bookSourceName: 'cache fixture', bookSourceUrl: 'https://reader.example.com/cache-fixture' }) });
  await rpc('reader_online_commit', { token: preview.token }); await rpc('reader_online_enable', { id: preview.sources[0].id, enabled: true });
  const results = await rpc('reader_online_search', { sourceId: preview.sources[0].id, key: '原创', page: 1, requestId: crypto.randomUUID() });
  const detail = await rpc('reader_online_detail', { result: results[0], requestId: crypto.randomUUID() });
  const added = await rpc('reader_online_add', { detail, requestId: crypto.randomUUID() });
  const chapterCalls: unknown[] = []; let saves = 0;
  let releaseSave!: () => void;
  const blockedSave = new Promise<void>(resolve => { releaseSave = resolve; });
  await page.route('**/api/tool', async route => {
    const request = route.request().postDataJSON();
    if (request.name === 'reader_online_chapter') chapterCalls.push(request.arguments);
    if (request.name === 'reader_progress') { saves++; await blockedSave; }
    await route.continue();
  });
  await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click(); await page.getByRole('button', { name: /^打开 原创河岸故事/ }).first().click();
  await expect(page.getByRole('heading', { name: '第一章 河岸', exact: true })).toBeVisible();
  // Only one speculative next chapter, then no further crawl while idle.
  await expect.poll(() => chapterCalls.length).toBe(1);
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: /下一章 第二章 灯光/ }).click();
  await expect(page.getByRole('heading', { name: '第二章 灯光', exact: true })).toBeVisible();
  await expect.poll(() => saves).toBe(1);
  const began = Date.now();
  try {
    await page.getByRole('button', { name: /上一章 第一章 河岸/ }).click();
    await expect(page.getByRole('heading', { name: '第一章 河岸', exact: true })).toBeVisible({ timeout: 1000 });
    expect(chapterCalls).toHaveLength(1);
    console.log(JSON.stringify({ fixture: 'memory-cache-with-blocked-save', cacheReturnMs: Date.now() - began, chapterRpcCount: chapterCalls.length }));
  } finally { releaseSave(); }
  await page.getByRole('button', { name: '返回书架', exact: true }).click();
  // The click starts an async save/return; the shelf appears only after flush.
  await expect(page.getByRole('heading', { name: '书库', exact: true })).toBeVisible();
  const library = await rpc('reader_list', {});
  expect(library.books.find((book: any) => book.id === added.summary.id)?.locator.chapter).toBe(0);
});

test('opens and navigates a 25,000-chapter directory on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rpc = async (name: string, args: unknown) => (await (await page.request.post('/api/tool', { headers: { 'X-Reader-Client': 'preview' }, data: { name, arguments: args } })).json())._meta.reader;
  const raw = {
    ...fixtureSource, bookSourceName: '原创单页长目录', bookSourceUrl: 'https://reader.example.com/wide',
    ruleBookInfo: { ...fixtureSource.ruleBookInfo, tocUrl: '@js:"https://reader.example.com/wide-toc"' },
    ruleToc: { chapterList: '.ccss a[href]', chapterName: '@text', chapterUrl: '@href' },
  };
  const preview = await rpc('reader_online_preview', { json: JSON.stringify(raw) });
  await rpc('reader_online_commit', { token: preview.token });
  await rpc('reader_online_enable', { id: preview.sources[0].id, enabled: true });
  await page.goto('/');
  await page.getByRole('tab', { name: '书库', exact: true }).click();
  await openDiscovery(page);
  await page.getByLabel('搜索书源').selectOption(preview.sources[0].id);
  await page.getByLabel('在线搜索关键词').fill('原创');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.getByRole('button', { name: /^原创河岸故事 Reader 测试作者/ }).click();
  await page.getByRole('button', { name: '开始阅读' }).click();
  await expect(page.getByRole('heading', { name: '原创第1章 河岸', exact: true })).toBeVisible({ timeout: 15000 });
  const toc = page.getByRole('button', { name: '目录（T）', exact: true });
  await toc.click();
  const list = page.getByRole('navigation', { name: '章节目录' });
  await expect(list.getByRole('button').first()).toContainText('原创第1章');
  expect(await list.getByRole('button').count()).toBeLessThan(100);
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(list.getByRole('button').last()).toContainText('原创第25000章');
  const filter = page.getByLabel('查找章节');
  await filter.fill('归途');
  await expect(list.getByRole('button')).toHaveCount(1);
  await filter.press('Enter');
  await expect(page.getByRole('heading', { name: '原创第25000章 归途', exact: true })).toBeVisible();
  await toc.click();
  await expect(list.locator('[aria-current="location"]')).toBeInViewport();
  await page.screenshot({ path: 'artifacts/large-directory-390.png' });
  await filter.fill('12345');
  await list.getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: '原创第12345章 河岸', exact: true })).toBeVisible();
});
