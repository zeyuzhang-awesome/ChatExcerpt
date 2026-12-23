const isChinese = /^zh/i.test(chrome.i18n?.getUILanguage() || navigator.language);
const tr = (zh, en) => isChinese ? zh : en;
const STORAGE_KEY = 'cgptNotebookItems';
const NOTES_KEY = 'cgptNotebookNotes';
const META_KEY = 'cgptNotebookMeta';
const PREFS_KEY = 'cgptNotebookPrefs';
const SCHEMA_VERSION = 4;
const HIGHLIGHT_COLORS = new Set(['yellow','green','blue','pink','purple']);

let items = [];
let notes = [];
let prefs = {};
let filtered = [];
let filteredNotes = [];
let activeFolder = '';
let currentView = 'excerpts';
const selected = new Set();
const expandedNotes = new Set();

const list = document.getElementById('list');
const empty = document.getElementById('empty');
const search = document.getElementById('search');
const sortSelect = document.getElementById('sortSelect');
const colorFilter = document.getElementById('colorFilter');
const tagFilter = document.getElementById('tagFilter');
const folderTree = document.getElementById('folderTree');
const count = document.getElementById('count');
const excerptCount = document.getElementById('excerptCount');
const noteCount = document.getElementById('noteCount');
const excerptTab = document.getElementById('excerptTab');
const noteTab = document.getElementById('noteTab');
const highlightToggleBtn = document.getElementById('highlightToggleBtn');
const copyContextBtn = document.getElementById('copyContextBtn');
const exportBtn = document.getElementById('exportBtn');
const exportMenu = document.getElementById('exportMenu');
const exportScopeLabel = document.getElementById('exportScopeLabel');
const importBtn = document.getElementById('importBtn');
const importFile = document.getElementById('importFile');
const bulkBar = document.getElementById('bulkBar');
const selectedCount = document.getElementById('selectedCount');
const selectVisibleBtn = document.getElementById('selectVisibleBtn');
const moveBtn = document.getElementById('moveBtn');
const tagBtn = document.getElementById('tagBtn');
const composeBtn = document.getElementById('composeBtn');
const appendNoteBtn = document.getElementById('appendNoteBtn');
const deleteSelectedBtn = document.getElementById('deleteSelectedBtn');
const clearSelectionBtn = document.getElementById('clearSelectionBtn');
const actionDialog = document.getElementById('actionDialog');
const dialogTitle = document.getElementById('dialogTitle');
const dialogBody = document.getElementById('dialogBody');

localizePanel();
init();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[STORAGE_KEY]) {
    items = (changes[STORAGE_KEY].newValue || []).map(migrateItem);
    pruneSelection();
  }
  if (changes[NOTES_KEY]) notes = (changes[NOTES_KEY].newValue || []).map(migrateNote);
  if (changes[PREFS_KEY]) prefs = { ...prefs, ...(changes[PREFS_KEY].newValue || {}) };
  render();
});

search.addEventListener('input', render);
sortSelect.addEventListener('change', render);
colorFilter.addEventListener('change', render);
tagFilter.addEventListener('change', render);
excerptTab.addEventListener('click', () => switchView('excerpts'));
noteTab.addEventListener('click', () => switchView('notes'));
highlightToggleBtn.addEventListener('click', togglePersistentHighlights);
copyContextBtn.addEventListener('click', copyCurrentContext);
exportBtn.addEventListener('click', () => {
  const n = currentView === 'excerpts' ? (selected.size || filtered.length) : filteredNotes.length;
  exportScopeLabel.textContent = currentView === 'excerpts' && selected.size ? tr(`导出已选 ${selected.size} 条`, `Export selection (${selected.size})`) : tr(`导出当前${currentView === 'notes' ? '笔记' : '结果'} ${n} 条`, `Export results (${n})`);
  exportMenu.classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!exportMenu.contains(e.target) && e.target !== exportBtn) exportMenu.classList.add('hidden');
});
exportMenu.addEventListener('click', (e) => { const f = e.target.dataset.format; if (f) exportData(f); });
importBtn.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', handleImport);
selectVisibleBtn.addEventListener('click', () => { filtered.forEach(x => selected.add(x.id)); render(); });
clearSelectionBtn.addEventListener('click', () => { selected.clear(); render(); });
moveBtn.addEventListener('click', bulkMove);
tagBtn.addEventListener('click', bulkTag);
composeBtn.addEventListener('click', composeNoteFromSelection);
appendNoteBtn.addEventListener('click', appendSelectionToNote);
deleteSelectedBtn.addEventListener('click', bulkDelete);

async function init() {
  const data = await chrome.storage.local.get([STORAGE_KEY, NOTES_KEY, META_KEY, PREFS_KEY]);
  items = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY].map(migrateItem) : [];
  notes = Array.isArray(data[NOTES_KEY]) ? data[NOTES_KEY].map(migrateNote) : [];
  prefs = sanitizePrefs(data[PREFS_KEY] || {});
  const meta = data[META_KEY] || {};
  const needsMigration = meta.schemaVersion !== SCHEMA_VERSION || JSON.stringify(items) !== JSON.stringify(data[STORAGE_KEY] || []) || JSON.stringify(notes) !== JSON.stringify(data[NOTES_KEY] || []);
  if (needsMigration) {
    await chrome.storage.local.set({
      [STORAGE_KEY]: items,
      [NOTES_KEY]: notes,
      [PREFS_KEY]: prefs,
      [META_KEY]: { ...meta, schemaVersion:SCHEMA_VERSION, migratedAt:new Date().toISOString(), installedVersion:chrome.runtime.getManifest().version }
    });
  }
  render();
}

function switchView(view) {
  if (view === currentView) return;
  currentView = view;
  activeFolder = '';
  search.value = '';
  colorFilter.value = '';
  tagFilter.value = '';
  excerptTab.classList.toggle('active', view === 'excerpts');
  noteTab.classList.toggle('active', view === 'notes');
  search.placeholder = view === 'excerpts' ? tr('搜索摘录、批注、标签、来源…', 'Search saved excerpts…') : tr('搜索组合笔记、正文、摘录、标签…', 'Search notes…');
  render();
}

function render() {
  const records = currentView === 'excerpts' ? items : notes;
  if (activeFolder && !records.some(x => { const f=normalizeFolder(x.folder); return f===activeFolder || f.startsWith(activeFolder + '/'); })) activeFolder='';
  renderFolderTree(records);
  refreshFilterControls(records);
  const q = search.value.trim().toLowerCase();
  const selectedTag = tagFilter.value;
  const selectedColor = currentView === 'excerpts' ? colorFilter.value : '';

  filtered = items.filter(x => excerptMatches(x, q, currentView === 'excerpts' ? activeFolder : '', selectedColor, currentView === 'excerpts' ? selectedTag : ''));
  filtered.sort(sorter(sortSelect.value));
  filteredNotes = notes.filter(x => noteMatches(x, q, currentView === 'notes' ? activeFolder : '', currentView === 'notes' ? selectedTag : ''));
  filteredNotes.sort(sorter(sortSelect.value));

  excerptCount.textContent = items.length ? `(${items.length})` : '';
  noteCount.textContent = notes.length ? `(${notes.length})` : '';
  count.textContent = currentView === 'excerpts' ? tr(`${items.length} 条`, `${items.length}`) : tr(`${notes.length} 篇`, `${notes.length}`);
  selectedCount.textContent = tr(`已选 ${selected.size} 条`, `Selected (${selected.size})`);
  bulkBar.classList.toggle('hidden', currentView !== 'excerpts');
  [moveBtn,tagBtn,composeBtn,appendNoteBtn,deleteSelectedBtn,clearSelectionBtn].forEach(btn=>btn.disabled=selected.size===0);
  selectVisibleBtn.disabled=filtered.length===0;
  highlightToggleBtn.textContent = tr(`页面高亮：${prefs.persistentHighlights === false ? '关' : '开'}`, `Highlights ${prefs.persistentHighlights === false ? 'off' : 'on'}`);
  highlightToggleBtn.classList.toggle('active', prefs.persistentHighlights !== false);

  list.innerHTML = '';
  if (currentView === 'excerpts') {
    empty.textContent = tr('在 ChatGPT 回复里选中文字，点击“收藏摘录”。', 'Select text in a ChatGPT reply and click “Save excerpt”.');
    empty.classList.toggle('hidden', filtered.length > 0);
    for (const item of filtered) list.appendChild(excerptCard(item));
  } else {
    empty.textContent = tr('先在“摘录”视图勾选多条内容，再点击“组合笔记”。', 'Select passages in Excerpts and click “New note”.');
    empty.classList.toggle('hidden', filteredNotes.length > 0);
    for (const note of filteredNotes) list.appendChild(noteCard(note));
  }
}

