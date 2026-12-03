/**
 * 設定値
 */
const CONFIG = {
  MASTER_SHEET_NAME: '配信監視一覧',
  CACHE_SHEET_NAME: '配信キャッシュ',
  MANUAL_SHEET_NAME: 'メン限手動枠',
  DIRECTORY_SHEET_NAME: 'チャンネルディレクトリ',
  TAG_MASTER_SHEET_NAME: 'タグマスタ',
  MEMORY_CACHE_KEY: 'LIVE_SCHEDULE_JSON_V8',
  ADMIN_TOKEN_PROP_KEY: 'ADMIN_SECRET_TOKEN',
  FETCH_PER_CHANNEL: 10,
  EXPIRE_HOURS: 5,
  MAX_LIVE_HOLD_HOURS: 12,
  MAX_FUTURE_DAYS: 14,
  MAX_MISS_COUNT: 3,
  MAX_MANUAL_ROWS: 200,
  MAX_DIRECTORY_ROWS: 500,
  NEW_BADGE_MAX_SEEN: 4,
  TAG_AUTO_VISIBLE_MIN_COUNT: 4,
  TIMEZONE: 'Asia/Tokyo'
};

// キャッシュシートの列定義（1始まり）
const CACHE_HEADERS = [[
  'ステータス', '開始タイムスタンプ', '表示日時', 'タイトル', 'チャンネル名',
  'サムネイルURL', '動画ID', 'タグ', 'フィルター表示名', '表示順', 'メン限', 'チャンネルID', '欠落回数', '取得回数'
]];
const CACHE_COL_COUNT = 14;
const CACHE_TEXT_COLS = [3, 4, 5, 6, 7, 8, 9, 12];

// メン限手動枠シートの列定義（1始まり）
const MANUAL_HEADERS = [[
  '動画ID', 'ステータス', '開始タイムスタンプ', '表示日時', 'タイトル', 'チャンネルID', 'チャンネル名', 'サムネイルURL'
]];
const MANUAL_COL_COUNT = 8;
const MANUAL_TEXT_COLS = [1, 2, 4, 5, 6, 7, 8];

// チャンネルディレクトリシートの列定義（1始まり：9列構成）
const DIRECTORY_HEADERS = [[
  'チャンネルID', 'チャンネル名', 'アイコンURL', '登録者数', 'タグ', 'チャンネルURL', '最終更新日時', '最新動画タイムスタンプ', '最新動画投稿日'
]];
const DIRECTORY_COL_COUNT = 9;
const DIRECTORY_TEXT_COLS = [1, 2, 3, 5, 6, 7, 9];

// タグマスタシートの列定義（1始まり）
const TAG_MASTER_HEADERS = [[
  'タグ名', '区分', '表示設定'
]];
const TAG_MASTER_COL_COUNT = 3;
const TAG_MASTER_TEXT_COLS = [1, 2, 3];

const ALLOWED_THUMB_HOSTS = new Set([
  'i.ytimg.com',
  'i1.ytimg.com',
  'i2.ytimg.com',
  'i3.ytimg.com',
  'i4.ytimg.com',
  'img.youtube.com',
  'yt3.ggpht.com',
  'yt3.googleusercontent.com'
]);

/**
 * 【初回セットアップ用】手動登録用の秘密トークンを生成して ScriptProperties に保存する
 */
function setupAdminToken() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty(CONFIG.ADMIN_TOKEN_PROP_KEY);
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    props.setProperty(CONFIG.ADMIN_TOKEN_PROP_KEY, token);
  }
  console.log('=== ブックマークレット設定用トークン（他人に教えないでください） ===');
  console.log(token);
}

/**
 * 【トークン再生成用】トークンが漏洩した疑いがある場合に新しいトークンへ更新する
 */
function rotateAdminToken() {
  const props = PropertiesService.getScriptProperties();
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  props.setProperty(CONFIG.ADMIN_TOKEN_PROP_KEY, token);
  console.log('=== 新しいトークンを発行しました（ブックマークレットも更新してください） ===');
  console.log(token);
}

/**
 * 【同期用】既存の登録チャンネルから「タグマスタ」シートへ未登録タグのみ追記する
 */
function initTagMasterSheet() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    console.warn('他の更新処理が実行中のためスキップしました');
    return;
  }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = getOrCreateTagMasterSheet_(ss);
    const existingSet = new Set();
    const existingRows = [];

    if (sheet.getLastRow() >= 2) {
      const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, TAG_MASTER_COL_COUNT).getValues();
      vals.forEach(r => {
        const name = sanitizeTagName_(r[0]);
        if (name && !existingSet.has(name)) {
          existingSet.add(name);
          existingRows.push([name, String(r[1] || 'サブ').trim() || 'サブ', String(r[2] || '').trim()]);
        }
      });
    }

    const usageMap = countTagUsages_(ss);
    const newEntries = [];
    usageMap.forEach((count, tagName) => {
      if (!existingSet.has(tagName)) {
        newEntries.push({ name: tagName, count: count });
      }
    });

    newEntries.sort((a, b) => b.count - a.count);
    newEntries.forEach(item => {
      existingRows.push([item.name, 'サブ', '']);
    });

    writeRowsSafely_(sheet, TAG_MASTER_HEADERS, existingRows, TAG_MASTER_TEXT_COLS);
    SpreadsheetApp.flush();
    buildPayloadFromSheet_(true);
    console.log(`タグマスタ同期完了: 新規追加 ${newEntries.length}件 / 合計 ${existingRows.length}件`);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 【メンテナンス用】メモリキャッシュを強制クリアし、スプレッドシートの内容を再格納する
 */
function clearMemoryCache() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    console.warn('他の更新処理が実行中のためキャッシュ再構築をスキップしました');
    return;
  }
  try {
    removeAllMemoryCacheKeys_();
    const payload = buildPayloadFromSheet_(true);
    console.log(
      `メモリキャッシュを再構築しました: 配信${payload.lives.length}件 / ` +
      `チャンネル${payload.channels.length}件(${(payload._cacheStats && payload._cacheStats.chunkCount) || 0}分割) / ` +
      `タグ${payload.tagMeta.length}件 / ${formatCacheStatsLog_(payload._cacheStats)}`
    );
  } finally {
    lock.releaseLock();
  }
}

/**
 * キャッシュサイズ・世代情報のログ文字列を生成する
 */
function formatCacheStatsLog_(stats) {
  const s = stats || { genId: '', mainBytes: -1, channelsBytes: -1, chunkBytesList: [], totalBytes: -1, chunkCount: 0 };
  const detail = Array.isArray(s.chunkBytesList) && s.chunkBytesList.length > 0
    ? s.chunkBytesList.map((b, i) => `#${i}:${b}B`).join(', ')
    : 'なし';
  const genLabel = s.genId ? `gen:${s.genId} / ` : '';
  return `${genLabel}サイズ: 配信側 ${s.mainBytes}B / チャンネル側 ${s.channelsBytes}B [${detail}] / 合計 ${s.totalBytes}B`;
}

/**
 * 世代ID付きチャンネル分割キャッシュ用のキー名を生成する
 */
function getChannelCacheChunkKey_(genId, idx) {
  return `${CONFIG.MEMORY_CACHE_KEY}_CH_${genId}_${idx}`;
}

/**
 * 現行世代のメモリキャッシュ（本体＋チャンネル分割チャンク）をすべて削除する
 */
function removeAllMemoryCacheKeys_() {
  const cache = CacheService.getScriptCache();
  const keys = [CONFIG.MEMORY_CACHE_KEY];

  try {
    const mainRaw = cache.get(CONFIG.MEMORY_CACHE_KEY);
    if (mainRaw) {
      const mainObj = JSON.parse(mainRaw);
      const genId = String((mainObj && mainObj._genId) || '');
      const chunkCount = Number(mainObj && mainObj._chunkCount) || 0;
      if (genId && chunkCount > 0 && chunkCount <= 100) {
        for (let i = 0; i < chunkCount; i++) {
          keys.push(getChannelCacheChunkKey_(genId, i));
        }
      }
    }
  } catch (e) {}

  try {
    cache.removeAll(keys);
  } catch (e) {
    keys.forEach(k => {
      try { cache.remove(k); } catch (rmErr) {}
    });
  }
}

/**
 * 世代IDを検証しつつ分割メモリキャッシュからペイロードを復元（欠損・不整合時はnull）
 */
function readMemoryCache_(opts) {
  const skipChannels = !!(opts && opts.skipChannels);
  const cache = CacheService.getScriptCache();
  const mainRaw = cache.get(CONFIG.MEMORY_CACHE_KEY);
  if (!mainRaw) return null;

  let mainObj;
  try {
    mainObj = JSON.parse(mainRaw);
  } catch (e) {
    return null;
  }

  if (!mainObj || !Array.isArray(mainObj.lives) || !Array.isArray(mainObj.tagMeta)) {
    return null;
  }

  const genId = String(mainObj._genId || '');
  const chunkCount = Number(mainObj._chunkCount);
  if (!genId || !Number.isInteger(chunkCount) || chunkCount < 0 || chunkCount > 100) {
    return null;
  }

  const channels = [];
  if (!skipChannels && chunkCount > 0) {
    const chunkKeys = [];
    for (let i = 0; i < chunkCount; i++) {
      chunkKeys.push(getChannelCacheChunkKey_(genId, i));
    }

    let chunkMap;
    try {
      chunkMap = cache.getAll(chunkKeys);
    } catch (e) {
      return null;
    }

    if (!chunkMap) return null;

    for (let i = 0; i < chunkCount; i++) {
      const chunkRaw = chunkMap[chunkKeys[i]];
      if (!chunkRaw) return null;
      try {
        const part = JSON.parse(chunkRaw);
        if (!Array.isArray(part)) return null;
        for (let j = 0; j < part.length; j++) {
          channels.push(part[j]);
        }
      } catch (e) {
        return null;
      }
    }
  }

  const result = Object.assign({}, mainObj, {
    channels: channels
  });
  delete result._genId;
  delete result._chunkCount;
  delete result._channelCount;
  return result;
}

