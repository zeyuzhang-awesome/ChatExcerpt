// Offline regression fixture. No access to browser profiles, real chats or extension storage.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const src = path.resolve(__dirname, 'extension');
(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || chromium.executablePath(),headless:true});
  try {
    const p = await browser.newPage({offline:true});
    p.setDefaultTimeout(4000);
    const errors = [];
    p.on('pageerror', e => errors.push(String(e)));
    await p.route('**/*', r => r.fulfill({contentType:'text/html', body:'<html><body></body></html>'}));
    await p.goto('https://fixture.invalid/c/abc');
    await p.setContent(`
      <div data-turn="user"><p id="user">提问</p></div>
      <div data-virtualized-turn id="placeholder"></div>
      <div data-virtualized-turn data-turn-response="answer"><div data-chatgpt-assistant-response>
      <div data-response-body="new"><div data-chatgpt-selection-message-id="new"><p id="new">回答里的原句</p><b id="tail">跨段落</b></div></div>
      <button id="actions">复制</button></div></div>
      <div data-message-author-role="assistant" data-message-id="old"><p id="old">回答里的原句</p></div>
      <article aria-label="ChatGPT"><p id="legacy">旧回复</p></article>`);
    await p.evaluate(() => {
      window.db = {cgptNotebookItems:[]};
      window.chrome.storage = {
        local:{get:async()=>structuredClone(db),set:async obj=>{
          if(window.fail) throw Error('fixture write failure');
          Object.assign(db, structuredClone(obj));
          window.changed(obj,'local');
        }},
        onChanged:{addListener:f=>window.changed=f}
      };
      window.chrome.runtime = {sendMessage:async()=>{},onMessage:{addListener:f=>window.message=f}};
      window.jump = item => new Promise(resolve => window.message({type:'JUMP_TO_ANCHOR',item},{},resolve));
    });
    await p.addStyleTag({path:path.join(src,'content.css')});
    await p.addStyleTag({path:path.join(src,'marks.css')});
    await p.addScriptTag({path:path.join(src,'marks.js')});
    await p.addScriptTag({path:path.join(src,'content.js')});
    const fab = p.locator('#cgpt-note-fab');
    const select = async (id, end=id) => {
      await p.evaluate(([a,b])=>{
        const start=document.getElementById(a).firstChild, last=document.getElementById(b).firstChild;
        getSelection().setBaseAndExtent(start,0,last,last.length);
        start.parentElement.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
      },[id,end]);
      await p.waitForTimeout(40);
      return fab.isVisible();
    };
    for (const id of ['user','actions']) assert.equal(await select(id),false,id);
    assert.equal(await select('new','old'),false);
    for(const id of ['old','legacy']) assert.ok(await select(id),id);
    assert.ok(await select('new','tail'));
    assert.ok(await select('new'));
    await fab.click();
    assert.equal(await p.locator('.cgpt-note-preview').textContent(),'回答里的原句');
    // Formatting can be combined, turned off, or changed on existing excerpts.
    const mark = key => p.locator('[data-mark="'+key+'"]');
    assert.equal(await mark('yellow').getAttribute('aria-pressed'),'true');
    assert.equal(await mark('purple').isVisible(),false);
    await mark('more').click();
    await mark('purple').click();
    assert.equal(await mark('purple').getAttribute('aria-pressed'),'true');
    await mark('more').click();
    await mark('blue').click();
    await mark('blue').click();
    assert.equal(await mark('blue').getAttribute('aria-pressed'),'false');
    await mark('yellow').click();
    await mark('redText').click();
    await mark('underline').click();
    assert.equal(await mark('redText').getAttribute('aria-pressed'),'true');
    assert.equal(await mark('underline').getAttribute('aria-pressed'),'true');
    for(const [width,height] of [[340,330],[312,228],[560,410]]){
      await p.setViewportSize({width,height});
      await p.waitForTimeout(100);
      const box=await p.locator('[data-action=save]').boundingBox();
      assert.ok(box.y>=0 && box.x>=0 && box.y+box.height<=height && box.x+box.width<=width);
    }
    await p.setViewportSize({width:1280,height:720});
    await p.fill('.cgpt-note-comment','test');
    await p.evaluate(()=>window.fail=true);
    await p.click('[data-action=save]');
    assert.equal(await p.inputValue('.cgpt-note-comment'),'test');
    await p.evaluate(()=>window.fail=false);
    await p.click('[data-action=save]');
    await p.waitForSelector('.cgpt-note-saved-badge');
    const item=await p.evaluate(()=>db.cgptNotebookItems[0]);
    assert.equal(item.anchor.messageId,'new');
    assert.equal(item.comment,'test');
    assert.equal(item.highlightColor,'yellow');
    assert.equal(item.redText,true);
    assert.equal(item.underline,true);
    await p.waitForFunction(()=>['yellow','redText','underline'].every(name=>CSS.highlights.has('cgpt-note-saved-'+name)));
    assert.equal(await p.locator('.cgpt-note-saved-badge').count(),1);
    assert.ok(await select('new'));
    await fab.click();
    await p.click('[data-action=save]');
    assert.equal(await p.evaluate(()=>db.cgptNotebookItems.length),1);
    console.log('PASS selection, exclusions, mixed layouts, failed write, retry, deduplication and badge');
    await p.evaluate(()=>{
      document.querySelector('[data-response-body]').innerHTML='<strong>回答里的原句</strong>';
      document.querySelector('[data-message-id]').before(document.querySelector('article'));
    });
    await p.waitForFunction(()=>[...CSS.highlights.get('cgpt-note-saved-yellow')||[]][0]?.startContainer.parentElement.tagName==='STRONG');
    const highlighted = () => p.evaluate(()=>[...CSS.highlights.get('cgpt-note-source')][0].startContainer.parentElement.closest('[data-response-body],[data-message-id]').getAttribute('data-response-body')||'old');
    assert.ok((await p.evaluate(x=>jump(x),item)).ok);
    assert.equal(await highlighted(),'new');
    item.anchor.messageId='old';
    assert.ok((await p.evaluate(x=>jump(x),item)).ok);
    assert.equal(await highlighted(),'old');
    item.anchor.messageId='virtual';
    item.anchor.turnIndex=0;
    await p.evaluate(()=>{
      const t=document.querySelector('#placeholder');
      t.scrollIntoView=()=>setTimeout(()=>t.innerHTML='<div data-turn-response="answer"><div data-response-body="virtual">回答里的原句</div></div>',60);
    });
    assert.ok((await p.evaluate(x=>jump(x),item)).ok);
    assert.equal(await highlighted(),'virtual');
    await p.evaluate(()=>{
      document.body.innerHTML='<div data-app-action-timeline-scroll style="overflow:auto;height:300px"><div style="height:9000px"></div><div data-virtualized-turn data-turn-response="answer"><div data-response-body="other">回答里的原句</div></div></div>';
      const pane=document.body.firstChild;
      pane.scrollTop=9000;
      pane.onscroll=()=>{
        if(pane.scrollTop<8600) pane.innerHTML='<div data-virtualized-turn data-turn-response="answer"><div data-response-body="sliding">回答里的原句</div></div>';
      };
    });
    item.anchor.messageId='sliding';
    assert.ok((await p.evaluate(x=>jump(x),item)).ok);
    assert.equal(await highlighted(),'sliding');
    await p.evaluate(()=>{
      document.body.innerHTML='<div data-turn-response="answer"><div data-response-body="other">回答里的原句</div></div>';
      setTimeout(()=>document.querySelector('[data-response-body]').setAttribute('data-response-body','late'),350);
    });
    item.anchor.messageId='late';
    assert.ok((await p.evaluate(x=>jump(x),item)).ok);
    assert.equal(await highlighted(),'late');
    console.log('PASS same-tab delayed reply retry');
    assert.deepEqual(errors,[]);
    console.log('PASS re-render, exact jump, repeated quotes across IDs and virtualized turns');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