function excerptMatches(x, q, folder, color='', tag='') {
  const hay = [x.quote?.text, x.comment, x.folder, (x.tags || []).join(' '), x.source?.title, x.source?.url, x.context?.before, x.context?.after].join(' ').toLowerCase();
  const f = normalizeFolder(x.folder);
  const folderOk = !folder || f === folder || f.startsWith(folder + '/');
  const colorOk = !color || normalizeHighlightColor(x.highlightColor) === color;
  const tagOk = !tag || (x.tags || []).includes(tag);
  return (!q || hay.includes(q)) && folderOk && colorOk && tagOk;
}

function noteMatches(x, q, folder, tag='') {
  const blockText = (x.blocks || []).map(b => [b.snapshot?.quote?.text, b.snapshot?.quote?.markdown, b.snapshot?.comment, b.snapshot?.source?.title].join(' ')).join(' ');
  const hay = [x.title, x.body, x.folder, (x.tags || []).join(' '), blockText].join(' ').toLowerCase();
  const f = normalizeFolder(x.folder);
  const folderOk = !folder || f === folder || f.startsWith(folder + '/');
  const tagOk = !tag || (x.tags || []).includes(tag);
  return (!q || hay.includes(q)) && folderOk && tagOk;
}

function refreshFilterControls(records) {
  colorFilter.disabled = currentView !== 'excerpts';
  colorFilter.title = currentView === 'excerpts' ? tr('按高亮颜色筛选', 'Filter by highlight color') : tr('组合笔记不使用高亮颜色筛选', 'Color filters apply to excerpts only');
  const previous = tagFilter.value;
  const tags = [...new Set(records.flatMap(x => x.tags || []))].sort((a,b)=>a.localeCompare(b,tr('zh-CN', 'en')));
  tagFilter.innerHTML = `<option value="">${tr('全部标签', 'All tags')}</option>${tags.map(t=>`<option value="${escAttr(t)}">#${esc(t)}</option>`).join('')}`;
  tagFilter.value = tags.includes(previous) ? previous : '';
}

function renderFolderTree(records) {
  const folders = [...new Set(records.map(x => normalizeFolder(x.folder)))].sort((a,b)=>a.localeCompare(b,tr('zh-CN', 'en')));
  const paths = new Set();
  for (const folder of folders) {
    const parts = folder.split('/');
    for (let i=1;i<=parts.length;i++) paths.add(parts.slice(0,i).join('/'));
  }
  folderTree.innerHTML = '';
  folderTree.appendChild(treeRow('', tr('全部', 'All'), 0, records.length));
  [...paths].sort((a,b)=>a.localeCompare(b,tr('zh-CN', 'en'))).forEach(path => {
    const depth = path.split('/').length - 1;
    const name = path.split('/').at(-1);
    const n = records.filter(x => { const f=normalizeFolder(x.folder); return f===path || f.startsWith(path + '/'); }).length;
    folderTree.appendChild(treeRow(path, name, depth, n));
  });
}

function treeRow(path, name, depth, n) {
  const row = document.createElement('div');
  row.className = `tree-row${activeFolder === path ? ' active' : ''}`;
  row.title = path || tr('全部', 'All');
  row.innerHTML = `${'<span class="tree-indent"></span>'.repeat(depth)}<span class="tree-name">${esc(name)}</span><span class="tree-count">${n}</span>`;
  row.onclick = () => { activeFolder = path; render(); };
  if (path) row.ondblclick = async (e) => { e.stopPropagation(); await renameCurrentFolder(path); };
  return row;
}