/**
 * メモリキャッシュへ世代ID付きで分割保存（失敗時は旧キャッシュが残らないよう全削除）
 */
function putMemoryCache_(payload) {
  const cache = CacheService.getScriptCache();
  const ttlSec = 21600;
  const maxChunkBytes = 81920; // 約80KB（100KB上限に対する安全マージン）
  const allChannels = Array.isArray(payload.channels) ? payload.channels : [];
  const genId = `${Date.now()}_${Utilities.getUuid().slice(0, 8)}`;

  // 旧世代キーを先に特定しておく（新世代の書き込み成功後に削除する）
  const oldChunkKeys = [];
  try {
    const prevMainRaw = cache.get(CONFIG.MEMORY_CACHE_KEY);
    if (prevMainRaw) {
      const prevMainObj = JSON.parse(prevMainRaw);
      const prevGenId = String((prevMainObj && prevMainObj._genId) || '');
      const prevChunkCount = Number(prevMainObj && prevMainObj._chunkCount) || 0;
      if (prevGenId && prevGenId !== genId && prevChunkCount > 0 && prevChunkCount <= 100) {
        for (let i = 0; i < prevChunkCount; i++) {
          oldChunkKeys.push(getChannelCacheChunkKey_(prevGenId, i));
        }
      }
    }
  } catch (e) {}

  try {
    // 累積バイト数が約80KBに達したら次のチャンクへ分割
    const chunks = [];
    let currentChunk = [];
    let currentBytes = 2; // '[]'

    for (let i = 0; i < allChannels.length; i++) {
      const item = allChannels[i];
      const itemJson = JSON.stringify(item);
      const itemBytes = Utilities.newBlob(itemJson).getBytes().length;
      if (itemBytes + 2 > 102400) {
        throw new Error(`単一チャンネルデータが100KB制限を超過 (${itemBytes} bytes)`);
      }
      const addedBytes = itemBytes + (currentChunk.length > 0 ? 1 : 0);
      if (currentChunk.length > 0 && (currentBytes + addedBytes > maxChunkBytes)) {
        chunks.push(currentChunk);
        currentChunk = [item];
        currentBytes = 2 + itemBytes;
      } else {
        currentChunk.push(item);
        currentBytes += addedBytes;
      }
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    const mainPayload = {
      _genId: genId,
      _chunkCount: chunks.length,
      _channelCount: allChannels.length,
      lives: Array.isArray(payload.lives) ? payload.lives : [],
      lastUpdated: payload.lastUpdated || '未更新',
      lastUpdatedMs: Number(payload.lastUpdatedMs) || 0,
      lastAttemptedMs: Number(payload.lastAttemptedMs) || 0,
      updateStatus: payload.updateStatus || 'success',
      errorSummary: payload.errorSummary || '',
      tagOrder: Array.isArray(payload.tagOrder) ? payload.tagOrder : [],
      tagMeta: Array.isArray(payload.tagMeta) ? payload.tagMeta : []
    };

    const mainJson = JSON.stringify(mainPayload);
    const mainBytes = Utilities.newBlob(mainJson).getBytes().length;
    if (mainBytes > 102400) {
      throw new Error(`配信/メタキャッシュが100KB制限を超過 (${mainBytes} bytes)`);
    }

    const chunkEntries = {};
    const chunkBytesList = [];
    let channelsBytes = 0;

    for (let idx = 0; idx < chunks.length; idx++) {
      const chunkJson = JSON.stringify(chunks[idx]);
      const chunkBytes = Utilities.newBlob(chunkJson).getBytes().length;
      if (chunkBytes > 102400) {
        throw new Error(`チャンネルチャンク#${idx}が100KB制限を超過 (${chunkBytes} bytes)`);
      }
      chunkBytesList.push(chunkBytes);
      channelsBytes += chunkBytes;
      chunkEntries[getChannelCacheChunkKey_(genId, idx)] = chunkJson;
    }

    // 1. 新世代のチャンク＆本体を先に書き込む（キャッシュ空白時間を防ぐ）
    if (chunks.length > 0) {
      cache.putAll(chunkEntries, ttlSec);
    }
    cache.put(CONFIG.MEMORY_CACHE_KEY, mainJson, ttlSec);

    // 2. 書き込み成功後に旧世代のチャンクキーのみを削除
    if (oldChunkKeys.length > 0) {
      try {
        cache.removeAll(oldChunkKeys);
      } catch (rmErr) {
        oldChunkKeys.forEach(k => {
          try { cache.remove(k); } catch (e2) {}
        });
      }
    }

    return {
      genId: genId,
      mainBytes: mainBytes,
      channelsBytes: channelsBytes,
      chunkBytesList: chunkBytesList,
      totalBytes: mainBytes + channelsBytes,
      chunkCount: chunks.length
    };
  } catch (e) {
    removeAllMemoryCacheKeys_();
    console.warn('メモリキャッシュ分割保存スキップ（旧キャッシュ削除済み）: ' + e.message);
    return {
      genId: '',
      mainBytes: -1,
      channelsBytes: -1,
      chunkBytesList: [],
      totalBytes: -1,
      chunkCount: 0
    };
  }
}

/**
 * 「タグマスタ」シートを取得（なければ自動作成）
 */
function getOrCreateTagMasterSheet_(ss) {
  let sheet = ss.getSheetByName(CONFIG.TAG_MASTER_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.TAG_MASTER_SHEET_NAME);
    writeRowsSafely_(sheet, TAG_MASTER_HEADERS, [], TAG_MASTER_TEXT_COLS);
  }
  return sheet;
}

/**
 * タグ文字列の正規化（制御文字除去・最大30文字）
 */
function sanitizeTagName_(raw) {
  return String(raw || '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, 30);
}

/**
 * 全チャンネル（ディレクトリ＋配信監視）からタグごとのユニーク使用チャンネル数を集計する
 */
function countTagUsages_(ss) {
  const channelTagsMap = new Map();

  const collectFromSheet = (sheetName, idColIdx, tagColIdx) => {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) return;
    const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(idColIdx, tagColIdx) + 1).getValues();
    rows.forEach((row, i) => {
      const chKey = String(row[idColIdx] || `${sheetName}_${i}`).trim();
      const tags = String(row[tagColIdx] || '').split(/[,、]/).map(sanitizeTagName_).filter(Boolean);
      if (tags.length === 0) return;
      if (!channelTagsMap.has(chKey)) channelTagsMap.set(chKey, new Set());
      const set = channelTagsMap.get(chKey);
      tags.forEach(t => set.add(t));
    });
  };

  collectFromSheet(CONFIG.DIRECTORY_SHEET_NAME, 0, 4);
  collectFromSheet(CONFIG.MASTER_SHEET_NAME, 0, 1);

  const usageCountMap = new Map();
  channelTagsMap.forEach(tagSet => {
    tagSet.forEach(t => {
      usageCountMap.set(t, (usageCountMap.get(t) || 0) + 1);
    });
  });

  return usageCountMap;
}

/**
 * 「タグマスタ」と使用回数を統合したタグメタデータ配列（tagMeta）を構築する
 */
function buildTagMeta_(ss) {
  const usageMap = countTagUsages_(ss);
  const tagSheet = ss.getSheetByName(CONFIG.TAG_MASTER_SHEET_NAME);
  const seen = new Set();
  const tagMeta = [];

  if (tagSheet && tagSheet.getLastRow() >= 2) {
    const rows = tagSheet.getRange(2, 1, tagSheet.getLastRow() - 1, TAG_MASTER_COL_COUNT).getValues();
    rows.forEach(row => {
      const name = sanitizeTagName_(row[0]);
      if (!name || seen.has(name)) return;
      seen.add(name);

      const rawGroup = String(row[1] || '').trim().toLowerCase();
      const group = (rawGroup === 'メイン' || rawGroup === 'main') ? 'main' : 'sub';

      const rawVis = String(row[2] || '').trim().toLowerCase();
      let visibility = 'auto';
      if (rawVis === '常時' || rawVis === 'always' || rawVis === '表示') visibility = 'always';
      else if (rawVis === '折りたたみ' || rawVis === 'fold' || rawVis === '隠す') visibility = 'fold';

      const count = usageMap.get(name) || 0;
      const isFolded = (visibility === 'always')
        ? false
        : (visibility === 'fold')
          ? true
          : (count < CONFIG.TAG_AUTO_VISIBLE_MIN_COUNT);

      tagMeta.push({
        name: name,
        group: group,
        count: count,
        visibility: visibility,
        isFolded: isFolded
      });
    });
  }

  const unmastered = [];
  usageMap.forEach((count, name) => {
    if (!seen.has(name)) {
      unmastered.push({ name: name, count: count });
    }
  });
  unmastered.sort((a, b) => b.count - a.count);
  unmastered.forEach(item => {
    tagMeta.push({
      name: item.name,
      group: 'sub',
      count: item.count,
      visibility: 'auto',
      isFolded: item.count < CONFIG.TAG_AUTO_VISIBLE_MIN_COUNT
    });
  });

  return tagMeta;
}

/**
 * 新規タグが入力された際に「タグマスタ」へ自動追記する（ロック保持中に呼ぶこと）
 */
