import {test,expect,type APIRequestContext,type Page} from '@playwright/test';
import {openSettings} from './navigation';

async function rpc(request:APIRequestContext,name:string,args:Record<string,unknown>={}){const response=await request.post('/api/tool',{headers:{'X-Reader-Client':'preview'},data:{name,arguments:args}}),body=await response.json();expect(response.ok(),JSON.stringify(body)).toBe(true);expect(body.isError,JSON.stringify(body)).not.toBe(true);return body._meta.reader;}
async function openNote(page:Page,request:APIRequestContext,mode='visual',body=''){
  await rpc(request,'reader_preferences',{patch:{noteMode:mode,noteToolbar:false}});const note=(await rpc(request,'reader_note_create',{title:'键盘验收 '+mode,body,folderId:null,tags:[],imageIds:[],sourceIds:[]})).value;
  await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click();await page.locator(`[data-note-id="${note.id}"] .library-open`).click();await expect(page.locator('[data-visible=true]').getByLabel('笔记正文')).toBeVisible();return note;
}
async function sourceFixture(page:Page,request:APIRequestContext){
  const title='提及来源验收',quote='这是一段用于引用和键盘验收的原创内容。';await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click();await page.getByLabel('选择 TXT、EPUB 或 PDF 书籍').setInputFiles({name:title+'.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 引用\n\n'+quote)});
  await expect(page.locator('[data-visible=true]').getByLabel('正文，向下滚动阅读')).toBeVisible();const book=(await rpc(request,'reader_list')).books.find((value:any)=>value.title===title),detail=await rpc(request,'reader_get',{id:book.id});const paragraph=detail.document.chapters[0].paragraphs.indexOf(quote);
  return rpc(request,'reader_source_create',{source:{bookId:book.id,quote,anchor:{kind:'text',start:{chapter:0,paragraph,offset:0},end:{chapter:0,paragraph,offset:quote.length}}}});
}

for(const mode of ['visual','source'])test(`${mode}: Tab assigns a Bot or inserts a date; Escape preserves literal text and IME`,async({page,request})=>{
  const config=await rpc(request,'reader_note_bots'),bot={id:crypto.randomUUID(),name:'键盘助手 '+mode,description:'审阅原创内容',instructions:'保留用户的意思。',model:null};await rpc(request,'reader_note_bot_save',{revision:config.revision,bot});
  const note=await openNote(page,request,mode),editor=page.locator('[data-visible=true]').getByLabel('笔记正文');let sends=0;page.on('request',req=>{if(req.url().endsWith('/api/tool')&&req.postDataJSON()?.name==='reader_chat_send')sends++;});
  await editor.fill('前文 请@键盘助手 '+mode);const picker=page.getByRole('listbox',{name:'选择 Note Bot'});await expect(picker.getByRole('option').first()).toContainText(bot.name);await editor.press('Tab');await expect(picker).toHaveCount(0);await expect(page.getByLabel('给 Note Bot 的要求')).toBeFocused();await expect(page.getByLabel('指派 Note Bot')).toHaveValue(bot.id);await expect.poll(async()=>(await rpc(request,'reader_note_get',{id:note.id})).body).not.toContain('@');expect(sends).toBe(0);
  await editor.fill('日期：@');await page.getByRole('tab',{name:'日期',exact:true}).click();await editor.press('Tab');await expect(picker).toHaveCount(0);await expect(editor).toBeFocused();await expect.poll(async()=>(await rpc(request,'reader_note_get',{id:note.id})).body).toMatch(/日期：\d{4}-\d{2}-\d{2}/);
  await editor.fill('保留@');await expect(picker).toBeVisible();await editor.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true});await expect(picker).toBeVisible();await editor.press('Escape');await expect(picker).toHaveCount(0);await editor.pressSequentially('字');await expect(picker).toHaveCount(0);await expect.poll(async()=>(await rpc(request,'reader_note_get',{id:note.id})).body).toContain('保留@字');
  await editor.fill('');await editor.pressSequentially('@');await expect(picker).toBeVisible();await editor.press('ArrowUp');await expect(page.getByRole('tab',{name:'全部',exact:true})).toBeFocused();await page.keyboard.press('ArrowRight');await expect(page.getByRole('tab',{name:'Bots',exact:true})).toBeFocused();await page.keyboard.press('ArrowDown');await expect(editor).toBeFocused();await editor.press('Escape');expect(sends).toBe(0);
  await expect(picker).toHaveCount(0);

  // Start with a persisted paragraph instead of filling over the literal @
  // from the Escape case while the rich editor is restoring its selection.
  const middle='前文 @'+bot.name+' 后文',offset=middle.indexOf(mode)+2;
  const saved=await openNote(page,request,mode,middle);
  if(mode==='source')await expect(editor).toHaveValue(middle);
  else await expect(editor).toHaveText(middle);
  // Place the caret inside the second word without depending on how the OS
  // collapses a full-document selection in contenteditable.
  await editor.focus();
  await expect(picker).toHaveCount(0);
  if(mode==='source'){
    // Let the textarea's real keyup update React's selection state.
    await editor.evaluate((el,at)=>(el as HTMLTextAreaElement).setSelectionRange(at,at),offset-1);
    await page.keyboard.press('ArrowRight');
  }else{
    await editor.evaluate((el,at)=>window.getSelection()!.collapse(el.querySelector('p')!.firstChild!,at),offset);
  }
  await expect(picker.getByRole('option',{name:new RegExp(bot.name)})).toHaveAttribute('aria-selected','true');
  await expect(editor).toBeFocused();
  expect(await editor.evaluate(el=>el instanceof HTMLTextAreaElement?el.selectionStart:window.getSelection()?.focusOffset)).toBe(offset);
  await page.keyboard.press('Tab');
  await expect.poll(async()=>(await rpc(request,'reader_note_get',{id:saved.id})).body.replace(/\s+/g,' ').trim()).toBe('前文 后文');
});

