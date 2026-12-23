(() => {
  const isChinese = /^zh/i.test(chrome.i18n?.getUILanguage() || navigator.language);
  const tr = (zh, en) => isChinese ? zh : en;
  const STORAGE_KEY = 'cgptNotebookItems';
  const META_KEY = 'cgptNotebookMeta';
  const PREFS_KEY = 'cgptNotebookPrefs';
  const SCHEMA_VERSION = 4;
  const HIGHLIGHT_COLORS = new Set(['yellow','green','blue','pink','purple']);
  let persistentHighlightTimer = null;
  let persistentHighlightGeneration = 0;
  let lastObservedUrl = location.href;
  let jumpController;
  let jumpHighlightTimer;
  let pendingCapture = null;
  let savedRange = null;
  let savedBadgeEntries = [];
  let savedBadgeRaf = 0;
  let saving = false;
  const answerSelector = '[data-chatgpt-assistant-response], [data-turn-response="answer"], [data-message-author-role="assistant"], [data-turn="assistant"], article[aria-label*="ChatGPT" i], article[aria-label*="assistant" i]';
  const bodySelector = '[data-response-body], [data-message-author-role="assistant"]';
  const excludedSelector = '[data-message-author-role="user"], [data-turn="user"], [inert], [aria-hidden="true"], [contenteditable="true"], textarea, input, button';

  const fab = el('button', { id: 'cgpt-note-fab', textContent: tr('收藏摘录', 'Save excerpt') });
  const editor = el('div', { id: 'cgpt-note-editor' });
  editor.innerHTML = `
    <div class="cgpt-note-preview"></div>
    <textarea class="cgpt-note-comment" placeholder="${tr('写批注（可留空）', 'Add a note (optional)')}"></textarea>
    <input class="cgpt-note-folder" placeholder="${tr('文件夹 / Project（例如：技术）', 'Folder or project (e.g. Photography)')}" />
    <input class="cgpt-note-tags" placeholder="${tr('标签，用逗号分隔（例如：光学, 求职）', 'Comma-separated tags (e.g. light, focus)')}" />
    <select class="cgpt-note-color" title="${tr('重新打开原会话时的持久高亮颜色', 'Highlight color when revisiting the chat')}">
      <option value="yellow">${tr('黄色高亮', 'Yellow')}</option><option value="green">${tr('绿色高亮', 'Green')}</option><option value="blue">${tr('蓝色高亮', 'Blue')}</option><option value="pink">${tr('粉色高亮', 'Pink')}</option><option value="purple">${tr('紫色高亮', 'Purple')}</option>
    </select>
    <div class="cgpt-note-row"><button class="secondary" data-action="cancel">${tr('取消', 'Cancel')}</button><button class="primary" data-action="save">${tr('保存', 'Save')}</button></div>`;
  const toast = el('div', { id: 'cgpt-note-toast' });
  const savedLayer = el('div', { id: 'cgpt-note-saved-layer' });
  document.documentElement.append(fab, editor, toast, savedLayer);

  document.addEventListener('mouseup', handleSelection, true);
  document.addEventListener('keyup', (e) => {
    if (e.key === 'Escape') hideAll();
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    handleSelection();
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (!fab.contains(e.target) && !editor.contains(e.target)) fab.style.display = 'none';
  }, true);

  fab.addEventListener('mousedown', (e) => e.preventDefault());
  fab.addEventListener('click', () => openEditor().catch(error => {
    console.warn(tr('摘录编辑器打开失败', 'Could not open the editor'), error);
    showToast(tr('无法打开摘录，请刷新当前对话后重试', 'Refresh this chat and try saving again.'));
  }));
  editor.querySelector('[data-action="cancel"]').addEventListener('click', hideAll);
  editor.querySelector('[data-action="save"]').addEventListener('click', saveCapture);
  editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveCapture(); }
    if (e.key === 'Escape') { e.preventDefault(); hideAll(); }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'JUMP_TO_ANCHOR') {
      locateAndHighlight(message.item, message.opening).then(sendResponse, error => {
        console.warn(tr('原句定位失败', 'Could not find the passage'), error);
        showToast(tr('原句定位失败，请刷新页面后重试', 'Could not locate this passage. Refresh and retry.'));
        sendResponse({ ok:false, reason:'error' });
      });
      return true;
    }
    if (message?.type === 'REFRESH_SAVED_HIGHLIGHTS') {
      schedulePersistentHighlights(80);
      sendResponse?.({ ok:true });
      return true;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[STORAGE_KEY] || changes[PREFS_KEY])) schedulePersistentHighlights(120);
  });

  window.addEventListener('scroll', scheduleSavedBadgePosition, true);
  window.addEventListener('resize', scheduleSavedBadgePosition, true);

  setInterval(() => {
    if (location.href !== lastObservedUrl) {
      if (new URL(lastObservedUrl).pathname !== location.pathname) hideAll();
      lastObservedUrl = location.href;
      clearPersistentHighlights();
      clearSavedBadges();
      schedulePersistentHighlights(900);
    }
  }, 700);

  const pageObserver = new MutationObserver((mutations) => {
    if (mutations.every(isExtensionOwnedMutation)) return;
    schedulePersistentHighlights(280);
  });
  pageObserver.observe(document.documentElement, { childList:true, subtree:true, attributes:true,
    attributeFilter:['data-response-body','data-message-author-role','data-turn-response','data-chatgpt-assistant-response','inert'] });

  schedulePersistentHighlights(900);

  function isExtensionOwnedMutation(mutation) {
    const node = mutation?.target;
    const elNode = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return !!elNode?.closest?.('#cgpt-note-fab, #cgpt-note-editor, #cgpt-note-toast, #cgpt-note-saved-layer');
  }

  function handleSelection() {
    setTimeout(() => {
      if (editor.style.display === 'block') return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return hideFab();
      const text = selection.toString().trim();
      if (!text) return hideFab();
      const range = selection.getRangeAt(0);
      const messageRoot = selectedAnswer(range);
      if (!messageRoot) return hideFab();
      const rect = range.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return hideFab();
      savedRange = range.cloneRange();
      fab.style.display = 'block';
      positionPopup(fab, rect.right + 8, rect.bottom + 7);
    }, 0);
  }

  function positionPopup(node, left, top) {
    node.style.left = Math.max(10, Math.min(left, innerWidth - node.offsetWidth - 10)) + 'px';
    node.style.top = Math.max(10, Math.min(top, innerHeight - node.offsetHeight - 10)) + 'px';
  }

  function fitPopups() {
    for (const node of [editor, fab]) {
      if (node.style.display === 'block') positionPopup(node, node.offsetLeft, node.offsetTop);
    }
  }
  window.addEventListener('resize', fitPopups);
  new ResizeObserver(fitPopups).observe(editor);

  async function openEditor() {
    if (!savedRange) return;
    const messageRoot = selectedAnswer(savedRange);
    if (!messageRoot || !savedRange.toString().trim()) {
      hideFab();
      return showToast(tr('原文已更新，请重新选中', 'The answer changed. Select the passage again.'));
    }
    pendingCapture = buildCapture(savedRange, messageRoot);
    const rect = savedRange.getBoundingClientRect();
    editor.querySelector('.cgpt-note-preview').textContent = pendingCapture.quote.text.slice(0, 500);
    const prefs = (await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {};
    editor.querySelector('.cgpt-note-comment').value = '';
    editor.querySelector('.cgpt-note-folder').value = pendingCapture.source.project || prefs.lastFolder || '';
    editor.querySelector('.cgpt-note-tags').value = '';
    editor.querySelector('.cgpt-note-color').value = normalizeHighlightColor(prefs.lastColor || 'yellow');
    editor.style.display = 'block';
    editor.scrollTop = 0;
    positionPopup(editor, rect.left, rect.bottom + 10);
    fab.style.display = 'none';
    setTimeout(() => editor.querySelector('.cgpt-note-comment').focus(), 0);
  }

  async function saveCapture() {
    if (!pendingCapture || saving) return;
    saving = true;
    const saveButton = editor.querySelector('[data-action="save"]');
    saveButton.disabled = true;
    try {
      await persistCapture();
    } catch (error) {
      console.warn(tr('摘录保存失败', 'Could not save the excerpt'), error);
      showToast(tr('未能保存，批注已保留。请先复制批注再重试', 'Save failed. Copy your annotation before trying again.'));
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  }

  async function persistCapture() {
    const comment = editor.querySelector('.cgpt-note-comment').value.trim();
    const folder = editor.querySelector('.cgpt-note-folder').value.trim() || tr('未分类', 'Unfiled');
    const tags = editor.querySelector('.cgpt-note-tags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    const highlightColor = normalizeHighlightColor(editor.querySelector('.cgpt-note-color').value);
    const item = {
      schemaVersion: SCHEMA_VERSION,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      comment, folder: normalizeFolder(folder), tags: uniqueTags(tags), highlightColor,
      ...pendingCapture
    };
    const data = await chrome.storage.local.get([STORAGE_KEY, PREFS_KEY, META_KEY]);
    const items = data[STORAGE_KEY] === undefined ? [] : data[STORAGE_KEY];
    if (!Array.isArray(items)) throw new Error(tr('摘录库格式异常，已停止写入', 'Invalid library format. No changes were saved.'));
    const duplicate = items.some(x => sameSavedExcerpt(x, item));
    if (duplicate) { showToast(tr('这段内容已经收藏过', 'Already saved')); hideAll(); return; }
    items.unshift(item);
    const previousPrefs = data[PREFS_KEY] || {};
    await chrome.storage.local.set({
      [STORAGE_KEY]: items,
      [META_KEY]: { ...data[META_KEY], schemaVersion: SCHEMA_VERSION, updatedAt: new Date().toISOString() },
      [PREFS_KEY]: { ...previousPrefs, lastFolder: item.folder, lastColor: item.highlightColor, persistentHighlights: previousPrefs.persistentHighlights !== false }
    });
    showToast(tr('已收藏，可从扩展侧栏查看', 'Saved. Open the sidebar to view it.'));
    hideAll();
    chrome.runtime.sendMessage({ type: 'NOTE_SAVED' }).catch(() => {});
  }

  function buildCapture(range, messageRoot) {
    const fragment = range.cloneContents();
    const wrapper = document.createElement('div');
    wrapper.append(fragment);
    enrichMath(wrapper);
    annotateCodeLanguage(wrapper);
    const html = sanitizeHtml(wrapper);
    const rawSelection = range.toString();
    const leading = rawSelection.length - rawSelection.trimStart().length;
    const trailing = rawSelection.length - rawSelection.trimEnd().length;
    const text = rawSelection.trim();
    const messageText = messageRoot.textContent || '';
    const rawStart = getRangeStartOffset(messageRoot, range);
    const selectedStart = rawStart + leading;
    const selectedEnd = Math.max(selectedStart, rawStart + rawSelection.length - trailing);
    const prefix = messageText.slice(Math.max(0, selectedStart - 180), selectedStart);
    const suffix = messageText.slice(selectedEnd, selectedEnd + 180);
    const contextBefore = messageText.slice(Math.max(0, selectedStart - 600), selectedStart);
    const contextAfter = messageText.slice(selectedEnd, selectedEnd + 600);
    const assistantMessages = getAssistantMessages();
    const ordinal = assistantMessages.indexOf(messageRoot);
    const messageId = answerId(messageRoot);
    const turn = messageRoot.closest('[data-virtualized-turn]');
    const scroller = turn?.closest('[data-app-action-timeline-scroll], .thread-scroll-container');
    return {
      quote: { text, html, markdown: htmlToMarkdown(wrapper), charStart: selectedStart, charEnd: selectedEnd },
      context: { before: contextBefore, after: contextAfter },
      assets: { offlineImageCount: 0, images: collectImages(wrapper) },
      anchor: {
        exact: text,
        prefix,
        suffix,
        messageId,
        scrollHint: scroller ? scroller.scrollTop : null,
        turnIndex: turn ? [...document.querySelectorAll('[data-virtualized-turn]')].indexOf(turn) : -1,
        messageOrdinal: ordinal,
        messageFingerprint: fingerprintMessage(messageText),
        messageLength: messageText.length,
        startPath: domPath(messageRoot, range.startContainer),
        startOffset: range.startOffset,
        endPath: domPath(messageRoot, range.endContainer),
        endOffset: range.endOffset
      },
      source: {
        url: location.href,
        origin: location.origin,
        title: document.title.replace(/\s*[-|]\s*ChatGPT.*$/i, '').trim() || document.title,
        project: inferProjectName(),
        conversationId: extractConversationId(location.pathname),
        capturedAt: new Date().toISOString()
      }
    };
  }

  function enrichMath(root) {
    [...root.querySelectorAll('.katex')].forEach(k => {
      const ann = k.querySelector('annotation[encoding="application/x-tex"]');
      const math = k.querySelector('math');
      const semantic = document.createElement('span');
      if (ann?.textContent) semantic.setAttribute('data-latex', ann.textContent.trim());
      if (k.closest('.katex-display') || math?.getAttribute('display') === 'block') semantic.setAttribute('data-math-display', '1');
      if (math) semantic.appendChild(math.cloneNode(true));
      else semantic.textContent = ann?.textContent || k.textContent || '';
      k.replaceWith(semantic);
    });
    root.querySelectorAll('math[display="block"]').forEach(m => m.setAttribute('data-math-display','1'));
  }

  function annotateCodeLanguage(root) {
    root.querySelectorAll('pre').forEach(pre => {
      const code = pre.querySelector('code');
      if (!code) return;
      const sourceCode = code.getAttribute('class') || '';
      const match = sourceCode.match(/(?:language-|lang-)([\w#+.-]+)/i);
      if (match) pre.setAttribute('data-code-language', match[1]);
    });
  }

  function collectImages(root) {
    return [...root.querySelectorAll('img')].map(img => ({
      src: img.getAttribute('src') || '',
      alt: img.getAttribute('alt') || '',
      width: Number(img.getAttribute('width')) || null,
      height: Number(img.getAttribute('height')) || null
    })).filter(x => x.src);
  }

  function sanitizeHtml(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll('script,style,iframe,object,embed,form,input,button,textarea,select,svg').forEach(n => n.remove());
    clone.querySelectorAll('*').forEach(n => {
      [...n.attributes].forEach(a => {
        const name = a.name.toLowerCase();
        if (name.startsWith('on')) n.removeAttribute(a.name);
        if (name === 'style' || name === 'class' || name === 'id' || name === 'srcset') n.removeAttribute(a.name);
        if (name === 'href' && /^javascript:/i.test(a.value)) n.removeAttribute(a.name);
        if (name === 'src' && !/^(https?:|data:image\/)/i.test(a.value)) n.removeAttribute(a.name);
      });
    });
    return clone.innerHTML;
  }

  function htmlToMarkdown(root) {
    const walk = (node, ctx={}) => {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      const latex = node.getAttribute?.('data-latex');
      if (latex) return node.getAttribute('data-math-display') === '1' ? `\n$$${latex}$$\n` : `$${latex}$`;
      const children = [...node.childNodes].map(n => walk(n, { ...ctx, tag })).join('');
      switch (tag) {
        case 'br': return '\n';
        case 'p': case 'div': return `${children}\n\n`;
        case 'strong': case 'b': return `**${children}**`;
        case 'em': case 'i': return `*${children}*`;
        case 'del': case 's': return `~~${children}~~`;
        case 'code': return ctx.tag === 'pre' ? children : `\`${children}\``;
        case 'pre': { const lang=node.getAttribute('data-code-language')||''; return `\n\`\`\`${lang}\n${node.textContent || ''}\n\`\`\`\n\n`; }
        case 'blockquote': return children.split('\n').map(x => x ? `> ${x}` : '>').join('\n') + '\n\n';
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return `${'#'.repeat(Number(tag[1]))} ${children}\n\n`;
        case 'li': return `${ctx.tag === 'ol' ? '1.' : '-'} ${children.trim()}\n`;
        case 'ul': case 'ol': return `${children}\n`;
        case 'a': return `[${children}](${node.getAttribute('href') || ''})`;
        case 'table': return tableToMarkdown(node) + '\n\n';
        case 'math': {
          const ann = node.querySelector?.('annotation[encoding="application/x-tex"]');
          return ann?.textContent ? `$${ann.textContent.trim()}$` : (node.textContent || '');
        }
        default: return children;
      }
    };
    return walk(root).replace(/\n{3,}/g, '\n\n').trim();
  }

  function tableToMarkdown(table) {
    const trs = [...table.querySelectorAll('tr')];
    const rows = trs.map(tr => [...tr.querySelectorAll(':scope > th, :scope > td')].map(c => (c.innerText || c.textContent || '').trim().replace(/\|/g, '\\|')));
    if (!rows.length) return '';
    const width = Math.max(...rows.map(r => r.length));
    rows.forEach(r => { while (r.length < width) r.push(''); });
    const hasHeader = !!trs[0]?.querySelector(':scope > th');
    const head = hasHeader ? rows[0] : Array(width).fill('');
    const body = hasHeader ? rows.slice(1) : rows;
    const sep = Array(width).fill('---');
    return [head, sep, ...body].map(r => `| ${r.join(' | ')} |`).join('\n');
  }

  async function searchVirtualTurns(item, stopped, deadline, pause) {
    const turns = () => [...document.querySelectorAll('[data-virtualized-turn]')];
    const initial = turns();
    if (!initial.length) return null;
    const scroller = initial[0].closest('[data-app-action-timeline-scroll], .thread-scroll-container');
    const start = scroller?.scrollTop;
    const tried = new WeakSet();
    const mounted = t => t.matches(answerSelector) || !!t.querySelector(answerSelector);
    const hint = item.anchor.turnIndex >= 0 ? item.anchor.turnIndex : item.anchor.messageOrdinal;
    const attempt = async (target) => {
      tried.add(target);
      target.scrollIntoView({block:'center',behavior:'instant'});
      for (let j=0; j<4 && !stopped(); j++) {
        await pause(110);
        const found = resolveItemRange(item, true);
        if (found || !target.isConnected || target.querySelector(answerSelector)?.textContent.trim()) return found;
      }
      return null;
    };
    if (scroller && Number.isFinite(item.anchor.scrollHint) && !stopped()) {
      scroller.scrollTo({top:item.anchor.scrollHint, behavior:'instant'});
      await pause(260);
      const hit = resolveItemRange(item);
      if (hit) return hit;
    } else if (initial[hint] && !mounted(initial[hint]) && !stopped()) {
      const found = await attempt(initial[hint]);
      if (found) return found;
    }
    // Long threads render only a sliding window. Re-read its edges after every
    // scroll; all of the previous nodes may have been replaced by then.
    for (const direction of [-1, 1]) {
      if (direction === 1 && scroller && !stopped() && Date.now() < deadline) {
        scroller.scrollTo({top:item.anchor.scrollHint ?? start,behavior:'instant'});
        await pause(200);
      }
      while (!stopped() && Date.now() < deadline) {
        const live = turns();
        if (!live.length) break;
        const target = live.find(t => !tried.has(t) && !mounted(t));
        if (target) {
          const hit = await attempt(target);
          if (hit) return hit;
          continue;
        }
        if (!scroller || !scroller.isConnected) break;
        const edge = direction < 0 ? live[0] : live.at(-1);
        const rect = edge.getBoundingClientRect();
        const frame = scroller.getBoundingClientRect();
        const delta = direction < 0 ? Math.min(rect.top - frame.top, 0) - frame.height * .8
                                    : Math.max(rect.bottom - frame.bottom, 0) + frame.height * .8;
        const before = scroller.scrollTop;
        scroller.scrollBy({top:delta,behavior:'instant'});
        await pause(240);
        const hit = resolveItemRange(item, true);
        if (hit) return hit;
        if (Math.abs(scroller.scrollTop - before) < 3) break;
        // A long reply can keep the same edge element for multiple screens.
        // Actual scroll progress and the deadline bound this search.
      }
    }
    if (scroller && !stopped()) scroller.scrollTo({top:start, behavior:'instant'});
    return null;
  }

  async function locateAndHighlight(item, opening=false) {
    if (!item?.anchor?.exact || !sameConversationSource(item.source)) return { ok:false, reason:'wrong-source' };
    jumpController?.abort();
    const controller = jumpController = new AbortController();
    const { signal } = controller;
    const cancel = () => controller.abort();
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const stopped = () => signal.aborted || !sameConversationSource(item.source);
    // Only an explicit jump may scroll to mount a virtualized answer.
    for (const type of ['wheel','pointerdown','keydown','touchstart']) {
      window.addEventListener(type, cancel, { once:true, capture:true, signal });
    }
    try {
      const deadline = Date.now() + (opening ? 22000 : 12000);
      let found;
      let readySince = 0;
      while (!stopped() && Date.now() < deadline) {
        const messages = getAssistantMessages();
        found = resolveItemRange(item, false, messages);
        if (messages.some(m => m.textContent.trim())) readySince ||= Date.now();
        else readySince = 0;
        // On first load the page replaces the initial transcript and restores
        // its scroll position. Wait for the live layout before moving it.
        if (readySince && Date.now() - readySince >= (opening ? 1600 : 0)) break;
        await pause(200);
      }
      if (stopped()) return { ok:false, reason:'cancelled' };
      if (!found) found = await searchVirtualTurns(item, stopped, Math.min(deadline, Date.now()+10000), pause);
      if (!found && !stopped() && Date.now()+700 < deadline) {
        await pause(700);
        if (stopped()) return { ok:false, reason:'cancelled' };
        found = resolveItemRange(item) || await searchVirtualTurns(item, stopped, deadline, pause);
      }
      if (stopped()) return { ok:false, reason:'cancelled' };
      found ||= resolveItemRange(item, true);
      if (!found?.range) {
        showToast(tr('未定位到原句，请滚动加载原回答后重试，或查看摘录上下文', 'Scroll to load the answer and retry, or open Context to read the saved text.'));
        return { ok:false, reason:'not-found' };
      }
      highlightRange(found.range);
      if (found.method === 'approx') showToast(tr('原文有变化，已定位到相近内容', 'The answer changed. Showing the closest match.'));
      return { ok:true, method:found.method, score:found.score ?? null };
    } finally {
      controller.abort();
    }
  }

  function resolveItemRange(item, allowApprox=false, messages=getAssistantMessages()) {
    const anchor = item?.anchor;
    if (!anchor?.exact) return null;
    const exact = normalizeText(anchor.exact);
    if (!exact) return null;
    const byId = anchor.messageId && messages.find(m => answerId(m) === anchor.messageId);
    // Mounted ordinals change as the user scrolls. Never use one alone as proof.
    const candidates = byId ? [byId] : messages.filter(m => !anchor.messageId || !answerId(m));
    let best = null;
    for (const m of candidates) {
      const sameText = fingerprintMessage(m.textContent || '') === anchor.messageFingerprint;
      if (sameText && anchor.startPath && anchor.endPath) {
        const direct = rangeFromDomPaths(m, anchor);
        if (direct && normalizeText(direct.toString()) === exact) {
          return { range:direct, method:'dom-path', score:200 };
        }
      }
      const found = findQuoteRange(m, anchor.exact, anchor.prefix, anchor.suffix, item.quote?.charStart ?? 0);
      if (found && (!best || found.score > best.score)) best = { ...found, method:'exact-context' };
      if (!found && allowApprox && (byId || sameText) && !best) {
        const near = findApproxQuoteRange(m, anchor.exact, item.quote?.charStart ?? 0);
        if (near) best = { ...near, method:'approx' };
      }
    }
    return best;
  }

  function schedulePersistentHighlights(delay=500) {
    clearTimeout(persistentHighlightTimer);
    const generation = ++persistentHighlightGeneration;
    persistentHighlightTimer = setTimeout(() => applyPersistentHighlights(generation).catch(error => {
      console.warn(tr('摘录高亮恢复失败', 'Could not restore highlights'), error);
    }), delay);
  }

  async function applyPersistentHighlights(generation) {
    const data = await chrome.storage.local.get([STORAGE_KEY, PREFS_KEY]);
    if (generation !== persistentHighlightGeneration) return;
    const prefs = data[PREFS_KEY] || {};
    const all = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
    const matching = all.filter(item => sameConversationSource(item?.source));
    clearPersistentHighlights();
    clearSavedBadges();
    if (!matching.length) return;
    const messages = getAssistantMessages();
    if (!messages.length) return;

    const canHighlight = !!(CSS?.highlights && window.Highlight);
    const highlightEnabled = prefs.persistentHighlights !== false;
    const groups = new Map([...HIGHLIGHT_COLORS].map(c => [c, []]));
    const messageState = new Map();

    for (const item of matching.slice(0, 400)) {
      const found = resolveItemRange(item, false, messages);
      const root = found?.range ? findAssistantMessageRoot(found.range.startContainer) : null;
      if (root) {
        const state = messageState.get(root) || { count:0, colors:new Set() };
        state.count += 1;
        state.colors.add(normalizeHighlightColor(item.highlightColor));
        messageState.set(root, state);
      }
      if (highlightEnabled && canHighlight && found?.range) groups.get(normalizeHighlightColor(item.highlightColor))?.push(found.range);
    }

    if (highlightEnabled && canHighlight) {
      for (const [color, ranges] of groups) {
        if (ranges.length) CSS.highlights.set(`cgpt-note-saved-${color}`, new Highlight(...ranges));
      }
    }
    renderSavedBadges(messageState);
  }

  function renderSavedBadges(messageState) {
    clearSavedBadges();
    for (const [root, state] of messageState) {
      const button = el('button', { className:'cgpt-note-saved-badge', textContent:`★ ${state.count}` });
      button.type='button';
      button.title=tr(`这条 ChatGPT 回复已有 ${state.count} 条收藏。点击打开摘录侧栏。`, `Saved passages in this answer — ${state.count}. Open the sidebar.`);
      button.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation();
        chrome.runtime.sendMessage({ type:'OPEN_SIDE_PANEL' }).catch(() => {});
      });
      savedLayer.appendChild(button);
      savedBadgeEntries.push({ root, button });
    }
    positionSavedBadges();
  }

  function clearSavedBadges() {
    savedBadgeEntries = [];
    savedLayer.replaceChildren();
  }

  function scheduleSavedBadgePosition() {
    if (savedBadgeRaf) return;
    savedBadgeRaf = requestAnimationFrame(() => { savedBadgeRaf=0; positionSavedBadges(); });
  }

  function positionSavedBadges() {
    for (const entry of savedBadgeEntries) {
      const rect = entry.root?.getBoundingClientRect?.();
      if (!rect || rect.bottom < 0 || rect.top > innerHeight || rect.width < 40) {
        entry.button.style.display='none';
        continue;
      }
      entry.button.style.display='block';
      const width=entry.button.offsetWidth || 34;
      const left=clamp(rect.right - width - 6, 6, innerWidth - width - 6);
      const top=clamp(rect.top + 6, 6, innerHeight - 26);
      entry.button.style.left=`${left}px`;
      entry.button.style.top=`${top}px`;
    }
  }

  function clearPersistentHighlights() {
    if (!CSS?.highlights) return;
    for (const color of HIGHLIGHT_COLORS) CSS.highlights.delete(`cgpt-note-saved-${color}`);
  }

  function nodeFromPath(root, path) {
    let cur = root;
    for (const index of path || []) {
      if (!cur?.childNodes?.[index]) return null;
      cur = cur.childNodes[index];
    }
    return cur;
  }

  function rangeFromDomPaths(root, anchor) {
    try {
      const a = nodeFromPath(root, anchor.startPath);
      const b = nodeFromPath(root, anchor.endPath);
      if (!a || !b) return null;
      const r = document.createRange();
      r.setStart(a, Math.min(anchor.startOffset || 0, a.nodeType === Node.TEXT_NODE ? (a.nodeValue?.length || 0) : a.childNodes.length));
      r.setEnd(b, Math.min(anchor.endOffset || 0, b.nodeType === Node.TEXT_NODE ? (b.nodeValue?.length || 0) : b.childNodes.length));
      return r;
    } catch { return null; }
  }

  function highlightRange(range) {
    const el = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
    el?.scrollIntoView({ behavior: 'instant', block: 'center' });
    if (CSS?.highlights && window.Highlight) {
      CSS.highlights.delete('cgpt-note-source');
      CSS.highlights.set('cgpt-note-source', new Highlight(range));
      clearTimeout(jumpHighlightTimer);
      jumpHighlightTimer = setTimeout(() => CSS.highlights.delete('cgpt-note-source'), 12000);
    } else {
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    }
  }

  function findQuoteRange(root, exact, prefix='', suffix='', expectedStart=0) {
    const { nodes, text, offsets } = flattenText(root);
    if (!text) return null;
    const exactNorm = normalizeTextWithMap(exact).norm;
    const data = normalizeTextWithMap(text);
    const starts = allIndices(data.norm, exactNorm);
    if (!starts.length) return null;
    let best = null;
    for (const ns of starts) {
      const ne = ns + exactNorm.length;
      const rawStart = data.map[ns] ?? 0;
      const rawEnd = (data.map[Math.max(ns, ne - 1)] ?? rawStart) + 1;
      const before = text.slice(Math.max(0, rawStart - 160), rawStart);
      const after = text.slice(rawEnd, rawEnd + 160);
      let score = 100;
      score += suffixScore(before, prefix) + suffixScore(after, suffix);
      score -= Math.min(35, Math.abs(rawStart - expectedStart) / 8);
      const range = charRangeFromFlat(nodes, offsets, rawStart, rawEnd);
      if (range && (!best || score > best.score)) best = { range, score };
    }
    return best;
  }

  function findApproxQuoteRange(root, exact, expectedStart=0) {
    const { nodes, text, offsets } = flattenText(root);
    const q = normalizeText(exact);
    if (!text || q.length < 36) return null;
    const probes = [q.slice(0, Math.min(48,q.length)), q.slice(-Math.min(48,q.length))];
    const data = normalizeTextWithMap(text);
    const a = data.norm.indexOf(probes[0]);
    if (a < 0) return null;
    const searchFrom = a + probes[0].length;
    const b = data.norm.indexOf(probes[1], Math.max(searchFrom, a));
    if (b < 0) return null;
    const normEnd = b + probes[1].length;
    const rawStart = data.map[a] ?? 0;
    const rawEnd = (data.map[Math.max(a, normEnd - 1)] ?? rawStart) + 1;
    const span = rawEnd - rawStart;
    if (span > Math.max(q.length * 1.8, q.length + 250)) return null;
    if (expectedStart && Math.abs(rawStart - expectedStart) > Math.max(500, q.length * 3)) return null;
    const range = charRangeFromFlat(nodes, offsets, rawStart, rawEnd);
    return range ? { range, score: 55 - Math.min(20, Math.abs(span - q.length) / 10) } : null;
  }

  function flattenText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes=[]; const offsets=[]; let text=''; let n;
    while ((n=walker.nextNode())) { offsets.push(text.length); nodes.push(n); text += n.nodeValue || ''; }
    return { nodes, offsets, text };
  }

  function charRangeFromFlat(nodes, offsets, start, end) {
    const locate = (pos, startEdge=false) => {
      for (let i=0;i<nodes.length;i++) {
        const len = nodes[i].nodeValue?.length || 0;
        if (pos < offsets[i] + len || (!startEdge && pos === offsets[i] + len)) return { node:nodes[i], offset: clamp(pos-offsets[i],0,len) };
      }
      const last=nodes[nodes.length-1]; return last ? {node:last, offset:last.nodeValue?.length||0} : null;
    };
    const a=locate(start,true), b=locate(end); if(!a||!b) return null;
    const r=document.createRange(); r.setStart(a.node,a.offset); r.setEnd(b.node,b.offset); return r;
  }

  function getRangeStartOffset(root, range) {
    try { const r=document.createRange(); r.selectNodeContents(root); r.setEnd(range.startContainer, range.startOffset); return r.toString().length; } catch { return 0; }
  }

  function domPath(root, node) {
    const path=[]; let cur=node;
    while(cur && cur!==root) {
      const p=cur.parentNode; if(!p) break;
      path.unshift([...p.childNodes].indexOf(cur)); cur=p;
    }
    return cur===root ? path : null;
  }

  function findAssistantMessageRoot(node) {
    const elNode = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    if (!elNode || elNode.closest(excludedSelector)) return null;
    const answer = elNode.closest(answerSelector);
    if (!answer) return null;
    const body = elNode.closest(bodySelector);
    if (body && answer.contains(body)) return body;
    // Do not include toolbars, the speaker label or adjoining turns.
    return answer.querySelector(bodySelector) ? null : answer;
  }

  function selectedAnswer(range) {
    const root = findAssistantMessageRoot(range.startContainer);
    return root && root === findAssistantMessageRoot(range.endContainer) ? root : null;
  }

  function answerId(root) {
    return root.getAttribute('data-response-body') || root.getAttribute('data-message-id')
      || root.querySelector('[data-chatgpt-selection-message-id]')?.getAttribute('data-chatgpt-selection-message-id')
      || root.querySelector('[data-message-id]')?.getAttribute('data-message-id') || null;
  }

  function getAssistantMessages() {
    const roots = new Set();
    for (const el of document.querySelectorAll(answerSelector + ', [data-response-body]')) {
      const root = findAssistantMessageRoot(el);
      if (root && !root.querySelector(answerSelector + ', ' + bodySelector)) roots.add(root);
    }
    return [...roots];
  }

  function inferProjectName() {
    // Opportunistic only: no private API. Fall back to blank if UI structure is uncertain.
    const current = [...document.querySelectorAll('nav a[aria-current="page"], aside a[aria-current="page"]')]
      .map(a => (a.textContent || '').trim()).filter(Boolean);
    return current.length > 1 ? current[0] : '';
  }

  function normalizeHighlightColor(value) { return HIGHLIGHT_COLORS.has(String(value || '')) ? String(value) : 'yellow'; }
  function sameConversationSource(source) {
    if (!source) return false;
    const currentId = extractConversationId(location.pathname);
    if (currentId && source.conversationId) return currentId === source.conversationId;
    try {
      const u = new URL(source.url || '');
      return u.origin === location.origin && u.pathname === location.pathname;
    } catch { return false; }
  }

  function normalizeText(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  function normalizeTextWithMap(s) {
    let norm=''; const map=[]; let ws=false;
    for(let i=0;i<(s||'').length;i++) {
      const ch=s[i];
      if(/\s/.test(ch)) { if(!ws && norm.length){norm+=' ';map.push(i);} ws=true; }
      else { norm+=ch; map.push(i); ws=false; }
    }
    return { norm:norm.trim(), map };
  }
  function suffixScore(actual, wanted) {
    const a=normalizeText(actual), w=normalizeText(wanted); if(!w) return 0;
    let k=0; const lim=Math.min(a.length,w.length,120);
    for(let i=1;i<=lim;i++) if(a.slice(-i)===w.slice(-i)) k=i;
    let p=0; for(let i=1;i<=lim;i++) if(a.slice(0,i)===w.slice(0,i)) p=i;
    return Math.max(k,p)*0.25;
  }
  function allIndices(hay, needle) { const out=[]; if(!needle) return out; let i=0; while((i=hay.indexOf(needle,i))!==-1){out.push(i);i+=Math.max(1,needle.length);} return out; }
  function hash(str) { let h=2166136261; for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);} return (h>>>0).toString(16); }
  function fingerprintMessage(str) { const n=normalizeText(str); return hash(`${n.length}|${n.slice(0,2500)}|${n.slice(-2500)}`); }
  function normalizeFolder(s) { return String(s || tr('未分类', 'Unfiled')).split(/[\\/]+/).map(x=>x.trim()).filter(Boolean).join('/') || tr('未分类', 'Unfiled'); }
  function uniqueTags(xs) { return [...new Set((xs||[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,100); }
  function sameSavedExcerpt(a,b) {
    const sameSource = a?.source?.conversationId && b.source.conversationId
      ? a.source.conversationId === b.source.conversationId : a?.source?.url === b.source.url;
    const sameAnswer = a?.anchor?.messageId && b.anchor.messageId
      ? a.anchor.messageId === b.anchor.messageId : a?.anchor?.messageOrdinal === b.anchor.messageOrdinal;
    return sameSource && sameAnswer && normalizeText(a?.quote?.text) === normalizeText(b.quote.text)
      && a?.quote?.charStart === b.quote.charStart;
  }
  function extractConversationId(pathname) { const m=String(pathname||'').match(/\/c\/([^/?#]+)/); return m?.[1] || null; }
  function clamp(v,min,max){ return Math.max(min,Math.min(max,v)); }
  function el(tag, props={}) { const n=document.createElement(tag); Object.assign(n,props); return n; }
  function hideFab(){ fab.style.display='none'; }
  function hideAll(){ fab.style.display='none'; editor.style.display='none'; pendingCapture=null; savedRange=null; }
  let toastTimer;
  function showToast(msg){
    clearTimeout(toastTimer);
    toast.textContent=msg;
    toast.classList.add('show');
    toastTimer=setTimeout(()=>{ toast.classList.remove('show'); toast.textContent=''; },2600);
  }
})();