function ensureTagsInMaster_(ss, tagsArray) {
  if (!Array.isArray(tagsArray) || tagsArray.length === 0) return;
  const sheet = getOrCreateTagMasterSheet_(ss);
  const existingSet = new Set();
  const rows = [];

  if (sheet.getLastRow() >= 2) {
    const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, TAG_MASTER_COL_COUNT).getValues();
    vals.forEach(r => {
      const name = sanitizeTagName_(r[0]);
      if (name && !existingSet.has(name)) {
        existingSet.add(name);
        rows.push([name, String(r[1] || 'サブ').trim() || 'サブ', String(r[2] || '').trim()]);
      }
    });
  }

  let added = false;
  tagsArray.forEach(t => {
    const clean = sanitizeTagName_(t);
    if (clean && !existingSet.has(clean)) {
      existingSet.add(clean);
      rows.push([clean, 'サブ', '']);
      added = true;
    }
  });

  if (added) {
    writeRowsSafely_(sheet, TAG_MASTER_HEADERS, rows, TAG_MASTER_TEXT_COLS);
  }
}

/**
 * 「チャンネルディレクトリ」シートからチャンネル一覧配列を構築する
 */
function loadDirectoryChannels_(ss) {
  const dirSheet = ss.getSheetByName(CONFIG.DIRECTORY_SHEET_NAME);
  const channels = [];
  if (!dirSheet || dirSheet.getLastRow() < 2) {
    return channels;
  }

  const lastCol = Math.max(dirSheet.getLastColumn(), DIRECTORY_COL_COUNT);
  const data = dirSheet.getRange(2, 1, dirSheet.getLastRow() - 1, lastCol).getValues();
  data.forEach((row, idx) => {
    const channelId = String(row[0] || '').trim();
    if (!channelId) return;

    const rawSubs = row[3];
    const subscriberCount = (rawSubs !== '' && rawSubs !== null && rawSubs !== undefined && !isNaN(Number(rawSubs)))
      ? Number(rawSubs)
      : null;

    const latestVideoMs = Number(row[7]) || 0;
    const latestVideoDate = (row[8] instanceof Date)
      ? Utilities.formatDate(row[8], CONFIG.TIMEZONE, 'yyyy/M/d')
      : String(row[8] || '').trim();

    channels.push({
      channelId: channelId,
      channelTitle: String(row[1] || ''),
      iconUrl: String(row[2] || ''),
      subscriberCount: subscriberCount,
      tags: String(row[4] || ''),
      channelUrl: String(row[5] || `https://www.youtube.com/channel/${channelId}`),
      updatedAt: String(row[6] || ''),
      latestVideoMs: latestVideoMs,
      latestVideoDate: latestVideoDate,
      sortOrder: idx + 1
    });
  });

  return channels;
}

/**
 * 指定チャンネルの最新動画投稿日時（タイムスタンプ＆yyyy/M/d文字列）を1件取得する
 */
function fetchLatestVideoInfo_(channelId) {
  if (!/^UC[a-zA-Z0-9_-]{22}$/.test(channelId)) return null;
  const uploadsPlaylistId = channelId.replace(/^UC/, 'UU');
  try {
    const res = YouTube.PlaylistItems.list('snippet', {
      playlistId: uploadsPlaylistId,
      maxResults: 1
    });
    if (res && res.items && res.items.length > 0) {
      const pubStr = res.items[0].snippet && res.items[0].snippet.publishedAt;
      if (pubStr) {
        const ms = new Date(pubStr).getTime();
        if (Number.isFinite(ms) && ms > 0) {
          return {
            ms: ms,
            dateStr: Utilities.formatDate(new Date(ms), CONFIG.TIMEZONE, 'yyyy/M/d')
          };
        }
      }
    }
  } catch (e) {
    // 動画0件のチャンネル等はスキップ
  }
  return null;
}

/**
 * スプレッドシートからペイロードを構築（canPut=true のときのみメモリキャッシュへ格納）
 */
function buildPayloadFromSheet_(canPut) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cacheSheet = ss.getSheetByName(CONFIG.CACHE_SHEET_NAME);
  const lives = [];

  if (cacheSheet && cacheSheet.getLastRow() > 1) {
    const lastCol = Math.max(cacheSheet.getLastColumn(), CACHE_COL_COUNT);
    const data = cacheSheet.getRange(2, 1, cacheSheet.getLastRow() - 1, lastCol).getValues();
    data.forEach(row => {
      if (row[0]) {
        const displayTimeStr = (row[2] instanceof Date)
          ? formatJapaneseDateTime_(row[2])
          : String(row[2] || '');

        const channelTitle = String(row[4] || '');
        const filterName = String(row[8] || channelTitle);
        const sortOrder = (row[9] !== '' && row[9] !== null && row[9] !== undefined)
          ? Number(row[9])
          : 9999;

        lives.push({
          status: String(row[0]),
          startTimeMs: Number(row[1]) || 0,
          displayTime: displayTimeStr,
          title: String(row[3] || ''),
          channelTitle: channelTitle,
          thumbnail: String(row[5] || ''),
          videoId: String(row[6] || ''),
          tags: String(row[7] || ''),
          filterName: filterName,
          sortOrder: sortOrder,
          isMember: row[10] === true || String(row[10]).toUpperCase() === 'TRUE',
          channelId: String(row[11] || ''),
          missCount: Number(row[12]) || 0,
          seenCount: (row[13] !== '' && row[13] !== null && row[13] !== undefined)
            ? (Number(row[13]) || 1)
            : (CONFIG.NEW_BADGE_MAX_SEEN + 1)
        });
      }
    });
  }

  const channels = loadDirectoryChannels_(ss);
  const tagMeta = buildTagMeta_(ss);
  const tagOrder = tagMeta.map(t => t.name);

  const props = PropertiesService.getScriptProperties();
  const lastUpdated = props.getProperty('LAST_UPDATED') || '未更新';
  const lastUpdatedMs = Number(props.getProperty('LAST_UPDATED_MS')) || 0;
  const lastAttemptedMs = Number(props.getProperty('LAST_ATTEMPTED_MS')) || 0;
  const updateStatus = props.getProperty('UPDATE_STATUS') || 'success';
  const errorSummary = props.getProperty('ERROR_SUMMARY') || '';

  const payload = {
    lives: lives,
    channels: channels,
    lastUpdated: lastUpdated,
    lastUpdatedMs: lastUpdatedMs,
    lastAttemptedMs: lastAttemptedMs,
    updateStatus: updateStatus,
    errorSummary: errorSummary,
    tagOrder: tagOrder,
    tagMeta: tagMeta
  };

  let cacheStats = null;
  if (canPut) {
    cacheStats = putMemoryCache_(payload);
  }
  payload._cacheStats = cacheStats;

  return payload;
}

/**
 * 読み取り用エントリポイント（ロック未保持の呼び出し元用：キャッシュミス時はロック下で再構築）
 */
function getCachedLivesData(opts) {
  const hit = readMemoryCache_(opts);
  if (hit && Array.isArray(hit.channels) && Array.isArray(hit.tagMeta)) return hit;

  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(3000);
  try {
    if (acquired) {
      const secondHit = readMemoryCache_(opts);
      if (secondHit && Array.isArray(secondHit.channels) && Array.isArray(secondHit.tagMeta)) return secondHit;
    }
    return buildPayloadFromSheet_(acquired);
  } finally {
    if (acquired) lock.releaseLock();
  }
}

/**
 * ロック保持中の内部処理用（ScriptLockの再入タイムアウト回避）
 */
function getCachedLivesDataLocked_() {
  return readMemoryCache_() || buildPayloadFromSheet_(true);
}

/**
 * JSONレスポンス生成ヘルパー
 */
function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * チャンネル総数を軽量取得（CacheServiceのメタ情報優先、未存在時はシート行数から算出）
 */
function getDirectoryChannelCount_() {
  try {
    const cache = CacheService.getScriptCache();
    const mainRaw = cache.get(CONFIG.MEMORY_CACHE_KEY);
    if (mainRaw) {
      const mainObj = JSON.parse(mainRaw);
      if (mainObj && typeof mainObj._channelCount === 'number') {
        return mainObj._channelCount;
      }
    }
  } catch (e) {}

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dirSheet = ss.getSheetByName(CONFIG.DIRECTORY_SHEET_NAME);
  if (!dirSheet || dirSheet.getLastRow() < 2) return 0;
  return Math.max(0, dirSheet.getLastRow() - 1);
}

/**
 * Webアプリ＆読み取りAPI エントリポイント（GET）
 */
function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};

  if (params.action === 'addMember' || params.action === 'addChannel') {
    return jsonResponse_({
      ok: false,
      message: 'セキュリティ仕様変更により、登録リクエストは POST (text/plain JSON) のみ受け付けます。ブックマークレットを最新版へ更新してください。'
    });
  }

  if (params.mode === 'summary') {
    const data = getCachedLivesData({ skipChannels: true });
    const lives = Array.isArray(data.lives) ? data.lives : [];
    let liveCount = 0;
    let upcomingCount = 0;
    for (let i = 0; i < lives.length; i++) {
      if (lives[i].status === 'live') liveCount++;
      else upcomingCount++;
    }
    return jsonResponse_({
      liveCount: liveCount,
      upcomingCount: upcomingCount,
      channelCount: getDirectoryChannelCount_(),
      lastUpdated: data.lastUpdated || '未更新',
      lastUpdatedMs: data.lastUpdatedMs || 0,
      lastAttemptedMs: data.lastAttemptedMs || 0,
      updateStatus: data.updateStatus || 'success',
      errorSummary: data.errorSummary || ''
    });
  }

  if (params.mode === 'lives' || params.mode === 'schedule') {
    const data = getCachedLivesData({ skipChannels: true });
    const livesPayload = {
      lives: data.lives || [],
      lastUpdated: data.lastUpdated || '未更新',
      lastUpdatedMs: data.lastUpdatedMs || 0,
      lastAttemptedMs: data.lastAttemptedMs || 0,
      updateStatus: data.updateStatus || 'success',
      errorSummary: data.errorSummary || '',
      tagOrder: data.tagOrder || [],
      tagMeta: data.tagMeta || []
    };
    if (params.mode === 'schedule') {
      livesPayload.channelCount = getDirectoryChannelCount_();
    }
    return jsonResponse_(livesPayload);
  }

  if (params.mode === 'tags') {
    const full = getCachedLivesData();
    const lightChannels = (Array.isArray(full.channels) ? full.channels : []).map(c => ({
      channelId: c.channelId,
      channelUrl: c.channelUrl,
      tags: c.tags
    }));
    const litePayload = {
      tagOrder: full.tagOrder || [],
      tagMeta: full.tagMeta || [],
      channels: lightChannels
    };
    return jsonResponse_(litePayload);
  }

  return jsonResponse_(getCachedLivesData());
}