for(const mode of ['visual','source'])test(`${mode}: source mentions survive Markdown round-trips and return to the original passage`,async({page,request})=>{
  const source=await sourceFixture(page,request),note=await openNote(page,request,mode),editor=page.locator('[data-visible=true]').getByLabel('笔记正文');await editor.fill('参见 @提及来源验收');await expect(page.getByRole('listbox',{name:'选择 Note Bot'}).getByRole('option').first()).toContainText(source.title);await editor.press('Tab');
  await expect.poll(async()=>(await rpc(request,'reader_note_get',{id:note.id})).sourceIds).toContain(source.id);await expect.poll(async()=>(await rpc(request,'reader_note_get',{id:note.id})).body).toContain('reader://source/'+source.id);
  if(mode==='visual'){await page.getByRole('button',{name:'切换到源码',exact:true}).click();await expect(page.locator('[data-visible=true]').getByLabel('笔记正文')).toHaveValue(/reader:\/\/source\//);}
  await page.getByRole('button',{name:'返回排版编辑',exact:true}).click();await page.locator(`.note-rich-content a[href="reader://source/${source.id}"]`).click();await expect(page.locator('[data-visible=true]').getByLabel('正文，向下滚动阅读')).toContainText(source.quote);await expect(page.getByRole('button',{name:'返回笔记',exact:true})).toBeVisible();
});

test('composer mentions persist the Bot and chosen source without auto-sending, then pass explicit context',async({page,request})=>{
  const source=await sourceFixture(page,request),note=await openNote(page,request),input=page.getByLabel('给 Note Bot 的要求'),bots=await rpc(request,'reader_note_bots');let sent:any;
  await page.route('**/api/tool',async route=>{const data=route.request().postDataJSON();if(data.name!=='reader_chat_send')return route.continue();sent=data.arguments;const session=await rpc(request,'reader_chat_get',{id:sent.id});await route.fulfill({json:{content:[],_meta:{reader:{...session,status:'idle',revision:session.revision+1,messages:[]}}}});});
  await input.fill('请根据 @提及来源验收');await input.press('Tab');await expect(page.getByRole('button',{name:'查看引用 '+source.title})).toBeVisible();await input.pressSequentially('整理 @'+bots.bots.at(-1).name);await input.press('Tab');await expect(page.getByLabel('指派 Note Bot')).toHaveValue(bots.bots.at(-1).id);expect(sent).toBeUndefined();
  await expect(input).toHaveValue(/请根据.*整理/);
  await expect.poll(async()=>(await rpc(request,'reader_chat_list',{noteId:note.id,allNoteSessions:true}))[0]).toMatchObject({draftSourceIds:[source.id],draft:expect.stringMatching(/请根据.*整理/)});await page.reload();await page.getByRole('tab',{name:'书库',exact:true}).click();await page.locator(`[data-note-id="${note.id}"] .library-open`).click();await expect(input).toHaveValue(/请根据.*整理/);await expect(page.getByRole('button',{name:'查看引用 '+source.title})).toBeVisible();await expect(page.getByLabel('指派 Note Bot')).toHaveValue(bots.bots.at(-1).id);
  await input.press('Enter');await expect.poll(()=>sent?.sourceIds).toEqual([source.id]);expect(sent.botId).toBe(bots.bots.at(-1).id);
});

test('menus leave on Tab, dialogs cycle focus, and model Escape closes only its own layer',async({page,request})=>{
  await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click();const add=page.getByRole('button',{name:'新建',exact:true});await add.click();await expect(page.getByRole('menuitem',{name:'笔记',exact:true})).toBeFocused();await page.keyboard.press('Tab');await expect(page.getByRole('menu')).toHaveCount(0);await expect(page.getByLabel('搜索书籍、笔记和文件夹')).toBeFocused();
  await add.click();await page.getByRole('menuitem',{name:'文件夹',exact:true}).click();const dialog=page.getByRole('dialog',{name:'新建文件夹'});await expect(dialog.getByLabel('名称')).toBeFocused();await dialog.getByLabel('名称').fill('不要创建的验收草稿');await dialog.getByRole('button',{name:'完成',exact:true}).focus();await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'关闭',exact:true})).toBeFocused();await page.keyboard.press('Shift+Tab');await expect(dialog.getByRole('button',{name:'完成',exact:true})).toBeFocused();await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(add).toBeFocused();
  const settings=await openSettings(page,'Note Bots');const model=settings.getByRole('button',{name:'选择模型'});await model.click();await expect(page.getByRole('menu',{name:'模型'})).toBeVisible();await page.keyboard.press('Escape');await expect(page.getByRole('menu',{name:'模型'})).toHaveCount(0);await expect(model).toBeFocused();await expect(settings).toBeVisible();await model.click();await page.keyboard.press('Tab');await expect(page.getByRole('menu',{name:'模型'})).toHaveCount(0);await expect(settings).toBeVisible();await expect(model).not.toBeFocused();
});