function excerptCard(item) {
  const el = document.createElement('article');
  el.className = `card${selected.has(item.id) ? ' selected' : ''}`;
  const safeHtml = sanitizeSavedHtml(item.quote?.html || esc(item.quote?.text || ''));
  const hasContext = !!(item.context?.before || item.context?.after);
  const remoteImages = getRemoteImages(item);
  const color = normalizeHighlightColor(item.highlightColor);
  el.innerHTML = `
    <input class="card-check" type="checkbox" ${selected.has(item.id) ? 'checked' : ''} aria-label="${tr('选择此摘录', 'Select excerpt')}">
    <div class="quote">${safeHtml}</div>
    ${item.comment ? `<div class="comment">${esc(item.comment)}</div>` : ''}
    <div class="meta">
      <span class="color-dot color-${color} filter-chip" data-filter-color="${color}" title="${tr(`筛选${colorLabel(color)}高亮`, `Filter by color (${colorLabel(color)})`)}"></span>
      <span class="folder-path">${esc(item.folder || tr('未分类', 'Unfiled'))}</span>
      <span>${esc(item.source?.title || 'ChatGPT')}</span>
      <span>${fmtDate(item.createdAt)}</span>
      <span class="tags">${(item.tags || []).map(t => `<span class="filter-chip" data-filter-tag="${escAttr(t)}">#${esc(t)}</span>`).join('')}</span>
      ${item.assets?.offlineImageCount ? `<span class="asset-state">${tr(`图片离线 ${item.assets.offlineImageCount}`, `Offline images (${item.assets.offlineImageCount})`)}</span>` : ''}
    </div>
    <div class="actions">
      <button data-a="jump">${tr('跳回原句', 'Jump back')}</button>
      ${hasContext ? `<button data-a="context">${tr('上下文', 'Context')}</button>` : ''}
      <button data-a="copy">${tr('复制引用', 'Copy quote')}</button>
      <button data-a="edit">${tr('编辑', 'Edit')}</button>
      ${remoteImages.length ? `<button data-a="offline">${tr('离线图片', 'Save images')}</button>` : ''}
      <button data-a="delete">${tr('删除', 'Delete')}</button>
    </div>`;

  el.querySelector('.card-check').onchange = (e) => { e.target.checked ? selected.add(item.id) : selected.delete(item.id); render(); };
  el.querySelector('[data-a="jump"]').onclick = () => jumpToExcerpt(item);
  el.querySelector('[data-a="delete"]').onclick = () => removeItem(item.id);
  el.querySelector('[data-a="edit"]').onclick = () => editItem(el, item);
  el.querySelector('[data-a="copy"]').onclick = () => copyText(buildExcerptContext([item]));
  el.querySelector('[data-a="context"]')?.addEventListener('click', () => toggleContext(el, item));
  el.querySelector('[data-a="offline"]')?.addEventListener('click', () => cacheImages(item));
  el.querySelector('[data-filter-color]')?.addEventListener('click', () => { colorFilter.value = color; render(); });
  el.querySelectorAll('[data-filter-tag]').forEach(chip => chip.addEventListener('click', () => { tagFilter.value = chip.dataset.filterTag || ''; render(); }));
  return el;
}

function noteCard(note) {
  const el = document.createElement('article');
  el.className = 'note-card';
  el.innerHTML = `
    <div class="note-title">${esc(note.title || tr('未命名笔记', 'Untitled note'))}</div>
    ${note.body ? `<div class="note-body">${esc(note.body)}</div>` : ''}
    <div class="note-preview">${tr(`包含 ${(note.blocks || []).length} 条摘录`, `Excerpts (${(note.blocks || []).length})`)}</div>
    <div class="meta"><span class="folder-path">${esc(note.folder || tr('未分类', 'Unfiled'))}</span><span>${fmtDate(note.updatedAt || note.createdAt)}</span><span class="tags">${(note.tags || []).map(t=>`<span class="filter-chip" data-filter-tag="${escAttr(t)}">#${esc(t)}</span>`).join('')}</span></div>
    <div class="actions"><button data-a="expand">${tr('展开', 'Expand')}</button><button data-a="copy">${tr('复制给GPT', 'Copy for GPT')}</button><button data-a="edit">${tr('编辑', 'Edit')}</button><button data-a="delete">${tr('删除', 'Delete')}</button></div>`;
  el.querySelector('[data-a="expand"]').onclick = () => toggleNoteBlocks(el, note);
  el.querySelector('[data-a="copy"]').onclick = () => copyText(buildNoteContext(note));
  el.querySelector('[data-a="edit"]').onclick = () => editNote(el, note);
  el.querySelector('[data-a="delete"]').onclick = () => removeNote(note.id);
  el.querySelectorAll('[data-filter-tag]').forEach(chip => chip.addEventListener('click', () => { tagFilter.value = chip.dataset.filterTag || ''; render(); }));
  if (expandedNotes.has(note.id)) renderNoteBlocks(el, note);
  return el;
}

function toggleContext(cardEl, item) {
  const old = cardEl.querySelector(':scope > .context');
  if (old) return old.remove();
  const box = buildContextBox(item);
  cardEl.querySelector(':scope > .actions').before(box);
}

function buildContextBox(item) {
  const box = document.createElement('div');
  box.className = 'context source-context';
  const before = String(item.context?.before || '').trim();
  const after = String(item.context?.after || '').trim();
  box.innerHTML = `
    ${before ? `<div><div class="ctx-label">${tr('摘录前', 'Before')}</div><div class="ctx-text">${esc(before)}</div></div>` : ''}
    <div><div class="ctx-label">${tr('已收藏原句', 'Saved passage')}</div><div class="ctx-quote">${esc(item.quote?.text || item.anchor?.exact || '')}</div></div>
    ${after ? `<div><div class="ctx-label">${tr('摘录后', 'After')}</div><div class="ctx-text">${esc(after)}</div></div>` : ''}
    <div class="ctx-source">${esc(item.source?.title || 'ChatGPT')}${item.source?.url ? ` · ${esc(item.source.url)}` : ''}${item.anchor?.messageId ? ` · message ${esc(item.anchor.messageId)}` : ''}</div>`;
  return box;
}

function toggleNoteBlocks(cardEl, note) {
  if (expandedNotes.has(note.id)) {
    expandedNotes.delete(note.id);
    cardEl.querySelector('.note-blocks')?.remove();
    const btn=cardEl.querySelector('[data-a="expand"]'); if(btn) btn.textContent=tr('展开', 'Expand');
    return;
  }
  expandedNotes.add(note.id);
  renderNoteBlocks(cardEl, note);
}

function renderNoteBlocks(cardEl, note) {
  cardEl.querySelector('.note-blocks')?.remove();
  const expandBtn=cardEl.querySelector('[data-a="expand"]'); if(expandBtn) expandBtn.textContent=tr('收起', 'Collapse');
  const wrap = document.createElement('div');
  wrap.className = 'note-blocks';
  let draggedBlockId = null;
  for (const [i, block] of (note.blocks || []).entries()) {
    const s = block.snapshot || {};
    const b = document.createElement('div');
    b.className = 'note-block';
    b.dataset.blockId = block.blockId;
    const html = sanitizeSavedHtml(s.quote?.html || '');
    const color = normalizeHighlightColor(s.highlightColor);
    b.innerHTML = `
      <div class="block-head"><strong>[${i+1}]</strong><span class="color-dot color-${color}"></span><span class="drag-handle" draggable="true" title="${tr('拖动调整摘录顺序', 'Drag to reorder')}">${tr('⋮⋮ 拖动', '⋮⋮ Drag')}</span></div>
      <div class="block-text">${html || esc(s.quote?.text || '')}</div>
      ${s.comment ? `<div class="comment">${esc(s.comment)}</div>` : ''}
      <div class="source-line">${esc(s.source?.title || 'ChatGPT')}${s.source?.url ? ` · ${esc(s.source.url)}` : ''}</div>
      <div class="mini-actions"><button data-block-jump>${s.anchor?.exact ? tr('跳回原句', 'Jump back') : tr('打开来源', 'Open chat')}</button>${(s.context?.before || s.context?.after) ? `<button data-block-context>${tr('上下文', 'Context')}</button>` : ''}<button data-block-remove>${tr('从笔记移除', 'Remove from note')}</button></div>`;

    b.querySelector('[data-block-jump]').onclick = () => {
      const live = items.find(x => x.id === block.itemId);
      const target = live || { quote:s.quote || {}, anchor:s.anchor || {}, source:s.source || {}, context:s.context || {} };
      jumpToExcerpt(target);
    };
    b.querySelector('[data-block-context]')?.addEventListener('click', () => {
      const old=b.querySelector(':scope > .context');
      if(old) old.remove(); else b.querySelector('.mini-actions').before(buildContextBox({quote:s.quote||{},anchor:s.anchor||{},source:s.source||{},context:s.context||{}}));
    });
    b.querySelector('[data-block-remove]').onclick = async () => {
      if (!await askConfirm(tr('移除摘录', 'Remove excerpt'),tr('只从这篇组合笔记中移除此条？原始收藏不会删除。', 'Remove this passage from the note? The original excerpt will remain in your library.'))) return;
      note.blocks = (note.blocks || []).filter(x => x.blockId !== block.blockId);
      note.updatedAt = new Date().toISOString();
      await persistNotes();
    };

    const handle=b.querySelector('.drag-handle');
    handle.addEventListener('dragstart', e => {
      draggedBlockId = block.blockId;
      e.dataTransfer.effectAllowed='move';
      e.dataTransfer.setData('text/plain', block.blockId);
      requestAnimationFrame(()=>b.classList.add('dragging'));
    });
    handle.addEventListener('dragend', () => {
      draggedBlockId=null;
      wrap.querySelectorAll('.note-block').forEach(x=>x.classList.remove('dragging','drag-over-before','drag-over-after'));
    });
    b.addEventListener('dragover', e => {
      if(!draggedBlockId || draggedBlockId===block.blockId) return;
      e.preventDefault(); e.dataTransfer.dropEffect='move';
      const r=b.getBoundingClientRect(); const before=e.clientY < r.top+r.height/2;
      b.classList.toggle('drag-over-before',before); b.classList.toggle('drag-over-after',!before);
    });
    b.addEventListener('dragleave', () => b.classList.remove('drag-over-before','drag-over-after'));
    b.addEventListener('drop', async e => {
      e.preventDefault();
      const sourceId=draggedBlockId || e.dataTransfer.getData('text/plain');
      const r=b.getBoundingClientRect(); const before=e.clientY < r.top+r.height/2;
      b.classList.remove('drag-over-before','drag-over-after');
      if(!sourceId || sourceId===block.blockId) return;
      reorderNoteBlock(note, sourceId, block.blockId, before);
      note.updatedAt=new Date().toISOString();
      await persistNotes();
    });
    wrap.appendChild(b);
  }
  cardEl.querySelector(':scope > .actions').before(wrap);
}

function reorderNoteBlock(note, sourceId, targetId, before) {
  const blocks=[...(note.blocks || [])];
  const from=blocks.findIndex(b=>b.blockId===sourceId);
  if(from<0) return;
  const [moving]=blocks.splice(from,1);
  let to=blocks.findIndex(b=>b.blockId===targetId);
  if(to<0) { blocks.push(moving); note.blocks=blocks; return; }
  if(!before) to += 1;
  blocks.splice(to,0,moving);
  note.blocks=blocks;
}

function editItem(cardEl, item) {
  if (cardEl.querySelector('.editbox')) return;
  const color = normalizeHighlightColor(item.highlightColor);
  const box = document.createElement('div'); box.className = 'editbox';
  box.innerHTML = `<textarea placeholder="${tr('批注', 'Annotation')}">${esc(item.comment || '')}</textarea><input value="${escAttr(item.folder || tr('未分类', 'Unfiled'))}" placeholder="${tr('文件夹，例如 技术/光学', 'Folder, e.g. Science/Optics')}"><div class="inline-grid"><input value="${escAttr((item.tags || []).join(', '))}" placeholder="${tr('标签', 'Tags')}"><select>${colorOptions(color)}</select></div><div><button data-save>${tr('保存修改', 'Save changes')}</button> <button data-cancel>${tr('取消', 'Cancel')}</button></div>`;
  cardEl.appendChild(box);
  box.querySelector('[data-cancel]').onclick = () => box.remove();
  box.querySelector('[data-save]').onclick = async () => {
    item.comment = box.querySelector('textarea').value.trim();
    item.folder = normalizeFolder(box.querySelectorAll('input')[0].value);
    item.tags = uniqueTags(box.querySelectorAll('input')[1].value.split(/[,，]/));
    item.highlightColor = normalizeHighlightColor(box.querySelector('select').value);
    item.updatedAt = new Date().toISOString();
    await persistItems();
  };
}

function editNote(cardEl, note) {
  if (cardEl.querySelector('.editbox')) return;
  const box = document.createElement('div'); box.className='editbox';
  box.innerHTML = `<input value="${escAttr(note.title || '')}" placeholder="${tr('笔记标题', 'Title')}"><textarea rows="5" placeholder="${tr('自己的整理、结论或问题', 'Your summary, conclusions or questions')}">${esc(note.body || '')}</textarea><input value="${escAttr(note.folder || tr('未分类', 'Unfiled'))}" placeholder="${tr('文件夹', 'Folder')}"><input value="${escAttr((note.tags || []).join(', '))}" placeholder="${tr('标签', 'Tags')}"><div><button data-save>${tr('保存修改', 'Save changes')}</button> <button data-cancel>${tr('取消', 'Cancel')}</button></div>`;
  cardEl.appendChild(box);
  box.querySelector('[data-cancel]').onclick=()=>box.remove();
  box.querySelector('[data-save]').onclick=async()=>{
    const inputs=box.querySelectorAll('input');
    note.title=inputs[0].value.trim() || tr('未命名笔记', 'Untitled note');
    note.body=box.querySelector('textarea').value.trim();
    note.folder=normalizeFolder(inputs[1].value);
    note.tags=uniqueTags(inputs[2].value.split(/[,，]/));
    note.updatedAt=new Date().toISOString();
    await persistNotes();
  };
}

async function cacheImages(item) {
  const urls = getRemoteImages(item);
  if (!urls.length) return;
  const patterns = [...new Set(urls.map(originPattern).filter(Boolean))];
  try {
    if (patterns.length) {
      const granted = await chrome.permissions.request({ origins: patterns });
      if (!granted) return alert(tr('未授予图片来源域名权限，因此没有下载图片。', 'Image host permission was declined. No images were downloaded.'));
    }
    const res = await chrome.runtime.sendMessage({ type:'CACHE_ITEM_IMAGES', itemId:item.id, urls });
    if (!res?.ok) throw new Error(res?.error || tr('图片缓存失败', 'Could not cache images'));
    alert(tr(`已离线保存 ${res.cached || 0} 张图片${res.failed ? `，${res.failed} 张失败` : ''}。`, `Saved ${res.cached || 0} images offline. Failed attempts — ${res.failed || 0}.`));
  } catch (e) { alert(tr(`离线图片失败：${e.message || e}`, `Could not save images. ${e.message || e}`)); }
}

async function removeItem(id) {
  if (!await askConfirm(tr('删除摘录', 'Delete excerpt'),tr('确定删除这条摘录？组合笔记中已经保存的快照不会被删除。', 'Delete this excerpt? Copies in your notes will remain.'))) return;
  items = items.filter(x=>x.id!==id); selected.delete(id); await persistItems();
}

async function removeNote(id) {
  if (!await askConfirm(tr('删除组合笔记', 'Delete note'),tr('确定删除这篇组合笔记？原始摘录不会被删除。', 'Delete this note? Original excerpts will remain.'))) return;
  notes=notes.filter(x=>x.id!==id); expandedNotes.delete(id); await persistNotes();
}

async function renameCurrentFolder(oldPath) {
  const value = await askInput(tr('重命名文件夹', 'Rename folder'),tr('新的文件夹路径', 'New folder path'),tr('例如：技术/光学', 'e.g. Science/Optics'),oldPath);
  if (value === null) return;
  const next=normalizeFolder(value); if(next===oldPath) return;
  const records=currentView==='excerpts'?items:notes;
  records.forEach(x=>{ const f=normalizeFolder(x.folder); if(f===oldPath||f.startsWith(oldPath+'/')){ const suffix=f.slice(oldPath.length).replace(/^\//,''); x.folder=suffix?`${next}/${suffix}`:next; x.updatedAt=new Date().toISOString(); }});
  if(activeFolder===oldPath||activeFolder.startsWith(oldPath+'/')) activeFolder=activeFolder.replace(oldPath,next);
  currentView==='excerpts'?await persistItems():await persistNotes();
}

async function bulkMove() {
  const folder=await askInput(tr('批量移动', 'Move excerpts'),tr('目标文件夹', 'Destination folder'),tr('例如：技术/光学', 'e.g. Science/Optics')); if(folder===null) return;
  const target=normalizeFolder(folder); items.forEach(x=>{if(selected.has(x.id)){x.folder=target;x.updatedAt=new Date().toISOString();}}); await persistItems();
}

async function bulkTag() {
  const value=await askInput(tr('批量加标签', 'Tag excerpts'),tr('标签（逗号分隔）', 'Tags (comma-separated)'),tr('例如：重点, 待复习', 'e.g. important, review')); if(value===null)return;
  const add=uniqueTags(value.split(/[,，]/)); items.forEach(x=>{if(selected.has(x.id)){x.tags=uniqueTags([...(x.tags||[]),...add]);x.updatedAt=new Date().toISOString();}}); await persistItems();
}

async function bulkDelete() {
  if(!selected.size)return; if(!await askConfirm(tr('批量删除', 'Delete excerpts'),tr(`确定删除选中的 ${selected.size} 条摘录？`, `Delete selected excerpts (${selected.size})?`)))return;
  items=items.filter(x=>!selected.has(x.id)); selected.clear(); await persistItems();
}

async function composeNoteFromSelection() {
  if (!selected.size) return;
  const ordered = [...filtered.filter(x=>selected.has(x.id)), ...items.filter(x=>selected.has(x.id) && !filtered.some(y=>y.id===x.id))];
  const spec = await askComposeNote(ordered.length, commonFolder(ordered));
  if (!spec) return;
  const now = new Date().toISOString();
  const note = {
    schemaVersion:SCHEMA_VERSION,
    id:crypto.randomUUID(), createdAt:now, updatedAt:now,
    title:spec.title || tr(`组合笔记 ${stamp()}`, `Note ${stamp()}`), body:spec.body,
    folder:normalizeFolder(spec.folder), tags:uniqueTags(spec.tags),
    blocks:ordered.map(item=>({ blockId:crypto.randomUUID(), itemId:item.id, snapshot:snapshotItem(item) }))
  };
  notes.unshift(note); await persistNotes();
  selected.clear(); switchView('notes'); showToast(tr('已创建组合笔记', 'Note created'));
}

async function appendSelectionToNote() {
  if (!selected.size) return;
  if (!notes.length) return alert(tr('还没有组合笔记。请先用“新建组合笔记”创建一篇。', 'Click “New note” to create a note first.'));
  const noteId = await askNoteTarget();
  if (!noteId) return;
  const note = notes.find(n=>n.id===noteId);
  if (!note) return;
  const ordered=[...filtered.filter(x=>selected.has(x.id)), ...items.filter(x=>selected.has(x.id) && !filtered.some(y=>y.id===x.id))];
  const seen=new Set((note.blocks || []).flatMap(blockDedupeKeys));
  let added=0;
  for(const item of ordered) {
    const candidate={blockId:crypto.randomUUID(), itemId:item.id, snapshot:snapshotItem(item)};
    const keys=blockDedupeKeys(candidate);
    if(keys.some(k=>seen.has(k))) continue;
    keys.forEach(k=>seen.add(k)); note.blocks.push(candidate); added++;
  }
  if(!added) { showToast(tr('这些摘录已经在该笔记中', 'These excerpts are already in this note.')); return; }
  note.updatedAt=new Date().toISOString();
  expandedNotes.add(note.id);
  await persistNotes();
  selected.clear();
  currentView='notes'; activeFolder=''; search.value=''; colorFilter.value=''; tagFilter.value='';
  excerptTab.classList.remove('active'); noteTab.classList.add('active');
  search.placeholder=tr('搜索组合笔记、正文、摘录、标签…', 'Search notes…');
  render();
  showToast(tr(`已追加 ${added} 条摘录`, `Added excerpts (${added})`));
}

async function askNoteTarget() {
  const sorted=[...notes].sort(sorter('updated'));
  dialogTitle.textContent=tr(`追加 ${selected.size} 条摘录到组合笔记`, `Add to a note (${selected.size})`);
  dialogBody.innerHTML=`<div class="note-target-list">${sorted.map((n,i)=>`<label class="note-target"><input type="radio" name="noteTarget" value="${escAttr(n.id)}" ${i===0?'checked':''}><span>${esc(n.title||tr('未命名笔记', 'Untitled note'))}<br><small>${esc(n.folder||tr('未分类', 'Unfiled'))}</small></span><small>${tr(`${(n.blocks||[]).length} 条`, `${(n.blocks||[]).length}`)}</small></label>`).join('')}</div>`;
  const ok=await showDialog();
  if(!ok) return null;
  return dialogBody.querySelector('input[name="noteTarget"]:checked')?.value || null;
}

function blockDedupeKeys(block) {
  const s=block?.snapshot || {};
  const keys=[];
  if(block?.itemId) keys.push(`id:${block.itemId}`);
  keys.push(`sig:${[s.source?.url||'', normalizeText(s.quote?.text||'').slice(0,1000), s.quote?.charStart??'', s.anchor?.messageId||''].join('|')}`);
  return keys;
}

function snapshotItem(item) {
  return {
    quote:{ text:String(item.quote?.text||''), markdown:String(item.quote?.markdown||item.quote?.text||''), html:lightweightHtml(item.quote?.html||''), charStart:Number.isFinite(item.quote?.charStart)?item.quote.charStart:0, charEnd:Number.isFinite(item.quote?.charEnd)?item.quote.charEnd:0 },
    comment:String(item.comment||''), folder:item.folder||tr('未分类', 'Unfiled'), tags:[...(item.tags||[])], highlightColor:normalizeHighlightColor(item.highlightColor),
    source:{ title:item.source?.title||'ChatGPT', url:item.source?.url||'', conversationId:item.source?.conversationId||null, capturedAt:item.source?.capturedAt||item.createdAt||'' },
    anchor:{ ...(item.anchor||{}) },
    context:{ before:String(item.context?.before||''), after:String(item.context?.after||'') }, createdAt:item.createdAt||''
  };
}

function lightweightHtml(html) {
  const doc=new DOMParser().parseFromString(`<div id="root">${sanitizeSavedHtml(html)}</div>`,'text/html');
  const root=doc.getElementById('root');
  root.querySelectorAll('img').forEach(img=>{ if(/^data:/i.test(img.getAttribute('src')||'')){ img.removeAttribute('src'); img.setAttribute('alt',(img.getAttribute('alt')||tr('图片', 'Image'))+tr('（组合笔记快照未重复存储离线二进制）', ' (offline copy omitted from note)')); }});
  return root.innerHTML.slice(0,300000);
}

function commonFolder(xs) {
  if(!xs.length)return tr('未分类', 'Unfiled'); const first=normalizeFolder(xs[0].folder); return xs.every(x=>normalizeFolder(x.folder)===first)?first:tr('未分类', 'Unfiled');
}

async function persistItems() {
  items=items.map(migrateItem);
  await chrome.storage.local.set({[STORAGE_KEY]:items,[META_KEY]:{schemaVersion:SCHEMA_VERSION,updatedAt:new Date().toISOString(),installedVersion:chrome.runtime.getManifest().version}});
  render();
}

async function persistNotes() {
  notes=notes.map(migrateNote);
  await chrome.storage.local.set({[NOTES_KEY]:notes,[META_KEY]:{schemaVersion:SCHEMA_VERSION,updatedAt:new Date().toISOString(),installedVersion:chrome.runtime.getManifest().version}});
  render();
}

async function togglePersistentHighlights() {
  prefs={...prefs,persistentHighlights:prefs.persistentHighlights===false};
  await chrome.storage.local.set({[PREFS_KEY]:prefs});
}

async function handleImport() {
  const file=importFile.files?.[0]; importFile.value=''; if(!file)return;
  try {
    const parsed=JSON.parse(await file.text());
    const rawItems=Array.isArray(parsed)?parsed:(Array.isArray(parsed?.items)?parsed.items:[]);
    const rawNotes=Array.isArray(parsed?.notes)?parsed.notes:[];
    if(!rawItems.length&&!rawNotes.length) throw new Error(tr('JSON 中没有可识别的 items 或 notes', 'No excerpts or notes found in this JSON file.'));
    const incomingItems=rawItems.map(migrateItem).map(sanitizeImportedItem).filter(x=>x.quote?.text);
    const incomingNotes=rawNotes.map(migrateNote).map(sanitizeImportedNote).filter(x=>x.title||x.blocks?.length);
    if (!incomingItems.length && !incomingNotes.length) throw new Error(tr('JSON 中没有可识别的 items 或 notes', 'No excerpts or notes found in this JSON file.'));
    const mode=await askImportMode(incomingItems.length,incomingNotes.length); if(!mode)return;
    const replace = mode === 'replace';
    const nextItems = dedupeItems(replace ? incomingItems : [...items, ...incomingItems]);
    const nextNotes = dedupeNotes(replace ? incomingNotes : [...notes, ...incomingNotes]);
    const nextPrefs = sanitizePrefs({...(replace ? {} : prefs), ...parsed?.prefs});
    await chrome.storage.local.set({
      [STORAGE_KEY]: nextItems, [NOTES_KEY]: nextNotes, [PREFS_KEY]: nextPrefs,
      [META_KEY]: {schemaVersion:SCHEMA_VERSION, importedAt:new Date().toISOString(), installedVersion:chrome.runtime.getManifest().version}
    });
    items = nextItems;
    notes = nextNotes;
    prefs = nextPrefs;
    render();
    alert(tr(`导入完成：${items.length} 条摘录，${notes.length} 篇组合笔记。`, `Import complete. Excerpts (${items.length}), notes (${notes.length}).`));
  } catch(e){ alert(tr(`导入失败：${e.message||e}`, `Import failed. ${e.message||e}`)); }
}

async function askImportMode(nItems,nNotes) {
  dialogTitle.textContent=tr('导入 JSON 备份', 'Import JSON backup');
  dialogBody.innerHTML=`<p>${tr(`检测到 ${nItems} 条摘录、${nNotes} 篇组合笔记。`, `Found ${nItems} excerpts and ${nNotes} notes.`)}</p><label class="radio"><input type="radio" name="mode" value="merge" checked> ${tr('合并：保留现有内容并自动去重', 'Merge and skip duplicates')}</label><label class="radio"><input type="radio" name="mode" value="replace"> ${tr('替换：清空现有数据库后恢复此备份', 'Replace the entire library with this backup')}</label>`;
  const ok=await showDialog(); if(!ok)return null; return dialogBody.querySelector('input[name="mode"]:checked')?.value||'merge';
}

async function askComposeNote(n,initialFolder) {
  dialogTitle.textContent=tr(`组合 ${n} 条摘录`, `New note (${n})`);
  dialogBody.innerHTML=`<label>${tr('标题', 'Title')}<input id="composeTitle" placeholder="${tr('例如：光学求职方向判断', 'e.g. Careers in optics')}"></label><label>${tr('自己的整理 / 结论', 'Your summary')}<textarea id="composeBody" rows="5" placeholder="${tr('可以留空，之后继续编辑', 'Optional. You can edit this later.')}"></textarea></label><label>${tr('文件夹', 'Folder')}<input id="composeFolder" value="${escAttr(initialFolder||tr('未分类', 'Unfiled'))}" placeholder="${tr('例如：技术/求职', 'e.g. Science/Careers')}"></label><label>${tr('标签', 'Tags')}<input id="composeTags" placeholder="${tr('逗号分隔', 'Comma-separated')}"></label>`;
  setTimeout(()=>document.getElementById('composeTitle')?.focus(),0);
  const ok=await showDialog(); if(!ok)return null;
  return {title:document.getElementById('composeTitle').value.trim(),body:document.getElementById('composeBody').value.trim(),folder:document.getElementById('composeFolder').value.trim(),tags:document.getElementById('composeTags').value.split(/[,，]/)};
}

function askConfirm(title,message){ dialogTitle.textContent=title; dialogBody.innerHTML=`<p>${esc(message)}</p>`; return showDialog(); }
async function askInput(title,label,placeholder='',initial=''){ dialogTitle.textContent=title; dialogBody.innerHTML=`<label>${esc(label)}<input id="dialogInput" value="${escAttr(initial)}" placeholder="${escAttr(placeholder)}"></label>`; setTimeout(()=>document.getElementById('dialogInput')?.focus(),0); const ok=await showDialog(); return ok?document.getElementById('dialogInput').value:null; }
function showDialog(){ actionDialog.returnValue=''; return new Promise(resolve=>{ const onClose=()=>{actionDialog.removeEventListener('close',onClose);resolve(actionDialog.returnValue==='confirm');}; actionDialog.addEventListener('close',onClose); actionDialog.showModal(); }); }

async function copyCurrentContext() {
  if(currentView==='excerpts') {
    let data=selected.size?items.filter(x=>selected.has(x.id)):filtered;
    if(!data.length)return alert(tr('当前没有可复制的摘录。', 'No excerpts to copy.'));
    const truncated=data.length>50; data=data.slice(0,50);
    await copyText(buildExcerptContext(data));
    if(truncated) alert(tr('为避免一次粘贴过长，只复制了前 50 条。建议先筛选或勾选需要的内容。', 'Copied the first 50 excerpts. Filter or select a smaller set to copy others.'));
  } else {
    if(!filteredNotes.length)return alert(tr('当前没有可复制的组合笔记。', 'No notes to copy.'));
    const data=filteredNotes.slice(0,20);
    await copyText(data.map(buildNoteContext).join('\n\n====================\n\n'));
    if(filteredNotes.length>20) alert(tr('为避免一次粘贴过长，只复制了前 20 篇组合笔记。', 'Copied the first 20 notes.'));
  }
}

function buildExcerptContext(data) {
  const lines=[tr('以下是我从 ChatGPT 历史回答中主动收藏的资料。每条均保留来源。请结合我的问题使用这些资料；如果引用其中内容，请用 [S1]、[S2]… 标注来源编号，不要把旧回答自动视为绝对正确。', 'These are my saved excerpts from earlier ChatGPT answers. Use relevant passages and cite them as [S1], [S2], etc. Check the claims before relying on them.'),''];
  data.forEach((x,i)=>{
    lines.push(`[S${i+1}] ${x.source?.title||'ChatGPT'}`);
    lines.push(`${tr('摘录', 'Excerpt')}${tr('：', ' — ')}${x.quote?.markdown||x.quote?.text||''}`);
    if(x.comment)lines.push(`${tr('我的批注', 'My annotation')}${tr('：', ' — ')}${x.comment}`);
    if(x.tags?.length)lines.push(`${tr('标签', 'Tags')}${tr('：', ' — ')}${x.tags.map(t=>'#'+t).join(' ')}`);
    if(x.source?.url)lines.push(`${tr('来源', 'Source')}${tr('：', ' — ')}${x.source.url}`);
    lines.push('');
  });
  return lines.join('\n').slice(0,120000);
}

function buildNoteContext(note) {
  const out=[`${tr('组合笔记', 'Notes')}${tr('：', ' — ')}${note.title||tr('未命名笔记', 'Untitled note')}`];
  if(note.body)out.push(`${tr('我的整理', 'Summary')}${tr('：', ' — ')}${note.body}`);
  if(note.tags?.length)out.push(`${tr('标签', 'Tags')}${tr('：', ' — ')}${note.tags.map(t=>'#'+t).join(' ')}`);
  out.push('');
  (note.blocks||[]).forEach((b,i)=>{const s=b.snapshot||{};out.push(`[N${i+1}] ${s.source?.title||'ChatGPT'}`);out.push(s.quote?.markdown||s.quote?.text||'');if(s.comment)out.push(`${tr('我的批注', 'My annotation')}${tr('：', ' — ')}${s.comment}`);if(s.source?.url)out.push(`${tr('来源', 'Source')}${tr('：', ' — ')}${s.source.url}`);out.push('');});
  out.push(tr('请结合上面的组合笔记回答我的后续问题，并在使用具体摘录时标注 [N1]、[N2]…。', 'Use this note for my next question. Cite the excerpts you use as [N1], [N2], etc.'));
  return out.join('\n').slice(0,120000);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); showToast(tr('已复制，可直接粘贴到 ChatGPT', 'Copied. Ready to paste into ChatGPT.')); }
  catch { const ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();showToast(tr('已复制，可直接粘贴到 ChatGPT', 'Copied. Ready to paste into ChatGPT.')); }
}

async function jumpToExcerpt(item) {
  try {
    const result = await chrome.runtime.sendMessage({ type:'JUMP_TO_SOURCE', item });
    if (!result?.ok) showToast(result?.error || tr('暂时无法打开原会话，请刷新后重试', 'Could not open the chat. Refresh and retry.'));
  } catch {
    showToast(tr('扩展连接已断开，请重新打开侧栏', 'Extension disconnected. Reopen the sidebar.'));
  }
}

function showToast(msg){ const old=document.querySelector('.copy-toast');old?.remove();const t=document.createElement('div');t.className='copy-toast';t.textContent=msg;document.body.appendChild(t);setTimeout(()=>t.remove(),2200); }

async function exportData(format) {
  exportMenu.classList.add('hidden');
  if(format==='json') {
    const backup={schemaVersion:SCHEMA_VERSION,appVersion:chrome.runtime.getManifest().version,exportedAt:new Date().toISOString(),prefs,items,notes};
    return download(`chatgpt-notebook-backup-${stamp()}.json`,JSON.stringify(backup,null,2),'application/json');
  }
  const data=currentView==='excerpts'?(selected.size?items.filter(x=>selected.has(x.id)):filtered):filteredNotes;
  if(!data.length)return alert(tr('当前没有可导出的内容。', 'Nothing to export.'));
  const md=currentView==='excerpts'?toMarkdown(data):notesToMarkdown(data);
  if(format==='md')return download(`chatgpt-${currentView}-${stamp()}.md`,md,'text/markdown;charset=utf-8');
  const html=currentView==='excerpts'?toHtml(data):notesToHtml(data);
  if(format==='html')return download(`chatgpt-${currentView}-${stamp()}.html`,html,'text/html;charset=utf-8');
  if(format==='docx')return downloadBlob(`chatgpt-${currentView}-${stamp()}.docx`,makeDocx(html),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if(format==='pdf')return printPdf(html);
}

function toMarkdown(data) {
  return data.map(x=>{const tags=(x.tags||[]).map(t=>`#${t}`).join(' ');const ctx=x.context?.before||x.context?.after?`\n\n<details><summary>${tr('来源上下文', 'Context')}</summary>\n\n${x.context.before||''} **${tr('【摘录】', '[excerpt]')}** ${x.context.after||''}\n\n</details>`:'';return `# ${x.source?.title||tr('ChatGPT 摘录', 'ChatGPT excerpt')}\n\n${x.quote?.markdown||x.quote?.text||''}${ctx}\n\n${x.comment?`> ${tr('批注', 'Annotation')}${tr('：', ' — ')}${x.comment.replace(/\n/g,'\n> ')}\n\n`:''}**${tr('文件夹', 'Folder')}${tr('：', '')}** ${x.folder||tr('未分类', 'Unfiled')}  \n**${tr('标签', 'Tags')}${tr('：', '')}** ${tags||'-'}  \n**${tr('来源', 'Source')}${tr('：', '')}** ${x.source?.url||''}  \n**${tr('收藏时间', 'Saved')}${tr('：', '')}** ${x.createdAt||''}\n\n---\n`;}).join('\n');
}

