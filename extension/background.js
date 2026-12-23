const isChinese = /^zh/i.test(chrome.i18n?.getUILanguage() || navigator.language);
const tr = (zh, en) => isChinese ? zh : en;
const STORAGE_KEY = 'cgptNotebookItems';
const NOTES_KEY = 'cgptNotebookNotes';
const META_KEY = 'cgptNotebookMeta';
const PREFS_KEY = 'cgptNotebookPrefs';
const SCHEMA_VERSION = 4;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const SAFE_IMAGE_TYPES = new Set(['image/png','image/jpeg','image/gif','image/webp','image/avif']);

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  const data = await chrome.storage.local.get([STORAGE_KEY, NOTES_KEY, META_KEY, PREFS_KEY]);
  // Reloading an unpacked extension must not rewrite existing collections.
  const initial = { [META_KEY]: { ...data[META_KEY], schemaVersion: SCHEMA_VERSION, installedVersion: chrome.runtime.getManifest().version } };
  if (!(STORAGE_KEY in data)) initial[STORAGE_KEY] = [];
  if (!(NOTES_KEY in data)) initial[NOTES_KEY] = [];
  if (!(PREFS_KEY in data)) initial[PREFS_KEY] = { persistentHighlights:true };
  await chrome.storage.local.set(initial);
  await refreshBadge();
});

chrome.runtime.onStartup.addListener(refreshBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) refreshBadge();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) return;

  if (message.type === 'NOTE_SAVED') {
    refreshBadge();
    if (sender.tab?.id) chrome.sidePanel.open({ tabId: sender.tab.id }).catch(() => {});
    sendResponse?.({ ok: true });
    return true;
  }

  if (message.type === 'OPEN_SIDE_PANEL') {
    if (sender.tab?.id) {
      chrome.sidePanel.open({ tabId: sender.tab.id })
        .then(() => sendResponse?.({ ok: true }))
        .catch((error) => sendResponse?.({ ok: false, error: String(error) }));
      return true;
    }
  }

  if (message.type === 'JUMP_TO_SOURCE') {
    jumpToSource(message.item)
      .then((result) => sendResponse?.({ ok: true, ...result }))
      .catch((error) => sendResponse?.({ ok: false, error: String(error) }));
    return true;
  }

  if (message.type === 'CACHE_ITEM_IMAGES') {
    cacheItemImages(message.itemId, message.urls || [])
      .then(sendResponse)
      .catch(error => sendResponse({ ok:false, error:String(error?.message || error) }));
    return true;
  }
});


async function refreshBadge() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const count = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY].length : 0;
  await chrome.action.setBadgeText({ text: count ? String(Math.min(count, 999)) : '' });
}

async function jumpToSource(item) {
  if (!item?.source?.url) throw new Error(tr('缺少来源 URL', 'Missing source link'));
  if (!isAllowedChatGptUrl(item.source.url)) throw new Error(tr('来源 URL 不是受支持的 ChatGPT 会话地址', 'Unsupported ChatGPT link'));
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (active?.id && sameConversationUrl(active.url, item.source.url)) {
    try {
      const res = await chrome.tabs.sendMessage(active.id, { type: 'JUMP_TO_ANCHOR', item });
      return { reusedTab:true, locateResult:res };
    } catch (_) {}
  }

  const tab = await chrome.tabs.create({ url: item.source.url, active: true });
  // Address just the new tab, retrying until the document_idle listener is ready.
  // Never persist a second copy of the note or trigger multiple simultaneous jumps.
  for (let i = 0; i < 60; i++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    const current = await chrome.tabs.get(tab.id);
    if (!sameConversationUrl(current.url, item.source.url)) {
      if (!current.url || current.url === 'about:blank') continue;
      break;
    }
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type:'JUMP_TO_ANCHOR', item, opening:true });
      return { reusedTab:false, locateResult:res };
    } catch (_) { /* navigation still in progress */ }
  }
  throw new Error(tr('原会话尚未就绪，请加载后重试', 'Wait for the chat to load and retry.'));
}

async function cacheItemImages(itemId, urls) {
  if (!itemId || !Array.isArray(urls) || !urls.length) return { ok:true, cached:0, failed:0 };
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const items = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
  const item = items.find(x => x.id === itemId);
  if (!item) throw new Error(tr('找不到要更新的摘录', 'Excerpt no longer available'));

  let html = String(item.quote?.html || '');
  let cached = 0, failed = 0;
  const assets = [];

  for (const url of [...new Set(urls)].slice(0, 20)) {
    try {
      if (!/^https?:/i.test(url)) continue;
      const response = await fetch(url, { credentials:'omit', cache:'force-cache' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!SAFE_IMAGE_TYPES.has(type)) throw new Error(tr('不支持或不安全的图片类型', 'Unsupported image format'));
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_IMAGE_BYTES) throw new Error(tr('图片超过 8 MB 限制', 'Image exceeds 8 MB'));
      const dataUrl = `data:${type};base64,${arrayBufferToBase64(buffer)}`;
      html = replaceUrlInHtml(html, url, dataUrl);
      assets.push({ originalUrl:url, mime:type, bytes:buffer.byteLength, cachedAt:new Date().toISOString() });
      cached++;
    } catch (_) { failed++; }
  }

  item.quote = { ...(item.quote || {}), html };
  item.assets = {
    ...(item.assets || {}),
    offlineImageCount: countDataImages(html),
    cachedImages: [...(item.assets?.cachedImages || []), ...assets]
  };
  item.updatedAt = new Date().toISOString();
  await chrome.storage.local.set({ [STORAGE_KEY]: items });
  return { ok:true, cached, failed };
}

function replaceUrlInHtml(html, url, dataUrl) {
  const variants = new Set([url, url.replace(/&/g,'&amp;'), encodeURI(url)]);
  let out = html;
  for (const v of variants) if (v) out = out.split(v).join(dataUrl);
  return out;
}

function countDataImages(html) {
  return (String(html || '').match(/<img\b[^>]*\bsrc=["']data:image\//gi) || []).length;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i=0; i<bytes.length; i+=chunk) binary += String.fromCharCode(...bytes.subarray(i, i+chunk));
  return btoa(binary);
}

function sameConversationUrl(a, b) {
  try {
    const ua = new URL(a || '');
    const ub = new URL(b || '');
    const id = url => url.pathname.match(/\/c\/([^/]+)/)?.[1];
    return ua.origin === ub.origin && (ua.pathname === ub.pathname || (id(ua) && id(ua) === id(ub)));
  } catch { return a === b; }
}

function isAllowedChatGptUrl(value) {
  try {
    const u = new URL(value || '');
    return u.protocol === 'https:' && (u.hostname === 'chatgpt.com' || u.hostname.endsWith('.chatgpt.com') || u.hostname === 'chat.openai.com');
  } catch { return false; }
}
