(() => {
  if (window.__oshimadoSsInstalled) return;
  window.__oshimadoSsInstalled = true;

  const OSHIMADO_ORIGIN = 'https://chimuncho.github.io';
  const WATCH_URL_RE = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}#oshimado_popup$/;
  const isYouTubeHost = /(^|\.)youtube(?:-nocookie)?\.com$/i.test(location.hostname);

  // =========================================================================
  // 0. 推しマド！本体ページからのミニウィンドウ開閉リクエスト＆ハンドシェイク
  // =========================================================================
  if (!isYouTubeHost && window.top === window.self) {
    if (location.origin !== OSHIMADO_ORIGIN) return;

    const notifyReady = () => {
      window.postMessage(
        {
          type: 'OSHIMADO_EXT_READY',
          version: '1.3.3'
        },
        OSHIMADO_ORIGIN
      );
    };

    notifyReady();

    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== OSHIMADO_ORIGIN) return;
      const data = event.data;
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'OSHIMADO_EXT_PING') {
        notifyReady();
        return;
      }

      if (data.type !== 'OSHIMADO_OPEN_WATCH_POPUP_REQ') return;
      if (!document.getElementById('stage-container')) return;

      const targetUrl = String(data.url || '');
      if (!WATCH_URL_RE.test(targetUrl)) {
        window.postMessage(
          {
            type: 'OSHIMADO_OPEN_WATCH_POPUP_RES',
            requestId: data.requestId,
            ok: false,
            reused: false
          },
          OSHIMADO_ORIGIN
        );
        return;
      }

      chrome.runtime.sendMessage(
        {
          type: 'OSHIMADO_OPEN_WATCH_POPUP',
          url: targetUrl,
          width: data.width,
          height: data.height,
          left: data.left,
          top: data.top
        },
        (response) => {
          const lastErr = chrome.runtime.lastError;
          window.postMessage(
            {
              type: 'OSHIMADO_OPEN_WATCH_POPUP_RES',
              requestId: data.requestId,
              ok: Boolean(!lastErr && response && response.ok),
              reused: Boolean(response && response.reused)
            },
            OSHIMADO_ORIGIN
          );
        }
      );
    });
    return;
  }

  // =========================================================================
  // 1. 埋め込みプレイヤー内の待機画面UI・サムネイル表示補正（推しマド配下のみ）
  // =========================================================================
  const isOshimadoEmbed =
    window.top !== window.self &&
    Boolean(location.ancestorOrigins && location.ancestorOrigins[0] === OSHIMADO_ORIGIN);

  if (isOshimadoEmbed) {
    const style = document.createElement('style');
    style.id = 'oshimado-embed-ui-fix';
    style.textContent = `
      /* 待機サムネイルの全体表示（見切れ防止） */
      .ytp-cued-thumbnail-overlay-image,
      .ytp-offline-slate,
      .ytp-offline-slate-background {
        background-size: contain !important;
        background-repeat: no-repeat !important;
        background-position: center !important;
        background-color: #000 !important;
      }

      /* 「通知を受け取る」バーのはみ出し防止 */
      .ytp-offline-slate-bar {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
        left: 8px !important;
        right: 8px !important;
        width: auto !important;
        max-width: calc(100% - 16px) !important;
        height: auto !important;
        min-height: 40px !important;
        padding: 6px 10px !important;
        box-sizing: border-box !important;
      }
      .ytp-offline-slate-messages {
        min-width: 0 !important;
        flex: 1 !important;
        overflow: hidden !important;
      }
      .ytp-offline-slate-button {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 5px !important;
        width: auto !important;
        height: auto !important;
        min-height: 30px !important;
        padding: 5px 10px !important;
        white-space: nowrap !important;
        flex-shrink: 0 !important;
        line-height: 1.2 !important;
        box-sizing: border-box !important;
      }
      .ytp-offline-slate-button-icon {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 18px !important;
        height: 18px !important;
        margin: 0 !important;
        flex-shrink: 0 !important;
      }
      .ytp-offline-slate-button-text {
        display: inline-block !important;
        white-space: nowrap !important;
        font-size: 12px !important;
        line-height: 1.2 !important;
        margin: 0 !important;
      }

      /* サブ枠など横幅が狭いフレーム用のコンパクト調整 */
      @media (max-width: 520px) {
        .ytp-offline-slate-bar {
          left: 6px !important;
          right: 6px !important;
          max-width: calc(100% - 12px) !important;
          gap: 5px !important;
          min-height: 34px !important;
          padding: 4px 7px !important;
        }
        .ytp-offline-slate-icon {
          width: 18px !important;
          height: 18px !important;
          margin-right: 4px !important;
          flex-shrink: 0 !important;
        }
        .ytp-offline-slate-main-text {
          font-size: 12px !important;
          line-height: 1.2 !important;
        }
        .ytp-offline-slate-subtitle-text {
          font-size: 10px !important;
          line-height: 1.2 !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
        }
        .ytp-offline-slate-button {
          gap: 4px !important;
          min-height: 26px !important;
          padding: 4px 7px !important;
        }
        .ytp-offline-slate-button-icon {
          width: 15px !important;
          height: 15px !important;
        }
        .ytp-offline-slate-button-text {
          font-size: 11px !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // =========================================================================
  // 2. ミニウィンドウ（#oshimado_popup）専用の自動再生停止＆チャット閉じる
  // =========================================================================
  const isPopupWindow = (() => {
    if (window.top !== window.self) return false;
    try {
      if (location.hash && location.hash.includes('oshimado_popup')) {
        sessionStorage.setItem('oshimado_is_popup', '1');
        return true;
      }
      return sessionStorage.getItem('oshimado_is_popup') === '1';
    } catch (e) {
      return Boolean(location.hash && location.hash.includes('oshimado_popup'));
    }
  })();

  if (isPopupWindow) {
    const MONITOR_TIMEOUT_MS = 30000;
    let currentVideoId = '';
    let blockUntilMs = 0;
    let monitorDeadlineMs = 0;
    let userInteracted = false;
    let isProgrammaticClick = false;
    let chatClosedForVideoId = '';
    let observer = null;
    let pollTimerId = null;
    let rafScheduled = false;

    function getCurrentWatchVideoId() {
      try {
        return new URLSearchParams(location.search).get('v') || '';
      } catch (e) {
        return '';
      }
    }

    function isEditableTarget(target) {
      if (!target || !(target instanceof Element)) return false;
      if (target.isContentEditable) return true;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return Boolean(target.closest('[contenteditable="true"], #contenteditable-root'));
    }

    function stopMonitoring() {
      if (observer) {
        observer.disconnect();
      }
      if (pollTimerId !== null) {
        clearInterval(pollTimerId);
        pollTimerId = null;
      }
      rafScheduled = false;
    }

    function shouldStopMonitoring() {
      const now = Date.now();
      const pauseDone = userInteracted || now > blockUntilMs;
      const chatDone = Boolean(currentVideoId && chatClosedForVideoId === currentVideoId);
      const timedOut = monitorDeadlineMs > 0 && now >= monitorDeadlineMs;
      return pauseDone && (chatDone || timedOut);
    }

    function runPopupMaintenance() {
      const vid = getCurrentWatchVideoId();
      if (vid && vid !== currentVideoId) {
        resetStateForVideo(vid);
      }
      enforcePauseIfNeeded();
      closeLiveChatIfOpen();
      if (shouldStopMonitoring()) {
        stopMonitoring();
      }
    }

    function startMonitoring() {
      const root = document.body || document.documentElement;
      if (!root) {
        window.addEventListener('DOMContentLoaded', startMonitoring, { once: true });
        return;
      }

      if (!observer) {
        observer = new MutationObserver(() => {
          if (rafScheduled) return;
          rafScheduled = true;
          requestAnimationFrame(() => {
            rafScheduled = false;
            runPopupMaintenance();
          });
        });
      }

      observer.disconnect();
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['collapsed', 'src']
      });

      if (pollTimerId === null) {
        pollTimerId = setInterval(() => {
          runPopupMaintenance();
        }, 400);
      }
    }

    function resetStateForVideo(vid) {
      if (!vid || vid === currentVideoId) return;
      const now = Date.now();
      currentVideoId = vid;
      userInteracted = false;
      blockUntilMs = now + 6000;
      monitorDeadlineMs = now + MONITOR_TIMEOUT_MS;
      chatClosedForVideoId = '';
      startMonitoring();
    }

    document.addEventListener('pointerdown', (e) => {
      if (isProgrammaticClick) return;
      if (e.target && e.target.closest && e.target.closest('#movie_player, .html5-video-player')) {
        userInteracted = true;
        blockUntilMs = 0;
        if (shouldStopMonitoring()) stopMonitoring();
      }
    }, true);

    document.addEventListener('keydown', (e) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        userInteracted = true;
        blockUntilMs = 0;
        if (shouldStopMonitoring()) stopMonitoring();
      }
    }, true);

    function enforcePauseIfNeeded(videoEl) {
      if (userInteracted) return;
      if (Date.now() <= blockUntilMs) {
        const video = videoEl || document.querySelector('video.html5-main-video') || document.querySelector('video');
        if (video && !video.paused) {
          try {
            video.pause();
          } catch (e) {}
        }
      }
    }

    function closeLiveChatIfOpen() {
      if (!currentVideoId || chatClosedForVideoId === currentVideoId) return;

      const chatFrame = document.querySelector('ytd-live-chat-frame#chat, ytd-live-chat-frame');
      if (!chatFrame) return;

      if (chatFrame.hasAttribute('collapsed')) {
        chatClosedForVideoId = currentVideoId;
        return;
      }

      const toggleBtn =
        chatFrame.querySelector('#show-hide-button button') ||
        chatFrame.querySelector('#show-hide-button yt-button-shape button') ||
        chatFrame.querySelector('#show-hide-button a') ||
        chatFrame.querySelector('button[aria-label*="チャット"]');

      if (toggleBtn) {
        isProgrammaticClick = true;
        try {
          toggleBtn.click();
        } finally {
          isProgrammaticClick = false;
        }
        if (chatFrame.hasAttribute('collapsed')) {
          chatClosedForVideoId = currentVideoId;
        }
      }
    }

    resetStateForVideo(getCurrentWatchVideoId());

    ['play', 'playing', 'timeupdate'].forEach((evtName) => {
      document.addEventListener(evtName, (e) => {
        if (e.target && e.target.tagName === 'VIDEO') {
          enforcePauseIfNeeded(e.target);
        }
      }, true);
    });

    ['yt-navigate-finish', 'yt-page-data-updated', 'hashchange', 'popstate'].forEach((evtName) => {
      window.addEventListener(evtName, () => {
        const vid = getCurrentWatchVideoId();
        resetStateForVideo(vid);
        runPopupMaintenance();
      });
    });
  }

  // =========================================================================
  // 3. スクリーンショット撮影リクエスト受信（埋め込みプレイヤー内）
  // =========================================================================
  function sanitizeFilename(str) {
    return String(str || '')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .trim();
  }

  function formatTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  function getVideoIdFromLocation() {
    const match = location.pathname.match(/\/embed\/([^/?]+)/);
    return match ? match[1] : '';
  }

  function buildBoundedFilename({ prefix = '推しマド', slotLabel = '', label = '', timestamp = '' }) {
    const fixedParts = [prefix, slotLabel, timestamp].filter(Boolean);
    const fixedLen = fixedParts.join('_').length + (label ? 1 : 0) + 4; // 区切り"_" + ".png"
    const maxLabelLen = Math.max(8, 80 - fixedLen);
    const safeLabel = label ? label.slice(0, maxLabelLen) : '';
    const base = [prefix, slotLabel, safeLabel, timestamp].filter(Boolean).join('_') || 'stream';
    return `${base}.png`;
  }

  function replyToParent(payload) {
    if (!window.parent || window.parent === window) return;
    window.parent.postMessage(payload, OSHIMADO_ORIGIN);
  }

  window.addEventListener('message', (event) => {
    if (window.top === window.self) return;
    if (event.origin !== OSHIMADO_ORIGIN || event.source !== window.parent) return;

    const data = event.data;
    if (!data || data.type !== 'OSHIMADO_CAPTURE_REQUEST') return;

    const requestId = data.requestId || '';
    const video = document.querySelector('video.html5-main-video') || document.querySelector('video');

    if (!video || !video.videoWidth || !video.videoHeight) {
      replyToParent({
        type: 'OSHIMADO_CAPTURE_RESULT',
        requestId,
        ok: false,
        error: '動画がまだ再生準備できていません'
      });
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const slotLabel = data.slotLabel ? sanitizeFilename(data.slotLabel) : '';
      const labelPart = data.label ? sanitizeFilename(data.label) : '';
      const videoId = sanitizeFilename(data.videoId || getVideoIdFromLocation() || 'stream');
      const filename = buildBoundedFilename({
        prefix: '推しマド',
        slotLabel,
        label: labelPart || videoId,
        timestamp: formatTimestamp()
      });

      canvas.toBlob((blob) => {
        if (!blob) {
          replyToParent({
            type: 'OSHIMADO_CAPTURE_RESULT',
            requestId,
            ok: false,
            error: '画像の生成に失敗しました'
          });
          return;
        }

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);

        replyToParent({
          type: 'OSHIMADO_CAPTURE_RESULT',
          requestId,
          ok: true,
          width: canvas.width,
          height: canvas.height,
          filename
        });
      }, 'image/png');
    } catch (err) {
      replyToParent({
        type: 'OSHIMADO_CAPTURE_RESULT',
        requestId,
        ok: false,
        error: err && err.message ? err.message : 'キャプチャエラー'
      });
    }
  });
})();