function notesToMarkdown(data) {
  return data.map(note=>{let s=`# ${note.title||tr('未命名笔记', 'Untitled note')}\n\n`;if(note.body)s+=`${note.body}\n\n`;s+=`**${tr('文件夹', 'Folder')}${tr('：', '')}** ${note.folder||tr('未分类', 'Unfiled')}  \n**${tr('标签', 'Tags')}${tr('：', '')}** ${(note.tags||[]).map(t=>'#'+t).join(' ')||'-'}\n\n`;for(const [i,b] of (note.blocks||[]).entries()){const x=b.snapshot||{};s+=`## ${tr('摘录', 'Excerpt')} ${i+1} · ${x.source?.title||'ChatGPT'}\n\n${x.quote?.markdown||x.quote?.text||''}\n\n${x.comment?`> ${tr('批注', 'Annotation')}${tr('：', ' — ')}${x.comment.replace(/\n/g,'\n> ')}\n\n`:''}**${tr('来源', 'Source')}${tr('：', '')}** ${x.source?.url||''}\n\n`;}return s+'---\n';}).join('\n');
}

function toHtml(data) {
  const body=data.map(x=>`<article><h2>${esc(x.source?.title||tr('ChatGPT 摘录', 'ChatGPT excerpt'))}</h2><div class="quote">${sanitizeSavedHtml(x.quote?.html||esc(x.quote?.text||''))}</div>${x.comment?`<blockquote><strong>${tr('批注', 'Annotation')}${tr('：', ' — ')}</strong>${esc(x.comment).replace(/\n/g,'<br>')}</blockquote>`:''}<p class="meta">${tr('文件夹', 'Folder')}${tr('：', ' — ')}${esc(x.folder||tr('未分类', 'Unfiled'))}　${tr('标签', 'Tags')}${tr('：', ' — ')}${esc((x.tags||[]).map(t=>'#'+t).join(' ')||'-')}<br>${tr('来源', 'Source')}${tr('：', ' — ')}<a href="${escAttr(x.source?.url||'')}">${esc(x.source?.url||'')}</a><br>${tr('收藏时间', 'Saved')}${tr('：', ' — ')}${esc(x.createdAt||'')}</p></article>`).join('');
  return htmlShell(tr('ChatGPT 摘录笔记', 'ChatExcerpt'),body);
}

