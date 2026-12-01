// 推しスケ！ 登録ブックマークレット（開発用ソース）
// 編集後は bookmarklet/build.ps1 を実行すると、トークン置換＆1行化してクリップボードへコピーされます。
(function () {
  const CFG = {
    GAS_URL: 'https://script.google.com/macros/s/AKfycbzKEjdp1EPCZ_8jCAvaGfTdOA9kCVBnau0XdnR9-uuj7kYlAbqp-jRQrAouMQnUSqPs/exec',
    TOKEN: '__SECRET_TOKEN__',
    BM_CACHE_KEY: 'oshisuke_bm_tags_cache_v2'
  };

  if (!CFG.TOKEN || CFG.TOKEN.includes('SECRET_TOKEN') || CFG.TOKEN.includes('トークン')) {
    alert('ブックマークレット内の TOKEN を設定してください。');
    return;
  }

  // =========================================================================
  // 1. 現在ページのURL種別判定（配信ページ or チャンネルページ）
  // =========================================================================
  const url = new URL(location.href);
  let decodedPath = url.pathname;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch (e) {}

  let videoId = url.searchParams.get('v');
  if (!videoId && decodedPath.startsWith('/live/')) {
    videoId = decodedPath.split('/live/')[1].split('/')[0];
  }
  const isVideo = !!(videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId));

  let chIdFromUrl = '';
  let handleFromUrl = '';
  const mId = decodedPath.match(/^\/channel\/(UC[a-zA-Z0-9_-]{22})/);
  const mHandle = decodedPath.match(/^\/@([^\s\/?#&=%\\]{2,30})/u);
  if (mId) {
    chIdFromUrl = mId[1];
  } else if (mHandle) {
    handleFromUrl = mHandle[1];
  }

  if (!chIdFromUrl && !isVideo) {
    const canon = document.querySelector('link[rel="canonical"]');
    const metaId = document.querySelector('meta[itemprop="identifier"]');
    const cand = (metaId && metaId.content) || (canon && canon.href && canon.href.split('/channel/')[1]) || '';
    if (/^UC[a-zA-Z0-9_-]{22}$/.test(cand.trim())) {
      chIdFromUrl = cand.trim();
    }
  }

  const isChannel = !!(chIdFromUrl || handleFromUrl);
  if (!isVideo && !isChannel) {
    alert('YouTubeの配信ページ、またはチャンネルページ（/@... や /channel/...）で実行してください。');
    return;
  }

  // =========================================================================
  // 2. モーダル共通UIの構築
  // =========================================================================
  const old = document.getElementById('oshisuke-modal-overlay');
  if (old) old.remove();

  const ov = document.createElement('div');
  ov.id = 'oshisuke-modal-overlay';
  Object.assign(ov.style, {
    position: 'fixed',
    inset: '0',
    background: 'rgba(0,0,0,0.72)',
    zIndex: '2147483647',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif'
  });

  const box = document.createElement('div');
  Object.assign(box.style, {
    background: '#1c1c1f',
    color: '#f5f5f7',
    border: '1px solid #38383d',
    borderRadius: '12px',
    padding: '20px',
    width: '100%',
    maxWidth: '450px',
    maxHeight: '90vh',
    overflowY: 'auto',
    boxShadow: '0 16px 40px rgba(0,0,0,0.6)',
    fontSize: '14px',
    lineHeight: '1.6'
  });

  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeModal();
  };
  const closeModal = () => {
    document.removeEventListener('keydown', onKeyDown);
    ov.remove();
  };
  document.addEventListener('keydown', onKeyDown);
  ov.onclick = (e) => {
    if (e.target === ov) closeModal();
  };

  // =========================================================================
  // 3A. 配信ページ（メン限枠／一般枠の手動登録）
  // =========================================================================
  if (isVideo) {
    let playerRes = window.ytInitialPlayerResponse;
    if (!playerRes || !playerRes.videoDetails || playerRes.videoDetails.videoId !== videoId) {
      try {
        const endTag = ';</scr' + 'ipt>';
        for (const s of document.querySelectorAll('script')) {
          const txt = s.textContent || '';
          const idx = txt.indexOf('ytInitialPlayerResponse =');
          if (idx !== -1) {
            const js = txt.indexOf('{', idx);
            const je = txt.indexOf(endTag, js);
            const raw = je !== -1 ? txt.slice(js, je) : txt.slice(js).replace(/;\s*$/, '');
            const p = JSON.parse(raw);
            if (p && p.videoDetails && p.videoDetails.videoId === videoId) {
              playerRes = p;
              break;
            }
          }
        }
      } catch (e) {}
    }

    const details = (playerRes && playerRes.videoDetails) || {};
    const micro = (playerRes && playerRes.microformat && playerRes.microformat.playerMicroformatRenderer) || {};
    const liveDetails = micro.liveBroadcastDetails || {};
    const metaChId = document.querySelector('meta[itemprop="channelId"]');

    const title = details.title || document.title.replace(/ - YouTube$/, '').trim() || '(タイトル不明)';
    const channelId = details.channelId || micro.externalChannelId || (metaChId && metaChId.content) || '';
    const channelTitle = details.author || micro.ownerChannelName || '不明なチャンネル';
    const thumbList = (details.thumbnail && Array.isArray(details.thumbnail.thumbnails)) ? details.thumbnail.thumbnails : [];
    const thumbnail = thumbList.length > 0 ? String(thumbList[thumbList.length - 1].url || '') : '';
    const status = (details.isLive || (liveDetails.isLiveNow === true)) ? 'live' : 'upcoming';
    const statusLabel = (status === 'live') ? '配信中 (LIVE)' : '配信予定';

    const rawStart = liveDetails.actualStartTimestamp || liveDetails.startTimestamp || micro.publishDate || '';
    let startTimeMs = rawStart ? new Date(rawStart).getTime() : Date.now();
    if (!Number.isFinite(startTimeMs) || startTimeMs <= 0) startTimeMs = Date.now();

    const d = new Date(startTimeMs);
    const days = ['日', '月', '火', '水', '木', '金', '土'];
    const pad = (n) => String(n).padStart(2, '0');
    const displayTime = `${d.getMonth() + 1}/${d.getDate()}(${days[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;

    const lead = document.createElement('div');
    lead.textContent = '以下の内容で推しスケ！に登録しますか？';
    Object.assign(lead.style, {
      fontWeight: '700',
      fontSize: '15px',
      marginBottom: '14px',
      paddingBottom: '10px',
      borderBottom: '1px solid #2e2e33'
    });
    box.appendChild(lead);

    const typeWrap = document.createElement('div');
    Object.assign(typeWrap.style, {
      background: '#26262b',
      border: '1px solid #3c3c44',
      borderRadius: '8px',
      padding: '10px 12px',
      marginBottom: '14px'
    });

    const typeTitle = document.createElement('div');
    typeTitle.textContent = '【枠種 ※要確認】';
    Object.assign(typeTitle.style, {
      fontWeight: '700',
      color: '#fbbf24',
      fontSize: '13px',
      marginBottom: '8px'
    });
    typeWrap.appendChild(typeTitle);

    const radioRow = document.createElement('div');
    Object.assign(radioRow.style, {
      display: 'flex',
      gap: '18px',
      alignItems: 'center'
    });

    const mkRadio = (val, label, checked) => {
      const lbl = document.createElement('label');
      Object.assign(lbl.style, {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        cursor: 'pointer',
        fontSize: '14px',
        fontWeight: '600'
      });
      const inp = document.createElement('input');
      inp.type = 'radio';
      inp.name = 'oshisuke_type';
      inp.value = val;
      inp.checked = checked;
      Object.assign(inp.style, {
        width: '17px',
        height: '17px',
        accentColor: '#ff0033',
        cursor: 'pointer'
      });
      const sp = document.createElement('span');
      sp.textContent = label;
      lbl.appendChild(inp);
      lbl.appendChild(sp);
      return { lbl, inp };
    };

    const rGeneral = mkRadio('0', '一般枠', true);
    const rMember = mkRadio('1', 'メン限枠', false);
    radioRow.appendChild(rGeneral.lbl);
    radioRow.appendChild(rMember.lbl);
    typeWrap.appendChild(radioRow);
    box.appendChild(typeWrap);

    const infoBox = document.createElement('div');
    Object.assign(infoBox.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      fontSize: '13px',
      color: '#e5e5ea',
      marginBottom: '18px',
      wordBreak: 'break-word'
    });

    const addRow = (k, v) => {
      const r = document.createElement('div');
      const ks = document.createElement('span');
      ks.textContent = k + ' ';
      Object.assign(ks.style, { color: '#9e9ea6', fontWeight: '600' });
      const vs = document.createElement('span');
      vs.textContent = v;
      r.appendChild(ks);
      r.appendChild(vs);
      infoBox.appendChild(r);
    };

    addRow('【タイトル】', title);
    addRow('【チャンネル】', channelTitle);
    addRow('【状態】', statusLabel);
    addRow('【開始日時】', displayTime);
    box.appendChild(infoBox);

    const btnRow = document.createElement('div');
    Object.assign(btnRow.style, {
      display: 'flex',
      justifyContent: 'flex-end',
      gap: '10px'
    });

    const btnCancel = document.createElement('button');
    btnCancel.textContent = 'キャンセル';
    Object.assign(btnCancel.style, {
      background: '#2c2c32',
      color: '#f5f5f7',
      border: '1px solid #44444c',
      borderRadius: '7px',
      padding: '8px 16px',
      fontSize: '13px',
      fontWeight: '600',
      cursor: 'pointer'
    });

    const btnOk = document.createElement('button');
    btnOk.textContent = '登録する';
    Object.assign(btnOk.style, {
      background: '#ff0033',
      color: '#ffffff',
      border: 'none',
      borderRadius: '7px',
      padding: '8px 18px',
      fontSize: '13px',
      fontWeight: '700',
      cursor: 'pointer'
    });

    btnCancel.onclick = closeModal;
    btnOk.onclick = () => {
      const isMemberFlag = rMember.inp.checked ? '1' : '0';
      btnOk.disabled = true;
      btnOk.textContent = '送信中...';

      const payload = {
        action: 'addMember',
        token: CFG.TOKEN,
        videoId: videoId,
        channelId: channelId,
        channelTitle: channelTitle,
        title: title,
        thumbnail: thumbnail,
        status: status,
        startTimeMs: Number(startTimeMs),
        isMember: isMemberFlag
      };

      fetch(CFG.GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        credentials: 'omit'
      })
        .then((r) => r.json())
        .then((data) => {
          closeModal();
          alert(data.message || (data.ok ? '登録が完了しました！' : '登録に失敗しました。'));
        })
        .catch((err) => {
          closeModal();
          alert('通信エラーが発生しました: ' + err.message);
        });
    };

    btnRow.appendChild(btnCancel);
    btnRow.appendChild(btnOk);
    box.appendChild(btnRow);

  // =========================================================================
  // 3B. チャンネルページ（チャンネルディレクトリへの登録・タグ編集）
  // =========================================================================
  } else {
    const targetLabel = handleFromUrl ? '@' + handleFromUrl : chIdFromUrl;
    const lead = document.createElement('div');
    lead.textContent = 'チャンネル一覧に推しを登録しますか？';
    Object.assign(lead.style, {
      fontWeight: '700',
      fontSize: '15px',
      marginBottom: '12px',
      paddingBottom: '10px',
      borderBottom: '1px solid #2e2e33'
    });
    box.appendChild(lead);

    const infoBox = document.createElement('div');
    Object.assign(infoBox.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '3px',
      fontSize: '13px',
      color: '#e5e5ea',
      marginBottom: '12px',
      wordBreak: 'break-word'
    });

    const rTarget = document.createElement('div');
    const rKey = document.createElement('span');
    rKey.textContent = '【対象URL】 ';
    Object.assign(rKey.style, { color: '#9e9ea6', fontWeight: '600' });
    const rVal = document.createElement('span');
    rVal.textContent = targetLabel;
    rTarget.appendChild(rKey);
    rTarget.appendChild(rVal);
    infoBox.appendChild(rTarget);

    const rNote = document.createElement('div');
    rNote.textContent = '※チャンネル名・アイコン・登録者数はAPIから自動取得します';
    Object.assign(rNote.style, { fontSize: '11.5px', color: '#9e9ea6' });
    infoBox.appendChild(rNote);
    box.appendChild(infoBox);

    const tagWrap = document.createElement('div');
    Object.assign(tagWrap.style, {
      background: '#26262b',
      border: '1px solid #3c3c44',
      borderRadius: '8px',
      padding: '10px 12px',
      marginBottom: '16px'
    });

    const chipArea = document.createElement('div');
    Object.assign(chipArea.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
      marginBottom: '10px',
      minHeight: '24px'
    });

    const initMsg = document.createElement('span');
    initMsg.textContent = '既存タグを読込中...';
    Object.assign(initMsg.style, { fontSize: '12px', color: '#9e9ea6' });
    chipArea.appendChild(initMsg);
    tagWrap.appendChild(chipArea);

    const tagInput = document.createElement('input');
    tagInput.type = 'text';
    tagInput.placeholder = '新規タグ手入力（複数ならカンマ区切り）';
    Object.assign(tagInput.style, {
      width: '100%',
      boxSizing: 'border-box',
      background: '#18181b',
      color: '#f5f5f7',
      border: '1px solid #44444c',
      borderRadius: '6px',
      padding: '7px 10px',
      fontSize: '13px',
      outline: 'none'
    });
    tagWrap.appendChild(tagInput);
    box.appendChild(tagWrap);

    let userEdited = false;
    const parseInputTags = () => tagInput.value.split(/[,、]/).map((t) => t.trim()).filter(Boolean);
    const chipMap = new Map();

    const syncChipStyles = () => {
      const cur = new Set(parseInputTags());
      chipMap.forEach((info, t) => {
        const act = cur.has(t);
        const ac = info.group === 'main' ? '#a78bfa' : '#38bdf8';
        info.btn.style.background = act ? ac : '#18181b';
        info.btn.style.color = act ? '#000000' : '#d1d1d6';
        info.btn.style.borderColor = act ? ac : '#44444c';
        info.btn.style.fontWeight = act ? '700' : '500';
      });
    };

    tagInput.addEventListener('input', () => {
      userEdited = true;
      syncChipStyles();
    });

    const renderGroup = (title, items, groupType, selectedSet) => {
      if (items.length === 0) return;
      const sec = document.createElement('div');
      const hd = document.createElement('div');
      hd.textContent = title;
      Object.assign(hd.style, {
        fontWeight: '700',
        color: groupType === 'main' ? '#a78bfa' : '#38bdf8',
        fontSize: '12.5px',
        marginBottom: '6px'
      });
      sec.appendChild(hd);

      const row = document.createElement('div');
      Object.assign(row.style, { display: 'flex', flexWrap: 'wrap', gap: '6px' });

      const visible = [];
      const folded = [];
      items.forEach((it) => {
        if (it.isFolded && !selectedSet.has(it.name)) folded.push(it);
        else visible.push(it);
      });

      const makeChip = (it) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = it.name;
        Object.assign(b.style, {
          border: '1px solid #44444c',
          borderRadius: '999px',
          padding: '3px 10px',
          fontSize: '12px',
          cursor: 'pointer',
          transition: 'all 0.12s'
        });
        b.onclick = () => {
          userEdited = true;
          const list = parseInputTags();
          const idx = list.indexOf(it.name);
          if (idx === -1) list.push(it.name);
          else list.splice(idx, 1);
          tagInput.value = list.join(',');
          syncChipStyles();
        };
        chipMap.set(it.name, { btn: b, group: groupType });
        return b;
      };

      visible.forEach((it) => row.appendChild(makeChip(it)));

      if (folded.length > 0) {
        const foldedBtns = folded.map((it) => {
          const b = makeChip(it);
          b.style.display = 'none';
          row.appendChild(b);
          return b;
        });
        let expanded = false;
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.textContent = 'さらに表示 (+' + folded.length + ')';
        Object.assign(moreBtn.style, {
          background: 'transparent',
          color: '#9e9ea6',
          border: '1px dashed #52525b',
          borderRadius: '999px',
          padding: '3px 10px',
          fontSize: '11.5px',
          cursor: 'pointer'
        });
        moreBtn.onclick = () => {
          expanded = !expanded;
          foldedBtns.forEach((b) => {
            b.style.display = expanded ? '' : 'none';
          });
          moreBtn.textContent = expanded ? '閉じる' : 'さらに表示 (+' + folded.length + ')';
        };
        row.appendChild(moreBtn);
      }

      sec.appendChild(row);
      chipArea.appendChild(sec);
    };

    const applyTagPayload = (data) => {
      chipArea.textContent = '';
      chipMap.clear();

      if (!userEdited && Array.isArray(data.channels)) {
        const targetHandle = handleFromUrl ? '@' + handleFromUrl.toLowerCase() : '';
        const existing = data.channels.find((c) => {
          if (chIdFromUrl && c.channelId === chIdFromUrl) return true;
          if (!targetHandle) return false;
          let u = String(c.channelUrl || '').trim();
          try {
            u = decodeURIComponent(u);
          } catch (e) {}
          let firstSeg = '';
          if (u) {
            const normU = /^https?:\/\//i.test(u)
              ? u
              : (/^(?:www\.|m\.)?youtube\.com\//i.test(u) ? 'https://' + u : u);
            try {
              firstSeg = new URL(normU, 'https://www.youtube.com').pathname.split('/').filter(Boolean)[0] || '';
            } catch (e) {
              firstSeg = u.split(/[?#]/)[0].split('/').filter(Boolean)[0] || '';
            }
          }
          try {
            firstSeg = decodeURIComponent(firstSeg);
          } catch (e) {}
          return firstSeg.toLowerCase() === targetHandle;
        });

        if (existing && existing.tags && !tagInput.value) {
          tagInput.value = existing.tags;
        }
      }

      const selSet = new Set(parseInputTags());
      const meta = Array.isArray(data.tagMeta)
        ? data.tagMeta
        : (Array.isArray(data.tagOrder) ? data.tagOrder.map((t) => ({ name: t, group: 'sub', isFolded: false })) : []);

      if (meta.length === 0) {
        const noMsg = document.createElement('span');
        noMsg.textContent = '登録済みタグはまだありません';
        Object.assign(noMsg.style, { fontSize: '12px', color: '#9e9ea6' });
        chipArea.appendChild(noMsg);
        return;
      }

      const mainList = meta.filter((m) => m.group === 'main');
      const subList = meta.filter((m) => m.group !== 'main');
      renderGroup('【メイン】', mainList, 'main', selSet);
      renderGroup('【サブ】', subList, 'sub', selSet);
      syncChipStyles();
    };

    let hasCachedTags = false;
    try {
      const rawCache = localStorage.getItem(CFG.BM_CACHE_KEY);
      if (rawCache) {
        const parsedCache = JSON.parse(rawCache);
        if (parsedCache && Array.isArray(parsedCache.tagMeta)) {
          applyTagPayload(parsedCache);
          hasCachedTags = true;
        }
      }
    } catch (e) {}

    fetch(CFG.GAS_URL + '?mode=tags&t=' + Date.now(), { credentials: 'omit' })
      .then((r) => r.json())
      .then((data) => {
        try {
          localStorage.setItem(CFG.BM_CACHE_KEY, JSON.stringify(data));
        } catch (e) {}
        if (!userEdited || !hasCachedTags) applyTagPayload(data);
      })
      .catch(() => {
        if (!hasCachedTags) {
          chipArea.textContent = '';
          const errMsg = document.createElement('span');
          errMsg.textContent = '既存タグの取得をスキップしました';
          Object.assign(errMsg.style, { fontSize: '12px', color: '#9e9ea6' });
          chipArea.appendChild(errMsg);
        }
      });

    const btnRow = document.createElement('div');
    Object.assign(btnRow.style, {
      display: 'flex',
      justifyContent: 'flex-end',
      gap: '10px'
    });

    const btnCancel = document.createElement('button');
    btnCancel.textContent = 'キャンセル';
    Object.assign(btnCancel.style, {
      background: '#2c2c32',
      color: '#f5f5f7',
      border: '1px solid #44444c',
      borderRadius: '7px',
      padding: '8px 16px',
      fontSize: '13px',
      fontWeight: '600',
      cursor: 'pointer'
    });

    const btnOk = document.createElement('button');
    btnOk.textContent = '登録する';
    Object.assign(btnOk.style, {
      background: '#ff0033',
      color: '#ffffff',
      border: 'none',
      borderRadius: '7px',
      padding: '8px 18px',
      fontSize: '13px',
      fontWeight: '700',
      cursor: 'pointer'
    });

    btnCancel.onclick = closeModal;
    btnOk.onclick = () => {
      btnOk.disabled = true;
      btnOk.textContent = '取得・登録中...';
      const finalTags = parseInputTags().join(',');

      const payload = {
        action: 'addChannel',
        token: CFG.TOKEN,
        channelId: chIdFromUrl,
        handle: handleFromUrl,
        tags: finalTags
      };

      fetch(CFG.GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        credentials: 'omit'
      })
        .then((r) => r.json())
        .then((data) => {
          if (data && data.ok) {
            try {
              localStorage.removeItem(CFG.BM_CACHE_KEY);
            } catch (e) {}
          }
          closeModal();
          alert(data.message || (data.ok ? 'チャンネルを登録しました！' : '登録に失敗しました。'));
        })
        .catch((err) => {
          closeModal();
          alert('通信エラーが発生しました: ' + err.message);
        });
    };

    btnRow.appendChild(btnCancel);
    btnRow.appendChild(btnOk);
    box.appendChild(btnRow);
  }

  ov.appendChild(box);
  document.body.appendChild(ov);
})();