/**
 * 手動登録API エントリポイント（POST text/plain JSON）
 */
function doPost(e) {
  let body = {};
  try {
    const raw = (e && e.postData && e.postData.contents) ? String(e.postData.contents) : '';
    if (!raw) {
      return jsonResponse_({ ok: false, message: 'リクエストボディが空です。' });
    }
    body = JSON.parse(raw);
  } catch (err) {
    return jsonResponse_({ ok: false, message: 'JSONの解析に失敗しました: ' + err.message });
  }

  if (!body || typeof body !== 'object') {
    return jsonResponse_({ ok: false, message: '不正なリクエスト形式です。' });
  }

  if (body.action === 'addMember') {
    return jsonResponse_(registerManualMemberLive_(body));
  }

  if (body.action === 'addChannel') {
    return jsonResponse_(registerDirectoryChannel_(body));
  }

  return jsonResponse_({ ok: false, message: '未対応のアクションです。' });
}

/**
 * サムネイル・アイコンURLのホスト・スキーム検証
 */
function sanitizeThumbnailUrl_(rawUrl, videoId) {
  const fallback = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return fallback;

  const match = trimmed.match(/^https:\/\/([a-zA-Z0-9.-]+)\//);
  if (!match) return fallback;

  const host = match[1].toLowerCase();
  if (!ALLOWED_THUMB_HOSTS.has(host)) return fallback;

  return trimmed.slice(0, 300);
}

/**
 * チャンネルIDが「配信監視一覧」シート（配信監視マスター）に登録済みか確認する
 */
function isRegisteredChannel_(ss, channelId) {
  if (!channelId) return false;
  const masterSheet = ss.getSheetByName(CONFIG.MASTER_SHEET_NAME);
  if (!masterSheet || masterSheet.getLastRow() < 2) return false;
  const ids = masterSheet.getRange(2, 1, masterSheet.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === channelId) return true;
  }
  return false;
}

/**
 * 「チャンネルディレクトリ」シートを取得（なければ自動作成）
 */
function getOrCreateDirectorySheet_(ss) {
  let sheet = ss.getSheetByName(CONFIG.DIRECTORY_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.DIRECTORY_SHEET_NAME);
    writeRowsSafely_(sheet, DIRECTORY_HEADERS, [], DIRECTORY_TEXT_COLS);
  }
  return sheet;
}

/**
 * ブックマークレットから送られたチャンネルを「チャンネルディレクトリ」へ登録・更新する
 */