function notesToHtml(data) {
  const body=data.map(note=>{const blocks=(note.blocks||[]).map((b,i)=>{const x=b.snapshot||{};return `<section class="note-export-block"><h3>${tr('摘录', 'Excerpt')} ${i+1} · ${esc(x.source?.title||'ChatGPT')}</h3><div class="quote">${sanitizeSavedHtml(x.quote?.html||esc(x.quote?.text||''))}</div>${x.comment?`<blockquote><strong>${tr('批注', 'Annotation')}${tr('：', ' — ')}</strong>${esc(x.comment).replace(/\n/g,'<br>')}</blockquote>`:''}<p class="meta">${tr('来源', 'Source')}${tr('：', ' — ')}<a href="${escAttr(x.source?.url||'')}">${esc(x.source?.url||'')}</a></p></section>`;}).join('');return `<article><h2>${esc(note.title||tr('未命名笔记', 'Untitled note'))}</h2>${note.body?`<p class="note-body-export">${esc(note.body).replace(/\n/g,'<br>')}</p>`:''}<p class="meta">${tr('文件夹', 'Folder')}${tr('：', ' — ')}${esc(note.folder||tr('未分类', 'Unfiled'))}　${tr('标签', 'Tags')}${tr('：', ' — ')}${esc((note.tags||[]).map(t=>'#'+t).join(' ')||'-')}</p>${blocks}</article>`;}).join('');
  return htmlShell(tr('ChatGPT 组合笔记', 'ChatExcerpt notes'),body);
}