test('comment Escape keeps the draft and returns focus to the note',async({page,request})=>{
  await openNote(page,request,'source');const editor=page.locator('[data-visible=true]').getByLabel('笔记正文');await editor.fill('需要评论的内容');await editor.press('ControlOrMeta+A');await page.getByRole('toolbar',{name:'笔记选区操作'}).getByRole('button',{name:'评论',exact:true}).click();const comments=page.getByRole('dialog',{name:'笔记评论'});await comments.getByLabel('评论内容').fill('尚未提交的评论');await page.keyboard.press('Escape');await expect(comments).toHaveCount(0);await expect(editor).toBeFocused();await editor.press('ControlOrMeta+A');await page.getByRole('toolbar',{name:'笔记选区操作'}).getByRole('button',{name:'评论',exact:true}).click();await expect(comments.getByLabel('评论内容')).toHaveValue('尚未提交的评论');
});

// Exercise the in-page HTML select on every platform. Headless macOS dismisses
// the external OS menu on its own before the keyboard event reaches it.
for(const picker of process.platform==='darwin'?['in-page']:['system','in-page']){
test(`native select Escape inside a dialog does not cancel the dialog itself (${picker})`,async({page,request})=>{
  const note=(await rpc(request,'reader_note_create',{title:'原生下拉键盘验收 '+picker,body:'原文',folderId:null,tags:[],imageIds:[],sourceIds:[]})).value;await rpc(request,'reader_folder_save',{name:'键盘目标文件夹 '+picker,parentId:null});await page.goto('/');await page.getByRole('tab',{name:'书库',exact:true}).click();await page.locator(`[data-note-id="${note.id}"]`).getByRole('button',{name:'管理 '+note.title}).click();await page.getByRole('menuitem',{name:'移动',exact:true}).click();const dialog=page.getByRole('dialog',{name:'移动到'}),select=dialog.getByLabel('目标文件夹');
  if(picker==='in-page')await page.addStyleTag({content:'select, ::picker(select) { appearance: base-select; }'});
  await select.focus();
  await select.press('Space');
  await expect(dialog.locator('select:open')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog.locator('select:open')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
}

for(const width of [1280,390,320])test(`mention placement and empty-result keyboard flow fit at ${width}`,async({page,request})=>{
  await page.setViewportSize({width,height:860});await openNote(page,request,'source');const editor=page.locator('[data-visible=true]').getByLabel('笔记正文'),input=page.getByLabel('给 Note Bot 的要求');await editor.fill(Array.from({length:30},(_,i)=>`第 ${i+1} 行原创笔记。`).join('\n')+'\n');await editor.press('ControlOrMeta+A');await editor.press('ArrowRight');await editor.pressSequentially('@');const picker=page.locator('[data-visible=true] .note-mention-picker');await expect(picker).toBeVisible();const box=await picker.boundingBox();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.y).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(width);expect(box!.y+box!.height).toBeLessThanOrEqual(860);await page.screenshot({path:`artifacts/mentions-body-${width}.png`});await editor.press('Escape');
  await input.fill('@');await expect(picker).toBeVisible();const compose=await input.boundingBox(),menu=await picker.boundingBox();expect(menu!.y+menu!.height).toBeLessThanOrEqual(compose!.y);await page.screenshot({path:`artifacts/mentions-composer-${width}.png`});
  await page.locator('[data-visible=true]').getByLabel('笔记标题',{exact:true}).click();await expect(picker).toHaveCount(0);await input.click();await input.pressSequentially('xyz不存在的角色');await expect(picker).toBeVisible();await expect(picker).toContainText('没有匹配内容');let sends=0;page.on('request',req=>{if(req.url().endsWith('/api/tool')&&req.postDataJSON()?.name==='reader_chat_send')sends++;});await input.press('Enter');expect(sends).toBe(0);await input.press('Tab');await expect(picker).toHaveCount(0);await expect(page.getByRole('button',{name:'对话附件与操作'})).toBeFocused();await expect(input).toHaveValue('@xyz不存在的角色');
  await input.fill('@');await expect(picker).toBeVisible();await input.press('Shift+Enter');await expect(picker).toHaveCount(0);await expect(input).toHaveValue('@\n');expect(sends).toBe(0);
});

test('reading history closes before the conversation and preserves its draft',async({page,request})=>{
  await sourceFixture(page,request);await page.getByRole('button',{name:'打开阅读对话',exact:true}).click();const chat=page.getByRole('dialog',{name:'阅读对话',exact:true}),input=chat.getByLabel('阅读问题',{exact:true});await expect(input).toBeEnabled();await input.fill('历史菜单关闭后保留这段草稿');const trigger=chat.getByRole('button',{name:'阅读对话记录',exact:true});await trigger.click();await expect(chat.getByRole('menu',{name:'阅读对话记录'})).toBeVisible();await page.keyboard.press('Escape');await expect(chat.getByRole('menu')).toHaveCount(0);await expect(chat).toBeVisible();await expect(trigger).toBeFocused();await trigger.click();await page.keyboard.press('Tab');await expect(chat.getByRole('menu')).toHaveCount(0);await expect(chat.getByRole('button',{name:'新话题',exact:true})).toBeFocused();const settings=await openSettings(page,'外观');await page.keyboard.press('Escape');await expect(settings).toBeHidden();await expect(chat).toBeVisible();await input.focus();await input.evaluate(element=>element.blur());await page.keyboard.press('Escape');await expect(chat).toHaveCount(0);await page.getByRole('button',{name:'继续阅读对话'}).click();await expect(input).toHaveValue('历史菜单关闭后保留这段草稿');
});

test('Escape closes note navigation after focus moves back into the editor',async({page,request})=>{
  await openNote(page,request,'source');const editor=page.locator('[data-visible=true]').getByLabel('笔记正文'),toggle=page.getByRole('button',{name:'主导航',exact:true});await editor.fill('保留正文');await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','true');await editor.focus();await editor.press('Escape');await expect(toggle).toHaveAttribute('aria-expanded','false');await expect(toggle).toBeFocused();await expect(editor).toHaveValue('保留正文');
});