function registerDirectoryChannel_(params) {
  const expectedToken = PropertiesService.getScriptProperties().getProperty(CONFIG.ADMIN_TOKEN_PROP_KEY);
  const providedToken = String(params.token || '').trim();
  if (!expectedToken || providedToken !== expectedToken) {
    return {
      ok: false,
      message: '認証エラー：トークンが一致しません。'
    };
  }

  const rawChannelId = String(params.channelId || '').trim();
  let rawHandle = String(params.handle || '').trim();
  try {
    rawHandle = decodeURIComponent(rawHandle);
  } catch (e) {}
  rawHandle = rawHandle.replace(/^@/, '');

  const isValidId = /^UC[a-zA-Z0-9_-]{22}$/.test(rawChannelId);
  const isValidHandle = /^[^\s/?#&=%\\]{2,30}$/u.test(rawHandle);

  if (!isValidId && !isValidHandle) {
    return {
      ok: false,
      message: 'チャンネルIDまたはハンドル名の形式が不正です。'
    };
  }

  const tagList = Array.from(new Set(
    String(params.tags || '')
      .split(/[,、]/)
      .map(sanitizeTagName_)
      .filter(Boolean)
  )).slice(0, 8);
  const normalizedTags = tagList.join(',');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return {
      ok: false,
      message: '裏側で更新処理が実行中です。15秒ほど待ってから再実行してください。'
    };
  }

  try {
    const queryOpts = isValidId
      ? { id: rawChannelId }
      : { forHandle: `@${rawHandle}` };

    const chRes = YouTube.Channels.list('snippet,statistics', queryOpts);
    if (!chRes || !chRes.items || chRes.items.length === 0) {
      return {
        ok: false,
        message: 'YouTubeからチャンネル情報を取得できませんでした。URLを確認してください。'
      };
    }

    const chItem = chRes.items[0];
    const finalChannelId = String(chItem.id || '').trim();
    if (!/^UC[a-zA-Z0-9_-]{22}$/.test(finalChannelId)) {
      return {
        ok: false,
        message: '有効なチャンネルIDを特定できませんでした。'
      };
    }

    const snippet = chItem.snippet || {};
    const stats = chItem.statistics || {};

    const finalTitle = String(snippet.title || '(チャンネル名不明)').slice(0, 100);
    const thumbs = snippet.thumbnails || {};
    const rawIconUrl = (thumbs.medium && thumbs.medium.url) ||
                       (thumbs.high && thumbs.high.url) ||
                       (thumbs.default && thumbs.default.url) || '';
    const finalIconUrl = sanitizeThumbnailUrl_(rawIconUrl, '');

    const isHiddenSub = Boolean(stats.hiddenSubscriberCount);
    const finalSubCount = (!isHiddenSub && stats.subscriberCount !== undefined && stats.subscriberCount !== '')
      ? Number(stats.subscriberCount)
      : '';

    const customUrl = String(snippet.customUrl || '').trim();
    const finalChannelUrl = customUrl
      ? `https://www.youtube.com/${customUrl.startsWith('@') ? customUrl : '@' + customUrl}`
      : `https://www.youtube.com/channel/${finalChannelId}`;

    const latestVideo = fetchLatestVideoInfo_(finalChannelId);
    const nowStr = formatJapaneseDateTime_(new Date());

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const dirSheet = getOrCreateDirectorySheet_(ss);
    const lastRow = dirSheet.getLastRow();
    const currentDataCount = Math.max(0, lastRow - 1);
    const readCols = Math.max(dirSheet.getLastColumn(), DIRECTORY_COL_COUNT);
    let targetRow = Math.max(2, lastRow + 1);
    let isUpdate = false;
    let existingTags = '';
    let prevLatestMs = '';
    let prevLatestDate = '';

    if (lastRow >= 2) {
      const existingRows = dirSheet.getRange(2, 1, lastRow - 1, readCols).getValues();
      for (let i = 0; i < existingRows.length; i++) {
        if (String(existingRows[i][0]).trim() === finalChannelId) {
          targetRow = i + 2;
          isUpdate = true;
          existingTags = String(existingRows[i][4] || '').trim();
          prevLatestMs = existingRows[i][7] || '';
          prevLatestDate = existingRows[i][8] || '';
          break;
        }
      }
    }

    if (!isUpdate && currentDataCount >= CONFIG.MAX_DIRECTORY_ROWS) {
      return {
        ok: false,
        message: `チャンネルディレクトリの上限（${CONFIG.MAX_DIRECTORY_ROWS}件）に達しています。`
      };
    }

    dirSheet.getRange(1, 1, 1, DIRECTORY_COL_COUNT).setValues(DIRECTORY_HEADERS);

    const finalTags = normalizedTags || existingTags;
    const finalLatestMs = latestVideo ? latestVideo.ms : prevLatestMs;
    const finalLatestDate = latestVideo ? latestVideo.dateStr : prevLatestDate;

    if (DIRECTORY_TEXT_COLS.length > 0) {
      dirSheet.getRangeList(
        DIRECTORY_TEXT_COLS.map(c => `${String.fromCharCode(64 + c)}${targetRow}`)
      ).setNumberFormat('@');
    }

    dirSheet.getRange(targetRow, 1, 1, DIRECTORY_COL_COUNT).setValues([[
      finalChannelId,
      finalTitle,
      finalIconUrl,
      finalSubCount,
      finalTags,
      finalChannelUrl,
      nowStr,
      finalLatestMs,
      finalLatestDate
    ]]);

    ensureTagsInMaster_(ss, tagList);

    SpreadsheetApp.flush();
    buildPayloadFromSheet_(true);

    const subLabel = (finalSubCount !== '' && !isNaN(finalSubCount))
      ? `${Number(finalSubCount).toLocaleString('ja-JP')}人`
      : '非公開';

    return {
      ok: true,
      message: [
        isUpdate ? 'チャンネル一覧の情報を更新しました！' : 'チャンネル一覧に登録しました！',
        '',
        `【チャンネル】：${finalTitle}`,
        `【登録者数】：${subLabel}`,
        `【最新投稿】：${finalLatestDate || '未取得'}`,
        `【タグ】：${finalTags || '（なし）'}`
      ].join('\n')
    };
  } catch (err) {
    return {
      ok: false,
      message: 'チャンネル登録エラー: ' + err.message
    };
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

/**
 * 【1日1回バッチ用】「チャンネルディレクトリ」のチャンネル名・アイコン・登録者数・最新動画投稿日を一括更新する
 */
function updateChannelDirectory() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    console.warn('他の更新処理が実行中のためチャンネルディレクトリ更新をスキップしました');
    return { ok: false, reason: 'LOCK_BUSY' };
  }

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const dirSheet = ss.getSheetByName(CONFIG.DIRECTORY_SHEET_NAME);
    if (!dirSheet || dirSheet.getLastRow() < 2) {
      return { ok: true, count: 0 };
    }

    const lastRow = dirSheet.getLastRow();
    const readCols = Math.max(dirSheet.getLastColumn(), DIRECTORY_COL_COUNT);
    const rows = dirSheet.getRange(2, 1, lastRow - 1, readCols).getValues();
    const validIds = [];
    rows.forEach(r => {
      const id = String(r[0] || '').trim();
      if (/^UC[a-zA-Z0-9_-]{22}$/.test(id)) validIds.push(id);
    });

    if (validIds.length === 0) {
      return { ok: true, count: 0 };
    }

    const apiMap = new Map();
    for (let i = 0; i < validIds.length; i += 50) {
      const chunk = validIds.slice(i, i + 50);
      try {
        const res = YouTube.Channels.list('snippet,statistics', {
          id: chunk.join(','),
          maxResults: 50
        });
        if (res && res.items) {
          res.items.forEach(item => {
            apiMap.set(String(item.id).trim(), item);
          });
        }
      } catch (e) {
        console.error(`チャンネルディレクトリ一括取得エラー: ${e.message}`);
      }
    }

    const nowStr = formatJapaneseDateTime_(new Date());
    let updatedCount = 0;

    const nextRows = rows.map(row => {
      const id = String(row[0] || '').trim();
      const apiItem = apiMap.get(id);
      const latestVideo = fetchLatestVideoInfo_(id);

      const finalLatestMs = latestVideo ? latestVideo.ms : (Number(row[7]) || '');
      const finalLatestDate = latestVideo
        ? latestVideo.dateStr
        : ((row[8] instanceof Date) ? Utilities.formatDate(row[8], CONFIG.TIMEZONE, 'yyyy/M/d') : String(row[8] || ''));

      if (!apiItem) {
        return [
          id,
          String(row[1] || ''),
          String(row[2] || ''),
          row[3] !== undefined ? row[3] : '',
          String(row[4] || ''),
          String(row[5] || ''),
          String(row[6] || ''),
          finalLatestMs,
          finalLatestDate
        ];
      }

      const snippet = apiItem.snippet || {};
      const stats = apiItem.statistics || {};

      const title = String(snippet.title || row[1] || '').slice(0, 100);
      const thumbs = snippet.thumbnails || {};
      const rawIcon = (thumbs.medium && thumbs.medium.url) ||
                      (thumbs.high && thumbs.high.url) ||
                      (thumbs.default && thumbs.default.url) || row[2] || '';
      const iconUrl = sanitizeThumbnailUrl_(rawIcon, '');

      const isHiddenSub = Boolean(stats.hiddenSubscriberCount);
      const subCount = (!isHiddenSub && stats.subscriberCount !== undefined && stats.subscriberCount !== '')
        ? Number(stats.subscriberCount)
        : '';

      const customUrl = String(snippet.customUrl || '').trim();
      const channelUrl = customUrl
        ? `https://www.youtube.com/${customUrl.startsWith('@') ? customUrl : '@' + customUrl}`
        : (String(row[5] || '').trim() || `https://www.youtube.com/channel/${id}`);

      updatedCount++;
      return [
        id,
        title,
        iconUrl,
        subCount,
        String(row[4] || ''),
        channelUrl,
        nowStr,
        finalLatestMs,
        finalLatestDate
      ];
    });

    writeRowsSafely_(dirSheet, DIRECTORY_HEADERS, nextRows, DIRECTORY_TEXT_COLS);
    SpreadsheetApp.flush();
    const payload = buildPayloadFromSheet_(true);
    const stats = payload._cacheStats;

    console.log(
      `チャンネルディレクトリ更新完了: ${updatedCount}/${validIds.length}件 (${nowStr}) / ` +
      `(${(stats && stats.chunkCount) || 0}分割) / ${formatCacheStatsLog_(stats)}`
    );
    return { ok: true, count: updatedCount, cacheStats: stats };
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

/**
 * ブックマークレットから送られた枠を登録（メン限枠と外部ゲスト枠を区別して即時反映）
 */
function registerManualMemberLive_(params) {
  const expectedToken = PropertiesService.getScriptProperties().getProperty(CONFIG.ADMIN_TOKEN_PROP_KEY);
  const providedToken = String(params.token || '').trim();
  if (!expectedToken || providedToken !== expectedToken) {
    return {
      ok: false,
      message: '認証エラー：トークンが一致しません。'
    };
  }

  const videoId = String(params.videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return {
      ok: false,
      message: '動画IDが不正です。'
    };
  }

  const channelId = String(params.channelId || '').trim();
  if (channelId && !/^UC[a-zA-Z0-9_-]{22}$/.test(channelId)) {
    return {
      ok: false,
      message: 'チャンネルIDの形式が不正です。'
    };
  }

  const rawStatus = String(params.status || '').trim();
  if (rawStatus !== 'live' && rawStatus !== 'upcoming') {
    return {
      ok: false,
      message: '配信ステータスが不正です。'
    };
  }

  const memberHint = String(params.isMember || '').trim();
  if (memberHint !== '' && memberHint !== '0' && memberHint !== '1') {
    return {
      ok: false,
      message: '枠種パラメータが不正です。'
    };
  }

  const startTimeMs = Number(params.startTimeMs);
  const nowCheckMs = Date.now();
  const minValidMs = nowCheckMs - 24 * 60 * 60 * 1000;
  const maxValidMs = nowCheckMs + (CONFIG.MAX_FUTURE_DAYS + 1) * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(startTimeMs) || startTimeMs < minValidMs || startTimeMs > maxValidMs) {
    return {
      ok: false,
      message: '開始日時の範囲が不正です（過去24時間〜14日以内の枠のみ登録できます）。'
    };
  }

  const title = (String(params.title || '').trim() || '(タイトル不明)').slice(0, 200);
  const channelTitle = (String(params.channelTitle || '').trim() || '不明なチャンネル').slice(0, 100);
  const thumbnail = sanitizeThumbnailUrl_(params.thumbnail, videoId);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return {
      ok: false,
      message: '裏側で定期更新が実行中です。15秒ほど待ってから再実行してください。'
    };
  }

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    let apiVideo = null;
    try {
      const videoRes = YouTube.Videos.list('snippet,liveStreamingDetails', { id: videoId });
      if (videoRes && videoRes.items && videoRes.items.length > 0) {
        apiVideo = videoRes.items[0];
      }
    } catch (apiErr) {
      console.warn(`手動登録時の単体API照会スキップ (${videoId}): ${apiErr.message}`);
    }

    let finalStatus = (rawStatus === 'live' && startTimeMs > Date.now() + 5 * 60 * 1000) ? 'upcoming' : rawStatus;
    let finalStartTimeMs = startTimeMs;
    let finalTitle = title;
    let finalChannelTitle = channelTitle;
    let finalThumbnail = thumbnail;
    let finalChannelId = channelId;

    if (apiVideo) {
      const snippet = apiVideo.snippet || {};
      const liveDetails = apiVideo.liveStreamingDetails;
      const apiStatus = snippet.liveBroadcastContent;

      if (apiStatus !== 'live' && apiStatus !== 'upcoming') {
        removeManualLivesByIds_(ss, new Set([videoId]));
        removeLiveFromCache_(ss, videoId);
        return {
          ok: false,
          message: 'この配信はすでに終了しています。'
        };
      }

      let targetTimeStr = null;
      if (apiStatus === 'live') {
        targetTimeStr = (liveDetails && (liveDetails.actualStartTime || liveDetails.scheduledStartTime)) || snippet.publishedAt;
      } else {
        targetTimeStr = (liveDetails && liveDetails.scheduledStartTime) || snippet.publishedAt;
      }

      const parsedMs = new Date(targetTimeStr).getTime();
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        finalStartTimeMs = parsedMs;
      }
      finalStatus = apiStatus;
      finalTitle = String(snippet.title || title).slice(0, 200);
      finalChannelTitle = String(snippet.channelTitle || channelTitle).slice(0, 100);
      const apiChId = String(snippet.channelId || '').trim();
      if (/^UC[a-zA-Z0-9_-]{22}$/.test(apiChId)) {
        finalChannelId = apiChId;
      }

      const thumbs = snippet.thumbnails || {};
      const rawApiThumb = (thumbs.maxres && thumbs.maxres.url) ||
                          (thumbs.high && thumbs.high.url) ||
                          (thumbs.medium && thumbs.medium.url) ||
                          (thumbs.default && thumbs.default.url) || thumbnail;
      finalThumbnail = sanitizeThumbnailUrl_(rawApiThumb, videoId);
    }

    const prevPayloadForJudge = getCachedLivesDataLocked_();
    const existingLive = (Array.isArray(prevPayloadForJudge.lives) ? prevPayloadForJudge.lives : [])
      .find(l => String(l.videoId).trim() === videoId);
    const alreadyGeneral = !!(existingLive && !existingLive.isMember);
    const isMemberLive = (memberHint === '1') ||
      (memberHint !== '0' && !alreadyGeneral && isRegisteredChannel_(ss, finalChannelId));
    const displayTime = formatJapaneseDateTime_(new Date(finalStartTimeMs));
    const statusLabel = finalStatus === 'live' ? '配信中 (LIVE)' : '配信予定';

    if (!isMemberLive) {
      removeManualLivesByIds_(ss, new Set([videoId]));

      const mergedOk = mergeSingleLiveToCache_(ss, {
        status: finalStatus,
        startTimeMs: finalStartTimeMs,
        displayTime: displayTime,
        title: finalTitle,
        channelTitle: finalChannelTitle,
        thumbnail: finalThumbnail,
        videoId: videoId,
        isMember: false,
        channelId: finalChannelId,
        missCount: 0
      });

      if (!mergedOk) {
        return { ok: false, message: 'キャッシュシートが見つからないため反映できませんでした。' };
      }

      return {
        ok: true,
        message: [
          '推しスケ！に登録しました！',
          '',
          '【枠種】：一般枠',
          `【タイトル】：${finalTitle}`,
          `【チャンネル】：${finalChannelTitle}`,
          `【状態】：${statusLabel}`,
          `【開始日時】：${displayTime}`
        ].join('\n')
      };
    }

    const manualSheet = getOrCreateManualSheet_(ss);
    const lastRow = manualSheet.getLastRow();
    const currentDataCount = Math.max(0, lastRow - 1);
    let targetRow = Math.max(2, lastRow + 1);
    let isUpdate = false;

    if (lastRow >= 2) {
      const existingIds = manualSheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < existingIds.length; i++) {
        if (String(existingIds[i][0]).trim() === videoId) {
          targetRow = i + 2;
          isUpdate = true;
          break;
        }
      }
    }

    if (!isUpdate && currentDataCount >= CONFIG.MAX_MANUAL_ROWS) {
      return {
        ok: false,
        message: `メン限手動枠の上限（${CONFIG.MAX_MANUAL_ROWS}件）に達しています。`
      };
    }

    if (MANUAL_TEXT_COLS.length > 0) {
      manualSheet.getRangeList(
        MANUAL_TEXT_COLS.map(c => `${String.fromCharCode(64 + c)}${targetRow}`)
      ).setNumberFormat('@');
    }
    manualSheet.getRange(targetRow, 1, 1, MANUAL_COL_COUNT).setValues([[
      videoId,
      finalStatus,
      finalStartTimeMs,
      displayTime,
      finalTitle,
      finalChannelId,
      finalChannelTitle,
      finalThumbnail
    ]]);

    const mergedOk = mergeSingleLiveToCache_(ss, {
      status: finalStatus,
      startTimeMs: finalStartTimeMs,
      displayTime: displayTime,
      title: finalTitle,
      channelTitle: finalChannelTitle,
      thumbnail: finalThumbnail,
      videoId: videoId,
      isMember: true,
      channelId: finalChannelId,
      missCount: 0
    });

    if (!mergedOk) {
      return { ok: false, message: 'キャッシュシートが見つからないため反映できませんでした。' };
    }

    return {
      ok: true,
      message: [
        isUpdate ? '推しスケ！の登録内容を更新しました！' : '推しスケ！に登録しました！',
        '',
        '【枠種】：メン限枠',
        `【タイトル】：${finalTitle}`,
        `【チャンネル】：${finalChannelTitle}`,
        `【状態】：${statusLabel}`,
        `【開始日時】：${displayTime}`
      ].join('\n')
    };
  } catch (err) {
    return {
      ok: false,
      message: '登録エラー: ' + err.message
    };
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

/**
 * 既存のキャッシュデータに1件だけを重複なく統合して保存する（定期更新時刻は維持）
 */
function mergeSingleLiveToCache_(ss, newItem) {
  const cacheSheet = ss.getSheetByName(CONFIG.CACHE_SHEET_NAME);
  const masterSheet = ss.getSheetByName(CONFIG.MASTER_SHEET_NAME);
  if (!cacheSheet) return false;

  let tags = '';
  let filterName = newItem.channelTitle;
  let sortOrder = 9999;

  if (masterSheet && newItem.channelId && masterSheet.getLastRow() >= 2) {
    const masterRows = masterSheet.getRange(2, 1, masterSheet.getLastRow() - 1, 3).getValues();
    for (let i = 0; i < masterRows.length; i++) {
      if (String(masterRows[i][0]).trim() === newItem.channelId) {
        tags = String(masterRows[i][1] || '').split(/[,、]/).map(sanitizeTagName_).filter(Boolean).join(',');
        const customName = String(masterRows[i][2] || '').trim();
        if (customName) filterName = customName;
        sortOrder = i + 1;
        break;
      }
    }
  }

  const mergedItem = Object.assign({}, newItem, {
    tags: tags,
    filterName: filterName,
    sortOrder: sortOrder
  });

  const prevPayload = getCachedLivesDataLocked_();
  const baseLives = Array.isArray(prevPayload.lives) ? prevPayload.lives : [];
  const existingItem = baseLives.find(item => String(item.videoId).trim() === mergedItem.videoId);
  mergedItem.seenCount = existingItem ? (Number(existingItem.seenCount) || 1) : 1;
  const nextLives = baseLives.filter(item => String(item.videoId).trim() !== mergedItem.videoId);
  nextLives.push(mergedItem);

  nextLives.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === 'live' ? -1 : 1;
    }
    return a.startTimeMs - b.startTimeMs;
  });

  saveAllCaches_(
    cacheSheet,
    nextLives,
    prevPayload.updateStatus || 'success',
    prevPayload.errorSummary || '',
    Date.now(),
    { keepLastUpdated: true }
  );
  return true;
}