function htmlShell(title,body){return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",Arial,sans-serif;max-width:860px;margin:36px auto;padding:0 28px;line-height:1.65;color:#111}article{padding:0 0 28px;margin:0 0 32px;border-bottom:1px solid #ddd}.quote img{max-width:100%;height:auto}.quote pre{white-space:pre-wrap;background:#f5f5f5;padding:12px;border-radius:8px}.quote code{font-family:Consolas,monospace}.quote table{border-collapse:collapse;width:100%}.quote th,.quote td{border:1px solid #aaa;padding:6px 8px}.meta{font-size:12px;color:#666}blockquote{border-left:4px solid #bbb;margin:14px 0;padding:6px 12px;background:#fafafa}.note-export-block{margin:22px 0;padding-left:16px;border-left:3px solid #ddd}@media print{body{max-width:none;margin:0}}</style></head><body><h1>${esc(title)}</h1>${body}</body></html>`;}

function printPdf(html){const w=window.open('about:blank','_blank');if(!w)return alert(tr('浏览器阻止了打印窗口，请允许弹窗后重试。', 'Allow pop-ups and retry printing.'));w.document.open();w.document.write(html);w.document.close();setTimeout(()=>{w.focus();w.print();},350);}

function makeDocx(html){const files={'[Content_Types].xml':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="html" ContentType="text/html"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,'_rels/.rels':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,'word/document.xml':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:altChunk r:id="htmlChunk"/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,'word/_rels/document.xml.rels':`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="htmlChunk" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="chunk.html"/></Relationships>`,'word/chunk.html':html};return zipStore(files);}

function zipStore(files){const enc=new TextEncoder();const parts=[];const central=[];let offset=0,count0=0;for(const[name,content]of Object.entries(files)){const nameBytes=enc.encode(name);const data=typeof content==='string'?enc.encode(content):content;const crc=crc32(data);const local=new Uint8Array(30+nameBytes.length);const v=new DataView(local.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0,true);v.setUint16(8,0,true);v.setUint16(10,0,true);v.setUint16(12,0,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,nameBytes.length,true);v.setUint16(28,0,true);local.set(nameBytes,30);parts.push(local,data);const cen=new Uint8Array(46+nameBytes.length);const c=new DataView(cen.buffer);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0,true);c.setUint16(10,0,true);c.setUint16(12,0,true);c.setUint16(14,0,true);c.setUint32(16,crc,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,nameBytes.length,true);c.setUint16(30,0,true);c.setUint16(32,0,true);c.setUint16(34,0,true);c.setUint16(36,0,true);c.setUint32(38,0,true);c.setUint32(42,offset,true);cen.set(nameBytes,46);central.push(cen);offset+=local.length+data.length;count0++;}const centralSize=central.reduce((s,x)=>s+x.length,0);const end=new Uint8Array(22);const e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(4,0,true);e.setUint16(6,0,true);e.setUint16(8,count0,true);e.setUint16(10,count0,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);e.setUint16(20,0,true);return new Blob([...parts,...central,end]);}
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}

