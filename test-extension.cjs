// Optional integration test for recent Chromium builds with Extensions.loadUnpacked.
// Uses a disposable offline profile, real extension storage and synthetic pages.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
  const dir=path.resolve(__dirname,'extension');
  const ctx=await chromium.launchPersistentContext('',{
    executablePath:process.env.CHROME_PATH || chromium.executablePath(), headless:true, offline:true,
    ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging']
  });
  try{
    ctx.setDefaultTimeout(8000);
    const browser=await ctx.browser().newBrowserCDPSession();
    const {id}=await browser.send('Extensions.loadUnpacked',{path:dir});
    const ext='chrome-extension://'+id+'/';
    const worker=ctx.serviceWorkers().find(w=>w.url().startsWith(ext)) ||
      await ctx.waitForEvent('serviceworker',w=>w.url().startsWith(ext));
    const panel=await ctx.newPage(),chat=await ctx.newPage();
    const errors=[];
    for(const p of [panel,chat])p.on('pageerror',e=>errors.push(e.message));
    await panel.setViewportSize({width:355,height:830});
    await panel.goto(ext+'sidepanel.html');
    await panel.waitForFunction(async()=>!!(await chrome.storage.local.get('cgptNotebookMeta')).cgptNotebookMeta);
    const legacy={id:'legacy',highlightColor:'purple',quote:{text:'旧摘录'},comment:'旧版批注',source:{title:'示例',url:'https://chatgpt.com/c/legacy'}};
    await worker.evaluate(async old=>chrome.storage.local.set({
      cgptNotebookItems:[old],
      cgptNotebookNotes:[{id:'one',title:'测试笔记',blocks:[{itemId:old.id,blockId:'block',snapshot:old}]}]
    }),legacy);
    await panel.reload();
    await panel.waitForSelector('.card');
    const items=()=>worker.evaluate(async()=> (await chrome.storage.local.get('cgptNotebookItems')).cgptNotebookItems);
    assert.deepEqual(await items(),[legacy]);
    await panel.click('[data-a=edit]');
    const tool=k=>'[data-mark="'+k+'"]';
    assert.equal(await panel.getAttribute(tool('purple'),'aria-pressed'),'true');
    await panel.click(tool('purple'));
    await panel.click(tool('redText'));
    await panel.click(tool('underline'));
    await panel.click('[data-save]');
    await panel.waitForSelector('.editbox',{state:'detached'});
    const [edited]=await items();
    assert.equal(edited.highlightColor,'none');
    assert.ok(edited.redText && edited.underline && edited.comment===legacy.comment);
    console.log('PASS legacy note untouched on load, purple, no fill, red and underline');
    await ctx.route('https://chatgpt.com/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><title>Sample</title><div data-turn-response="answer"><div data-response-body="demo"><p id="sample">中断优先级与中断嵌套 TXD/RXD &amp; 中文。</p></div></div>'}));
    await chat.setViewportSize({width:365,height:420});
    await chat.goto('https://chatgpt.com/c/offline-demo');
    await chat.waitForSelector('#cgpt-note-fab',{state:'attached'});
    await chat.evaluate(()=>{const el=document.querySelector('#sample');getSelection().selectAllChildren(el);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));});
    await chat.click('#cgpt-note-fab');
    for(const key of ['blue','redText','underline'])await chat.click(tool(key));
    await chat.fill('.cgpt-note-comment','专属关键词');
    await chat.click('[data-action=save]');
    await chat.waitForSelector('.cgpt-note-saved-badge');
    await chat.reload();
    await chat.waitForSelector('.cgpt-note-saved-badge');
    await panel.selectOption('#colorFilter','blue');
    await panel.waitForSelector('.card .color-blue');
    assert.equal(await panel.locator('.card').count(),1);
    await panel.selectOption('#colorFilter','underline');
    assert.equal(await panel.locator('.card').count(),2);
    await panel.fill('#search','专属关键词');
    assert.equal(await panel.locator('.card').count(),1);
    await chat.close();
    const next=ctx.waitForEvent('page');
    await panel.click('[data-a=jump]');
    const source=await next;
    await source.waitForFunction(()=>CSS.highlights.has('cgpt-note-source'));
    assert.ok(source.url().endsWith('/c/offline-demo'));
    console.log('PASS selection, persistence, filtering, search and jump via service worker');
    async function download(format) {
      const event=panel.waitForEvent('download');
      await panel.click('#exportBtn');
      await panel.click('[data-format='+format+']');
      const file=await event;
      assert.ok(file.suggestedFilename().endsWith('.'+format));
      return fs.readFileSync(await file.path());
    }
    const backup=await download('json');
    const obj=JSON.parse(backup);
    assert.equal(obj.items.length,2);
    assert.equal(obj.notes[0].blocks[0].snapshot.highlightColor,'purple');
    assert.ok(obj.items[0].redText && obj.items[0].underline);
    const word=await download('docx');
    assert.equal(word.toString('utf8',0,2),'PK');
    // zipStore writes uncompressed XML parts.
    for(const needle of ['word/document.xml','中断优先级与中断嵌套','&amp; 中文','<w:u w:val="single"/>','C81929','BEDFFF','专属关键词'])assert.ok(word.includes(needle),needle);
    assert.ok(!word.includes('altChunk') && !word.includes('旧摘录'));
    await panel.click('#noteTab');
    const notes=await download('docx');
    assert.ok(notes.includes('测试笔记') && notes.includes('旧摘录') && notes.includes('E4D2FF'));
    await worker.evaluate(()=>chrome.storage.local.set({cgptNotebookItems:[],cgptNotebookNotes:[]}));
    await panel.waitForSelector('.note-card',{state:'detached'});
    panel.once('dialog',d=>d.accept());
    await panel.setInputFiles('#importFile',{name:'example.json',mimeType:'application/json',buffer:backup});
    await panel.click('#dialogConfirm');
    await panel.waitForSelector('.note-card');
    const restored=await items();
    assert.equal(restored.length,2);
    assert.ok(restored.some(i=>i.redText && i.underline && i.highlightColor==='blue'));
    assert.ok(restored.some(i=>i.redText && i.underline && i.highlightColor==='none'));
    assert.deepEqual(errors,[]);
    console.log('PASS native Word excerpts and notes, backup and restore');
  }finally{await ctx.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