/**
 * キャッシュから指定の動画IDを即時除去する（ロック保持中に呼ぶこと）
 */
function removeLiveFromCache_(ss, videoId) {
  const cacheSheet = ss.getSheetByName(CONFIG.CACHE_SHEET_NAME);
  if (!cacheSheet) return false;
  const prev = getCachedLivesDataLocked_();
  const base = Array.isArray(prev.lives) ? prev.lives : [];
  const next = base.filter(l => String(l.videoId).trim() !== videoId);
  if (next.length === base.length) return false;
  saveAllCaches_(
    cacheSheet,
    next,
    prev.updateStatus || 'success',
    prev.errorSummary || '',
    Date.now(),
    { keepLastUpdated: true }
  );
  return true;
}

/**
 * 「メン限手動枠」シートを取得（なければ自動作成）
 */
function getOrCreateManualSheet_(ss) {
  let sheet = ss.getSheetByName(CONFIG.MANUAL_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.MANUAL_SHEET_NAME);
    writeRowsSafely_(sheet, MANUAL_HEADERS, [], MANUAL_TEXT_COLS);
  }
  return sheet;
}

/**
 * 指定列の1〜rowCount行目を一括でプレーンテキスト書式（@）に設定する（列は26まで）
 */
function setTextFormat_(sheet, textCols, rowCount) {
  if (!textCols || textCols.length === 0 || rowCount <= 0) return;
  const L = n => String.fromCharCode(64 + n);
  sheet.getRangeList(textCols.map(c => `${L(c)}1:${L(c)}${rowCount}`)).setNumberFormat('@');
}

/**
 * シートへ安全にデータを上書き保存（プレーンテキスト書式設定＋全消去先行回避）
 */
function writeRowsSafely_(sheet, headers, rows, textCols) {
  const colCount = headers[0].length;
  const prevLastRow = sheet.getLastRow();
  const allValues = [headers[0]].concat(rows);
  const maxRow = Math.max(allValues.length, prevLastRow);

  if (maxRow > 0 && Array.isArray(textCols) && textCols.length > 0) {
    setTextFormat_(sheet, textCols, maxRow);
  }

  sheet.getRange(1, 1, allValues.length, colCount).setValues(allValues);

  if (prevLastRow > allValues.length) {
    sheet.getRange(allValues.length + 1, 1, prevLastRow - allValues.length, colCount).clearContent();
  }
}

/**
 * 「メン限手動枠」シートから有効な枠を読み込み、期限切れ枠を自動削除する
 */
function loadValidManualMemberLives_(ss, nowMs, expireLimitMs, channelTagMap, channelFilterNameMap, channelOrderMap) {
  const manualSheet = ss.getSheetByName(CONFIG.MANUAL_SHEET_NAME);
  if (!manualSheet || manualSheet.getLastRow() < 2) {
    return [];
  }

  const lastRow = manualSheet.getLastRow();
  const rows = manualSheet.getRange(2, 1, lastRow - 1, MANUAL_COL_COUNT).getValues();
  const validRowsForSheet = [];
  const validLives = [];
  const liveExpireMs = CONFIG.MAX_LIVE_HOLD_HOURS * 60 * 60 * 1000;

  rows.forEach(row => {
    const videoId = String(row[0] || '').trim();
    if (!videoId) return;

    const status = (String(row[1]) === 'live') ? 'live' : 'upcoming';
    const startTimeMs = Number(row[2]) || 0;
    const title = String(row[4] || '');
    const channelId = String(row[5] || '').trim();
    const channelTitle = String(row[6] || '');
    const thumbnail = sanitizeThumbnailUrl_(row[7], videoId);

    const limitMs = (status === 'live') ? liveExpireMs : expireLimitMs;
    if (startTimeMs > 0 && (nowMs - startTimeMs > limitMs)) {
      return;
    }

    const displayTime = startTimeMs > 0
      ? formatJapaneseDateTime_(new Date(startTimeMs))
      : String(row[3] || '');

    validRowsForSheet.push([
      videoId,
      status,
      startTimeMs,
      displayTime,
      title,
      channelId,
      channelTitle,
      thumbnail
    ]);

    const tags = channelTagMap[channelId] || '';
    const filterName = channelFilterNameMap[channelId] || channelTitle;
    const sortOrder = channelOrderMap[channelId] || 9999;

    validLives.push({
      status: status,
      startTimeMs: startTimeMs,
      displayTime: displayTime,
      title: title,
      channelTitle: channelTitle,
      thumbnail: thumbnail,
      videoId: videoId,
      tags: tags,
      filterName: filterName,
      sortOrder: sortOrder,
      isMember: true,
      channelId: channelId,
      missCount: 0
    });
  });

  if (validRowsForSheet.length !== rows.length) {
    writeRowsSafely_(manualSheet, MANUAL_HEADERS, validRowsForSheet, MANUAL_TEXT_COLS);
  }

  return validLives;
}