function migrateItem(raw={}){const now=new Date().toISOString();return{...raw,schemaVersion:SCHEMA_VERSION,id:raw.id||crypto.randomUUID(),createdAt:raw.createdAt||raw.source?.capturedAt||now,updatedAt:raw.updatedAt||raw.createdAt||now,folder:normalizeFolder(raw.folder||raw.source?.project||tr('未分类', 'Unfiled')),tags:uniqueTags(raw.tags||[]),comment:String(raw.comment||''),highlightColor:normalizeHighlightColor(raw.highlightColor||'yellow'),quote:{text:String(raw.quote?.text||raw.anchor?.exact||''),html:String(raw.quote?.html||''),markdown:String(raw.quote?.markdown||raw.quote?.text||''),charStart:Number.isFinite(raw.quote?.charStart)?raw.quote.charStart:(Number.isFinite(raw.anchor?.charStart)?raw.anchor.charStart:0),charEnd:Number.isFinite(raw.quote?.charEnd)?raw.quote.charEnd:(Number.isFinite(raw.anchor?.charEnd)?raw.anchor.charEnd:0)},source:{...(raw.source||{}),title:String(raw.source?.title||'').slice(0,2000),url:safeSourceUrl(raw.source?.url)},anchor:{...(raw.anchor||{})},context:raw.context||{before:raw.anchor?.prefix||'',after:raw.anchor?.suffix||''},assets:raw.assets||{offlineImageCount:countDataImages(raw.quote?.html||'')}};}

function migrateNote(raw={}){const now=new Date().toISOString();return{...raw,schemaVersion:SCHEMA_VERSION,id:raw.id||crypto.randomUUID(),createdAt:raw.createdAt||now,updatedAt:raw.updatedAt||raw.createdAt||now,title:String(raw.title||tr('未命名笔记', 'Untitled note')).slice(0,500),body:String(raw.body||'').slice(0,200000),folder:normalizeFolder(raw.folder||tr('未分类', 'Unfiled')),tags:uniqueTags(raw.tags||[]),blocks:Array.isArray(raw.blocks)?raw.blocks.slice(0,500).map(b=>({blockId:b.blockId||crypto.randomUUID(),itemId:b.itemId||null,snapshot:{quote:{text:String(b.snapshot?.quote?.text||'').slice(0,500000),markdown:String(b.snapshot?.quote?.markdown||b.snapshot?.quote?.text||'').slice(0,1000000),html:String(b.snapshot?.quote?.html||'').slice(0,300000),charStart:Number.isFinite(b.snapshot?.quote?.charStart)?b.snapshot.quote.charStart:0,charEnd:Number.isFinite(b.snapshot?.quote?.charEnd)?b.snapshot.quote.charEnd:0},comment:String(b.snapshot?.comment||'').slice(0,100000),folder:normalizeFolder(b.snapshot?.folder||tr('未分类', 'Unfiled')),tags:uniqueTags(b.snapshot?.tags||[]),highlightColor:normalizeHighlightColor(b.snapshot?.highlightColor||'yellow'),source:{...(b.snapshot?.source||{}),title:String(b.snapshot?.source?.title||'').slice(0,2000),url:safeSourceUrl(b.snapshot?.source?.url)},anchor:{...(b.snapshot?.anchor||{})},context:{before:String(b.snapshot?.context?.before||'').slice(-600),after:String(b.snapshot?.context?.after||'').slice(0,600)},createdAt:b.snapshot?.createdAt||''}})):[]};}

