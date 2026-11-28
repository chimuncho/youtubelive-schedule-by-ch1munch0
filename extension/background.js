const OSHIMADO_ORIGIN = 'https://chimuncho.github.io';
const OSHIMADO_PAGE_PREFIX = 'https://chimuncho.github.io/youtubelive-schedule-by-ch1munch0/oshimado.html';
const WATCH_URL_RE = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}#oshimado_popup$/;

let cachedWindowId = null;
let cachedTabId = null;
let popupQueue = Promise.resolve();

function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

async function getSavedPopupState() {
  if (cachedWindowId !== null && cachedTabId !== null) {
    return { windowId: cachedWindowId, tabId: cachedTabId };
  }
  try {
    const data = await chrome.storage.session.get(['popupWindowId', 'popupTabId']);
    cachedWindowId = data.popupWindowId ?? null;
    cachedTabId = data.popupTabId ?? null;
  } catch (e) {}
  return { windowId: cachedWindowId, tabId: cachedTabId };
}

async function setSavedPopupState(windowId, tabId) {
  cachedWindowId = windowId;
  cachedTabId = tabId;
  try {
    await chrome.storage.session.set({
      popupWindowId: windowId,
      popupTabId: tabId
    });
  } catch (e) {}
}

chrome.windows.onRemoved.addListener(async (winId) => {
  const { windowId } = await getSavedPopupState();
  if (windowId !== null && winId === windowId) {
    await setSavedPopupState(null, null);
  }
});

async function handleOpenWatchPopup(msg) {
  const targetUrl = String(msg.url || '');
  if (!WATCH_URL_RE.test(targetUrl)) {
    return { ok: false, error: 'Invalid watch URL' };
  }

  const width = clampNumber(msg.width, 320, 1920, 640);
  const height = clampNumber(msg.height, 360, 1440, 780);
  const hasLeft = msg.left !== undefined && msg.left !== null && Number.isFinite(Number(msg.left));
  const hasTop = msg.top !== undefined && msg.top !== null && Number.isFinite(Number(msg.top));
  const left = hasLeft ? clampNumber(msg.left, 0, 7680, 0) : undefined;
  const top = hasTop ? clampNumber(msg.top, 0, 4320, 0) : undefined;

  const { windowId, tabId } = await getSavedPopupState();

  if (windowId !== null && tabId !== null) {
    try {
      await chrome.windows.get(windowId);
      await chrome.tabs.get(tabId);

      await chrome.tabs.update(tabId, { url: targetUrl, active: true });
      await chrome.windows.update(windowId, { focused: true });
      return { ok: true, reused: true };
    } catch (e) {
      await setSavedPopupState(null, null);
    }
  }

  const createOptions = {
    url: targetUrl,
    type: 'popup',
    width,
    height,
    focused: true
  };
  if (left !== undefined) createOptions.left = left;
  if (top !== undefined) createOptions.top = top;

  const win = await chrome.windows.create(createOptions);
  let newTabId = win && win.tabs && win.tabs[0] ? win.tabs[0].id : null;
  if (newTabId === null && win && win.id !== undefined) {
    try {
      const populatedWin = await chrome.windows.get(win.id, { populate: true });
      newTabId = populatedWin && populatedWin.tabs && populatedWin.tabs[0] ? populatedWin.tabs[0].id : null;
    } catch (e) {}
  }
  await setSavedPopupState(win.id, newTabId);

  return { ok: true, reused: false };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'OSHIMADO_OPEN_WATCH_POPUP') return;

  const senderOrigin = sender && sender.origin ? sender.origin : '';
  const senderUrl = sender && sender.url ? sender.url : '';
  if (senderOrigin !== OSHIMADO_ORIGIN || !senderUrl.startsWith(OSHIMADO_PAGE_PREFIX)) {
    sendResponse({ ok: false, error: 'Unauthorized sender' });
    return;
  }

  popupQueue = popupQueue
    .then(() => handleOpenWatchPopup(msg))
    .then((res) => {
      sendResponse(res);
    })
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err && err.message ? err.message : 'Popup window error'
      });
    });

  return true;
});