/**
 * 配信終了・不要になった動画IDを「メン限手動枠」シートから除外する
 */
function removeManualLivesByIds_(ss, targetIdsSet) {
  if (!targetIdsSet || targetIdsSet.size === 0) return;
  const manualSheet = ss.getSheetByName(CONFIG.MANUAL_SHEET_NAME);
  if (!manualSheet || manualSheet.getLastRow() < 2) return;

  const lastRow = manualSheet.getLastRow();
  const rows = manualSheet.getRange(2, 1, lastRow - 1, MANUAL_COL_COUNT).getValues();
  const remainingRows = rows.filter(row => {
    const vid = String(row[0] || '').trim();
    return vid && !targetIdsSet.has(vid);
  });

  if (remainingRows.length !== rows.length) {
    writeRowsSafely_(manualSheet, MANUAL_HEADERS, remainingRows, MANUAL_TEXT_COLS);
  }
}

/**
 * メン限手動枠シートのステータス・日時・サムネを最新のAPI結果で同期する
 */
function syncManualSheetWithUpdates_(ss, updatedManualMap, endedIdsSet) {
  const manualSheet = ss.getSheetByName(CONFIG.MANUAL_SHEET_NAME);
  if (!manualSheet || manualSheet.getLastRow() < 2) return;

  const lastRow = manualSheet.getLastRow();
  const rows = manualSheet.getRange(2, 1, lastRow - 1, MANUAL_COL_COUNT).getValues();
  let changed = false;
  const nextRows = [];

  rows.forEach(row => {
    const vid = String(row[0] || '').trim();
    if (!vid) return;
    if (endedIdsSet && endedIdsSet.has(vid)) {
      changed = true;
      return;
    }
    const upd = updatedManualMap && updatedManualMap.get(vid);
    if (upd) {
      if (row[1] !== upd.status || Number(row[2]) !== upd.startTimeMs || row[4] !== upd.title) {
        changed = true;
      }
      nextRows.push([
        vid,
        upd.status,
        upd.startTimeMs,
        upd.displayTime,
        upd.title,
        upd.channelId || row[5],
        upd.channelTitle || row[6],
        upd.thumbnail || row[7]
      ]);
    } else {
      nextRows.push(row);
    }
  });

  if (changed) {
    writeRowsSafely_(manualSheet, MANUAL_HEADERS, nextRows, MANUAL_TEXT_COLS);
  }
}

/**
 * 定期トリガー実行用エントリポイント（排他制御付き）
 */
function updateLiveCache() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    console.warn('別の更新処理が実行中のため今回の定期更新をスキップしました');
    return { ok: false, reason: 'LOCK_BUSY' };
  }

  try {
    return updateLiveCacheCore_(SpreadsheetApp.getActiveSpreadsheet());
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

/**
 * 前回アイテムの安全なクローン生成
 */
function clonePreviousLive_(prevItem, nextMissCount) {
  return {
    status: prevItem.status,
    startTimeMs: prevItem.startTimeMs,
    displayTime: prevItem.displayTime || (prevItem.startTimeMs > 0 ? formatJapaneseDateTime_(new Date(prevItem.startTimeMs)) : ''),
    title: prevItem.title,
    channelTitle: prevItem.channelTitle,
    thumbnail: prevItem.thumbnail,
    videoId: prevItem.videoId,
    tags: prevItem.tags,
    filterName: prevItem.filterName,
    sortOrder: prevItem.sortOrder,
    isMember: false,
    channelId: prevItem.channelId || '',
    missCount: nextMissCount,
    seenCount: Number(prevItem.seenCount) || (CONFIG.NEW_BADGE_MAX_SEEN + 1)
  };
}

/**
 * キャッシュ更新の実処理本体（ロック取得済みの前提で実行）
 */
function updateLiveCacheCore_(ss) {
  const startExecMs = Date.now();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('LAST_ATTEMPTED_MS', String(startExecMs));

  const masterSheet = ss.getSheetByName(CONFIG.MASTER_SHEET_NAME);
  const cacheSheet = ss.getSheetByName(CONFIG.CACHE_SHEET_NAME);

  if (!masterSheet || !cacheSheet) {
    console.error('必要なシートが見つかりません。シート名を確認してください。');
    return { ok: false, reason: 'SHEET_NOT_FOUND' };
  }

  const lastRow = masterSheet.getLastRow();
  const channelIdSet = new Set();
  const channelTagMap = {};
  const channelFilterNameMap = {};
  const channelOrderMap = {};

  if (lastRow >= 2) {
    const masterRows = masterSheet.getRange(2, 1, lastRow - 1, 3).getValues();
    masterRows.forEach((row, index) => {
      const id = String(row[0] || '').trim();
      const rawTag = String(row[1] || '').trim();
      const customName = String(row[2] || '').trim();

      if (/^UC[a-zA-Z0-9_-]{22}$/.test(id)) {
        channelIdSet.add(id);
        const tagArray = rawTag
          .split(/[,、]/)
          .map(sanitizeTagName_)
          .filter(Boolean);

        channelTagMap[id] = tagArray.join(',');
        channelFilterNameMap[id] = customName;
        if (!channelOrderMap[id]) {
          channelOrderMap[id] = index + 1;
        }
      }
    });
  }

  const channelIds = Array.from(channelIdSet);
  const nowMs = Date.now();
  const expireLimitMs = CONFIG.EXPIRE_HOURS * 60 * 60 * 1000;
  const maxLiveHoldMs = CONFIG.MAX_LIVE_HOLD_HOURS * 60 * 60 * 1000;
  const maxFutureMs = CONFIG.MAX_FUTURE_DAYS * 24 * 60 * 60 * 1000;

  const extractedLives = [];
  const seenVideoIds = new Set();
  const returnedFromApiIds = new Set();
  const endedManualIds = new Set();
  const updatedManualMap = new Map();
  const failedChannelIds = new Set();
  const failedVideoIds = new Set();

  const manualLives = loadValidManualMemberLives_(
    ss, nowMs, expireLimitMs, channelTagMap, channelFilterNameMap, channelOrderMap
  );
  const manualVideoIdSet = new Set(manualLives.map(m => m.videoId));

  const previousGeneralMap = new Map();
  const previousSeenCountMap = new Map();
  try {
    const prevPayload = getCachedLivesDataLocked_();
    if (prevPayload && Array.isArray(prevPayload.lives)) {
      prevPayload.lives.forEach(item => {
        if (item.videoId) {
          previousSeenCountMap.set(item.videoId, Number(item.seenCount) || 1);
        }
        if (!item.isMember && item.videoId) {
          const isWithinExpire = item.startTimeMs <= 0 || (nowMs - item.startTimeMs <= expireLimitMs);
          const isWithinLiveHold = item.startTimeMs <= 0 || (nowMs - item.startTimeMs <= maxLiveHoldMs);
          if ((item.status === 'live' && isWithinLiveHold) || isWithinExpire) {
            previousGeneralMap.set(item.videoId, item);
          }
        }
      });
    }
  } catch (e) {
    console.warn('前回キャッシュの読み込みスキップ: ' + e.message);
  }

  if (channelIds.length > 0 || previousGeneralMap.size > 0 || manualLives.length > 0) {
    const videoIdSet = new Set();

    previousGeneralMap.forEach((_, vid) => videoIdSet.add(vid));
    manualLives.forEach(mItem => {
      if (mItem.videoId) videoIdSet.add(mItem.videoId);
    });

    channelIds.forEach(channelId => {
      const uploadsPlaylistId = channelId.replace(/^UC/, 'UU');
      try {
        const res = YouTube.PlaylistItems.list('contentDetails', {
          playlistId: uploadsPlaylistId,
          maxResults: CONFIG.FETCH_PER_CHANNEL
        });
        if (res.items && res.items.length > 0) {
          res.items.forEach(item => {
            if (item.contentDetails && item.contentDetails.videoId) {
              videoIdSet.add(item.contentDetails.videoId);
            }
          });
        }
      } catch (e) {
        failedChannelIds.add(channelId);
        console.error(`プレイリスト取得エラー (${channelId}): ${e.message}`);
      }
    });

    const allVideoIds = Array.from(videoIdSet);
    const totalBatches = Math.ceil(allVideoIds.length / 50);
    let failedBatchCount = 0;

    for (let i = 0; i < allVideoIds.length; i += 50) {
      const chunkIds = allVideoIds.slice(i, i + 50);
      try {
        const videoRes = YouTube.Videos.list('snippet,liveStreamingDetails', {
          id: chunkIds.join(',')
        });

        if (!videoRes.items) continue;

        videoRes.items.forEach(video => {
          try {
            const snippet = video.snippet || {};
            const liveDetails = video.liveStreamingDetails;
            const status = snippet.liveBroadcastContent;
            const isManualMember = manualVideoIdSet.has(video.id);

            if (status !== 'live' && status !== 'upcoming') {
              returnedFromApiIds.add(video.id);
              if (isManualMember) endedManualIds.add(video.id);
              return;
            }

            let targetTimeStr = null;
            if (status === 'live') {
              targetTimeStr = (liveDetails && (liveDetails.actualStartTime || liveDetails.scheduledStartTime)) || snippet.publishedAt;
            } else {
              targetTimeStr = (liveDetails && liveDetails.scheduledStartTime) || snippet.publishedAt;
            }

            const startDate = new Date(targetTimeStr);
            const startTimeMs = startDate.getTime();
            if (!Number.isFinite(startTimeMs)) {
              throw new Error('開始日時の解析に失敗しました');
            }

            if (status === 'upcoming') {
              // 開始時刻が未設定の枠は scheduledStartTime が無く、startTimeMs には publishedAt が代用される。
              // scheduledStartTime の有無で判定を分けず、startTimeMs 基準で期限切れ判定する
              // （startTimeMs<=0 の異常値も除外）
              if (startTimeMs <= 0 || nowMs - startTimeMs > expireLimitMs) {
                returnedFromApiIds.add(video.id);
                if (isManualMember) endedManualIds.add(video.id);
                return;
              }
              if (startTimeMs - nowMs > maxFutureMs) {
                returnedFromApiIds.add(video.id);
                return;
              }
            }

            const thumbs = snippet.thumbnails || {};
            const thumbnailUrl = (thumbs.maxres && thumbs.maxres.url) ||
                                 (thumbs.high && thumbs.high.url) ||
                                 (thumbs.medium && thumbs.medium.url) ||
                                 (thumbs.default && thumbs.default.url) || '';

            const channelId = snippet.channelId || '';
            const tags = channelTagMap[channelId] || '';
            const filterName = channelFilterNameMap[channelId] || snippet.channelTitle || '';
            const sortOrder = channelOrderMap[channelId] || 9999;

            const prevSeen = previousSeenCountMap.get(video.id);
            const nextSeenCount = (typeof prevSeen === 'number') ? (prevSeen + 1) : 1;

            const liveItem = {
              status: status,
              startTimeMs: startTimeMs,
              displayTime: formatJapaneseDateTime_(startDate),
              title: snippet.title || '(タイトル不明)',
              channelTitle: snippet.channelTitle || '',
              thumbnail: thumbnailUrl,
              videoId: video.id,
              tags: tags,
              filterName: filterName,
              sortOrder: sortOrder,
              isMember: isManualMember,
              channelId: channelId,
              missCount: 0,
              seenCount: nextSeenCount
            };

            seenVideoIds.add(video.id);
            extractedLives.push(liveItem);

            if (isManualMember) {
              updatedManualMap.set(video.id, liveItem);
            }

            returnedFromApiIds.add(video.id);
          } catch (itemErr) {
            failedVideoIds.add(video.id);
            console.error(`動画データ解析エラー (${video && video.id}): ${itemErr.message}`);
          }
        });
      } catch (e) {
        failedBatchCount++;
        chunkIds.forEach(id => failedVideoIds.add(id));
        console.error(`動画詳細バッチ取得エラー: ${e.message}`);
      }
    }

    syncManualSheetWithUpdates_(ss, updatedManualMap, endedManualIds);

    manualLives.forEach(mItem => {
      if (!seenVideoIds.has(mItem.videoId) && !endedManualIds.has(mItem.videoId)) {
        const prevSeen = previousSeenCountMap.get(mItem.videoId);
        const mergedManual = Object.assign({}, mItem, {
          seenCount: (typeof prevSeen === 'number') ? (prevSeen + 1) : 1
        });
        seenVideoIds.add(mItem.videoId);
        extractedLives.push(mergedManual);
      }
    });

    previousGeneralMap.forEach((prevItem, vid) => {
      if (seenVideoIds.has(vid)) return;
      if (returnedFromApiIds.has(vid)) return;

      const isApiErrorAffected =
        (prevItem.channelId && failedChannelIds.has(prevItem.channelId)) ||
        failedVideoIds.has(vid);

      const isWithinExpire = prevItem.startTimeMs > 0 && (nowMs - prevItem.startTimeMs <= expireLimitMs);
      const isWithinLiveHold = prevItem.startTimeMs <= 0 || (nowMs - prevItem.startTimeMs <= maxLiveHoldMs);

      if (isApiErrorAffected) {
        if ((prevItem.status === 'live' && isWithinLiveHold) || isWithinExpire) {
          seenVideoIds.add(vid);
          extractedLives.push(clonePreviousLive_(prevItem, prevItem.missCount || 0));
        }
      } else if (isWithinExpire) {
        const nextMiss = (prevItem.missCount || 0) + 1;
        if (nextMiss <= CONFIG.MAX_MISS_COUNT) {
          seenVideoIds.add(vid);
          extractedLives.push(clonePreviousLive_(prevItem, nextMiss));
        }
      }
    });

    const allChannelsFailed = (channelIds.length > 0 && failedChannelIds.size === channelIds.length);
    const allBatchesFailed = (totalBatches > 0 && failedBatchCount === totalBatches);
    const hasPartialError = (failedChannelIds.size > 0 || failedBatchCount > 0 || failedVideoIds.size > 0);

    let updateStatus = 'success';
    if (allChannelsFailed || allBatchesFailed) {
      updateStatus = 'failed';
    } else if (hasPartialError) {
      updateStatus = 'partial';
    }

    const errorParts = [];
    if (failedChannelIds.size > 0) errorParts.push(`${failedChannelIds.size}ch取得失敗`);
    if (failedBatchCount > 0) errorParts.push(`詳細${failedBatchCount}バッチ失敗`);
    if (failedBatchCount === 0 && failedVideoIds.size > 0) errorParts.push(`${failedVideoIds.size}件解析失敗`);
    const errorSummary = errorParts.join(' / ');

    extractedLives.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'live' ? -1 : 1;
      }
      return a.startTimeMs - b.startTimeMs;
    });

    saveAllCaches_(
      cacheSheet,
      extractedLives,
      updateStatus,
      errorSummary,
      startExecMs,
      { keepLastUpdated: updateStatus === 'failed' }
    );
    return { ok: true, status: updateStatus, count: extractedLives.length };
  }

  saveAllCaches_(cacheSheet, [], 'success', '', startExecMs, { keepLastUpdated: false });
  return { ok: true, status: 'success', count: 0 };
}