function sanitizeImportedItem(x){x.source={...(x.source||{}),title:String(x.source?.title||'').slice(0,2000),url:safeSourceUrl(x.source?.url)};x.quote.html=sanitizeSavedHtml(x.quote.html||'');x.quote.text=String(x.quote.text||'').slice(0,500000);x.quote.markdown=String(x.quote.markdown||'').slice(0,1000000);x.comment=String(x.comment||'').slice(0,100000);x.context={before:String(x.context?.before||'').slice(-600),after:String(x.context?.after||'').slice(0,600)};return x;}
function sanitizeImportedNote(n){n.title=String(n.title||tr('未命名笔记', 'Untitled note')).slice(0,500);n.body=String(n.body||'').slice(0,200000);n.blocks=(n.blocks||[]).slice(0,500).map(b=>{b.snapshot.quote.html=sanitizeSavedHtml(b.snapshot.quote.html||'');b.snapshot.source={...(b.snapshot.source||{}),title:String(b.snapshot.source?.title||'').slice(0,2000),url:safeSourceUrl(b.snapshot.source?.url)};return b;});return n;}
function dedupeItems(arr){const ids=new Set(),sigs=new Set(),out=[];for(const x0 of arr){const x=migrateItem(x0),sig=itemSignature(x);if(ids.has(x.id)||sigs.has(sig))continue;ids.add(x.id);sigs.add(sig);out.push(x);}return out.sort(sorter('newest'));}
function dedupeNotes(arr){const ids=new Set(),sigs=new Set(),out=[];for(const n0 of arr){const n=migrateNote(n0),sig=[normalizeText(n.title),n.blocks.map(b=>b.itemId||normalizeText(b.snapshot?.quote?.text).slice(0,120)).join('|')].join('::');if(ids.has(n.id)||sigs.has(sig))continue;ids.add(n.id);sigs.add(sig);out.push(n);}return out.sort(sorter('newest'));}
function itemSignature(x){return[x.source?.url||'',normalizeText(x.quote?.text||'').slice(0,1000),x.quote?.charStart??'',x.anchor?.messageId||''].join('|');}

function sanitizeSavedHtml(html){const doc=new DOMParser().parseFromString(`<div id="root">${html||''}</div>`,'text/html');const root=doc.getElementById('root');root.querySelectorAll('script,style,iframe,object,embed,form,input,button,textarea,select,svg,link,meta').forEach(n=>n.remove());root.querySelectorAll('*').forEach(n=>{[...n.attributes].forEach(a=>{const name=a.name.toLowerCase(),value=a.value||'';if(name.startsWith('on')||['style','class','id','srcset'].includes(name))n.removeAttribute(a.name);if(name==='href'&&!/^(https?:|mailto:|#)/i.test(value))n.removeAttribute(a.name);if(name==='src'&&!/^(https?:|data:image\/(png|jpeg|jpg|gif|webp|avif);base64,)/i.test(value))n.removeAttribute(a.name);});});return root.innerHTML;}
function getRemoteImages(item){const doc=new DOMParser().parseFromString(`<div>${item.quote?.html||''}</div>`,'text/html');return[...new Set([...doc.images].map(img=>img.src).filter(src=>/^https?:/i.test(src)))];}
function countDataImages(html){return(String(html||'').match(/<img\b[^>]*\bsrc=["']data:image\//gi)||[]).length;}
function originPattern(url){try{const u=new URL(url);return`${u.protocol}//${u.host}/*`;}catch{return null;}}
function sanitizePrefs(raw={}){return{persistentHighlights:raw.persistentHighlights!==false,lastFolder:normalizeFolder(raw.lastFolder||tr('未分类', 'Unfiled')),lastColor:normalizeHighlightColor(raw.lastColor||'yellow')}}
function safeSourceUrl(value){try{const u=new URL(String(value||''));return /^https?:$/.test(u.protocol)?u.href:'';}catch{return'';}}
function normalizeFolder(s){return String(s||tr('未分类', 'Unfiled')).split(/[\\/]+/).map(x=>x.trim()).filter(Boolean).join('/')||tr('未分类', 'Unfiled');}
function uniqueTags(xs){return[...new Set((xs||[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,100);}
function normalizeHighlightColor(x){return HIGHLIGHT_COLORS.has(String(x||''))?String(x):'yellow';}
function colorLabel(c){return({yellow:tr('黄色', 'Yellow'),green:tr('绿色', 'Green'),blue:tr('蓝色', 'Blue'),pink:tr('粉色', 'Pink'),purple:tr('紫色', 'Purple')})[c]||tr('黄色', 'Yellow');}
function colorOptions(selectedColor){return[...HIGHLIGHT_COLORS].map(c=>`<option value="${c}" ${c===selectedColor?'selected':''}>${colorLabel(c)}${tr('高亮', ' highlight')}</option>`).join('');}
function normalizeText(s){return String(s||'').replace(/\s+/g,' ').trim();}
function sorter(mode){return(a,b)=>{const ta=Date.parse(mode==='updated'?a.updatedAt:a.createdAt)||0,tb=Date.parse(mode==='updated'?b.updatedAt:b.createdAt)||0;return mode==='oldest'?ta-tb:tb-ta;};}
function pruneSelection(){const ids=new Set(items.map(x=>x.id));[...selected].forEach(id=>{if(!ids.has(id))selected.delete(id);});}
function download(name,text,type){downloadBlob(name,new Blob([text],{type}),type);}
function downloadBlob(name, blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
function stamp(){return new Date().toISOString().slice(0,10);}
function fmtDate(s){try{return new Intl.DateTimeFormat(tr('zh-CN', 'en'),{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(s));}catch{return'';}}
function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));}
function escAttr(s){return esc(s).replace(/`/g,'&#96;');}

function localizePanel() {
  if (isChinese) return;
  document.documentElement.lang = 'en';
  const labels = {
    "重新打开原会话时自动恢复已收藏高亮": "Restore highlights on saved answers",
    "页面高亮：开": "Highlights on",
    "把当前筛选或选中的资料整理成可粘贴给 ChatGPT 的上下文": "Copy the selected or filtered passages for ChatGPT",
    "复制给GPT": "Copy for GPT",
    "导入 JSON 备份": "Import JSON backup",
    "导入": "Import",
    "导出": "Export",
    "视图切换": "Views",
    "摘录": "Excerpts",
    "组合笔记": "Notes",
    "搜索摘录、批注、标签、来源…": "Search saved excerpts…",
    "按高亮颜色筛选": "Filter by highlight color",
    "全部颜色": "All colors",
    "黄色": "Yellow",
    "绿色": "Green",
    "蓝色": "Blue",
    "粉色": "Pink",
    "紫色": "Purple",
    "按标签筛选": "Filter by tag",
    "全部标签": "All tags",
    "排序": "Sort",
    "最新收藏": "Newest",
    "最早收藏": "Oldest",
    "最近修改": "Updated",
    "已选 0 条": "Selected (0)",
    "全选当前": "Select visible",
    "移动": "Move",
    "加标签": "Tag",
    "新建组合笔记": "New note",
    "追加到笔记": "Add to note",
    "删除": "Delete",
    "取消选择": "Clear",
    "导出当前结果": "Export results",
    "PDF（打印）": "PDF (print)",
    "JSON 完整备份": "JSON backup (all)",
    "取消": "Cancel",
    "确定": "Confirm"
  };
  // Translate static UI before loading any user data.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const key = node.data.trim();
    if (Object.hasOwn(labels, key)) node.data = node.data.replace(key, labels[key]);
  }
  for (const element of document.querySelectorAll('[title], [placeholder], [aria-label]')) {
    for (const attr of ['title', 'placeholder', 'aria-label']) {
      const key = element.getAttribute(attr);
      if (Object.hasOwn(labels, key)) element.setAttribute(attr, labels[key]);
    }
  }
}