/**
 * シートと高速メモリキャッシュの両方に一括保存（内部用）
 */
function saveAllCaches_(sheet, lives, updateStatus, errorSummary, startExecMs, opts) {
  const keepLastUpdated = !!(opts && opts.keepLastUpdated);

  const rows = lives.map(item => [
    item.status,
    item.startTimeMs,
    item.displayTime,
    item.title,
    item.channelTitle,
    item.thumbnail,
    item.videoId,
    item.tags,
    item.filterName,
    item.sortOrder,
    item.isMember ? true : false,
    item.channelId || '',
    Number(item.missCount) || 0,
    Number(item.seenCount) || 1
  ]);

  writeRowsSafely_(sheet, CACHE_HEADERS, rows, CACHE_TEXT_COLS);

  const ss = sheet.getParent();
  const channels = loadDirectoryChannels_(ss);
  const tagMeta = buildTagMeta_(ss);
  const mergedTagOrder = tagMeta.map(t => t.name);

  const props = PropertiesService.getScriptProperties();
  const now = new Date();
  const nowMs = now.getTime();
  const nowStr = formatJapaneseDateTime_(now);

  const lastUpdated = keepLastUpdated ? (props.getProperty('LAST_UPDATED') || '未更新') : nowStr;
  const lastUpdatedMs = keepLastUpdated ? (Number(props.getProperty('LAST_UPDATED_MS')) || 0) : nowMs;
  const lastAttemptedMs = Number(props.getProperty('LAST_ATTEMPTED_MS')) || nowMs;

  props.setProperties({
    'LAST_UPDATED': lastUpdated,
    'LAST_UPDATED_MS': String(lastUpdatedMs),
    'UPDATE_STATUS': updateStatus || 'success',
    'ERROR_SUMMARY': errorSummary || ''
  });

  const payload = {
    lives: lives,
    channels: channels,
    lastUpdated: lastUpdated,
    lastUpdatedMs: lastUpdatedMs,
    lastAttemptedMs: lastAttemptedMs,
    updateStatus: updateStatus || 'success',
    errorSummary: errorSummary || '',
    tagOrder: mergedTagOrder,
    tagMeta: tagMeta
  };

  const stats = putMemoryCache_(payload);
  const elapsedSec = ((Date.now() - (startExecMs || nowMs)) / 1000).toFixed(2);
  console.log(
    `キャッシュ更新完了 [${updateStatus}]: 配信${lives.length}件 / ` +
    `チャンネル${channels.length}件(${stats.chunkCount}分割) / タグ${tagMeta.length}件 (${lastUpdated}) / ` +
    `処理時間: ${elapsedSec}秒 / ${formatCacheStatsLog_(stats)}`
  );
}

/**
 * 日時を「11/21(土) 20:00」形式にフォーマット（内部用・タイムゾーン非依存の安全実装）
 */
function formatJapaneseDateTime_(date) {
  const days = ['', '月', '火', '水', '木', '金', '土', '日'];
  const md = Utilities.formatDate(date, CONFIG.TIMEZONE, 'M/d');
  const dayIndex = Number(Utilities.formatDate(date, CONFIG.TIMEZONE, 'u'));
  const hm = Utilities.formatDate(date, CONFIG.TIMEZONE, 'HH:mm');
  return `${md}(${days[dayIndex]}) ${hm}`;
}
