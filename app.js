/**
 * MyMoments — All-in-One 極簡時間線筆記本主程式
 */
(function () {
  const APP_VERSION = '1.1.0';
  const APP_CACHE_VERSION = 'mymoments-shell-v7';

  const KEYS = {
    CONN: 'mymoments_conn_v1',
    DATA: 'mymoments_cache_v1',
    THEME: 'mymoments_theme_v1',
    SKIN: 'mymoments_skin_v1',
    ONBOARD_DISMISSED: 'mymoments_onboard_dismissed_v1'
  };

  const MOODS = ['平靜', '開心', '充實', '有感觸', '疲憊', '焦慮'];
  const DEFAULT_CATEGORIES = [
    { id: 'cat_life', name: '生活', symbol: 'leaf', color: 'sage', position: 1 },
    { id: 'cat_thought', name: '感悟', symbol: 'sparkles', color: 'amber', position: 2 },
    { id: 'cat_work', name: '工作', symbol: 'briefcase', color: 'slate', position: 3 }
  ];

  const state = {
    conn: loadJson(KEYS.CONN, { gasUrl: '', token: '', userName: '', allowCalendarSync: false }),
    categories: DEFAULT_CATEGORIES.slice(),
    events: [],
    insights: [],
    tab: 'timeline',
    activeCatId: '',
    searchQuery: '',
    editorPhotos: [],
    editorMood: '',
    lightboxPhotos: [],
    lightboxIndex: 0,
    pinBuffer: '',
    lastHiddenAt: 0,
    bioInFlight: false,
    importPkg: null,
    syncing: false
  };

  // ========================================================================
  // Helpers
  // ========================================================================

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore quota */ }
  }

  function $(id) { return document.getElementById(id); }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'mm_' + Date.now() + '_' + Math.random().toString(16).slice(2, 10);
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function isConnected() {
    return !!(state.conn && state.conn.gasUrl && state.conn.token);
  }

  function getCategory(id) {
    return state.categories.find((c) => c.id === id) || null;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function toDatetimeLocalValue(isoStr) {
    const d = isoStr ? new Date(isoStr) : new Date();
    if (isNaN(d.getTime())) return toDatetimeLocalValue();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatEntryDate(isoStr) {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr || '');
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日（${weekdays[d.getDay()]}） ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function getMonthKey(isoStr) {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '其他日期';
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
  }

  function computeCountdown(isoStr, nowDate) {
    const target = new Date(isoStr);
    if (isNaN(target.getTime())) return null;
    const now = nowDate || new Date();
    const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((startTarget - startNow) / 86400000);
    if (diffDays === 0) return { days: 0, label: '就是今天', unit: '今天', short: '今天' };
    if (diffDays > 0) return { days: diffDays, label: `還有 ${diffDays} 天`, unit: '天後', short: `還有 ${diffDays} 天` };
    const past = Math.abs(diffDays);
    return { days: -past, label: `已過 ${past} 天`, unit: '天前', short: `已過 ${past} 天` };
  }

  // Expose pure helper for Node sanity checks if needed
  window.__MM_TEST__ = { computeCountdown, getMonthKey };

  // ========================================================================
  // One-Click Family Setup (#setup=<base64url>)
  // ========================================================================

  function consumeSetupHash() {
    const hash = window.location.hash || '';
    if (!hash.startsWith('#setup=')) return false;
    try {
      let b64 = hash.slice(7).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const decoded = decodeURIComponent(escape(atob(b64)));
      const payload = JSON.parse(decoded);
      if (payload && payload.u && payload.t) {
        state.conn = {
          gasUrl: String(payload.u).trim(),
          token: String(payload.t).trim(),
          userName: String(payload.n || '').trim(),
          allowCalendarSync: false
        };
        saveJson(KEYS.CONN, state.conn);
        // 立即清除網址列 Token，避免留存於瀏覽紀錄
        history.replaceState(null, '', window.location.pathname + window.location.search);
        showToast(state.conn.userName ? `已自動連線至「${state.conn.userName}」的筆記本` : '已自動完成連線設定');
        return true;
      }
    } catch (e) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return false;
  }

  function buildShareLink(name, token) {
    const payload = JSON.stringify({
      u: state.conn.gasUrl,
      t: token,
      n: name || ''
    });
    const b64 = btoa(unescape(encodeURIComponent(payload)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const base = window.location.origin + window.location.pathname;
    return `${base}#setup=${b64}`;
  }

  // ========================================================================
  // Theme & Lock Screen
  // ========================================================================

  function applyTheme(theme) {
    const t = theme || localStorage.getItem(KEYS.THEME) || 'system';
    localStorage.setItem(KEYS.THEME, t);
    if (t === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    document.querySelectorAll('#themeSegmented button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.theme === t);
    });
  }

  function loadSkin() {
    return loadJson(KEYS.SKIN, { skin: 'paper', tint: '#e9efe8', photo: '', scrim: 0.58 });
  }

  function saveSkin(cfg) {
    saveJson(KEYS.SKIN, cfg);
  }

  function applySkin(partial) {
    const cfg = Object.assign(loadSkin(), partial || {});
    saveSkin(cfg);
    document.documentElement.setAttribute('data-skin', cfg.skin || 'paper');
    document.documentElement.style.setProperty('--custom-tint', cfg.tint || '#e9efe8');
    document.documentElement.style.setProperty('--scrim-alpha', String(cfg.scrim !== undefined ? cfg.scrim : 0.58));

    const bgLayer = $('bgLayer');
    if (bgLayer) {
      if (cfg.skin === 'photo' && cfg.photo) {
        bgLayer.style.backgroundImage = `url("${cfg.photo}")`;
      } else {
        bgLayer.style.backgroundImage = '';
      }
    }

    document.querySelectorAll('#skinGrid .skin-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.skin === cfg.skin);
    });
    document.querySelectorAll('.tint-dot').forEach((dot) => {
      dot.classList.toggle('active', (dot.dataset.tint || '').toLowerCase() === (cfg.tint || '').toLowerCase());
    });
    const tintInput = $('skinTintColor');
    if (tintInput && cfg.tint) tintInput.value = cfg.tint;
    const scrimRange = $('skinScrimRange');
    if (scrimRange) scrimRange.value = String(cfg.scrim !== undefined ? cfg.scrim : 0.58);

    const tintBox = $('skinTintOptions');
    if (tintBox) tintBox.classList.toggle('hidden', cfg.skin !== 'tint');
    const photoBox = $('skinPhotoOptions');
    if (photoBox) photoBox.classList.toggle('hidden', cfg.skin !== 'photo');
  }

  function showLockIfNeeded(force) {
    const cfg = window.MyMomentsLock.loadConfig();
    if (cfg.mode === 'off') {
      $('lockScreen').classList.add('hidden');
      $('appShell').classList.remove('hidden');
      return false;
    }
    if (!force && !$('lockScreen').classList.contains('hidden')) return true;

    state.pinBuffer = '';
    $('lockScreen').classList.remove('hidden');
    $('appShell').classList.add('hidden');
    $('pinError').classList.add('hidden');
    $('bioError').classList.add('hidden');

    if (cfg.mode === 'pin') {
      $('lockPinPane').classList.remove('hidden');
      $('lockBioPane').classList.add('hidden');
      $('lockHint').textContent = `輸入 ${cfg.pinLength || 4} 碼 PIN 解鎖`;
      renderPinDots(cfg.pinLength || 4);
    } else if (cfg.mode === 'webauthn') {
      $('lockPinPane').classList.add('hidden');
      $('lockBioPane').classList.remove('hidden');
      $('lockHint').textContent = '正在啟動 Face ID / Touch ID…';
      setTimeout(() => {
        if (!$('lockScreen').classList.contains('hidden')) {
          triggerBioUnlock({ auto: true });
        }
      }, 120);
    }
    return true;
  }

  function renderPinDots(len) {
    const dots = [];
    for (let i = 0; i < len; i++) {
      dots.push(`<span class="pin-dot${i < state.pinBuffer.length ? ' filled' : ''}"></span>`);
    }
    $('pinDots').innerHTML = dots.join('');
  }

  async function handlePinDigit(digit) {
    const cfg = window.MyMomentsLock.loadConfig();
    const len = cfg.pinLength || 4;
    if (state.pinBuffer.length >= len) return;
    state.pinBuffer += digit;
    renderPinDots(len);
    if (state.pinBuffer.length === len) {
      const ok = await window.MyMomentsLock.verifyPin(state.pinBuffer);
      if (ok) {
        $('lockScreen').classList.add('hidden');
        $('appShell').classList.remove('hidden');
      } else {
        $('pinError').textContent = 'PIN 不正確，請再試一次';
        $('pinError').classList.remove('hidden');
        state.pinBuffer = '';
        setTimeout(() => renderPinDots(len), 180);
      }
    }
  }

  async function triggerBioUnlock(opts) {
    if (state.bioInFlight) return;
    const isAuto = !!(opts && opts.auto);
    state.bioInFlight = true;
    $('bioError').classList.add('hidden');
    $('lockHint').textContent = '正在啟動 Face ID / Touch ID…';
    try {
      const ok = await window.MyMomentsLock.verifyBiometric();
      if (ok) {
        $('lockScreen').classList.add('hidden');
        $('appShell').classList.remove('hidden');
      }
    } catch (err) {
      $('lockHint').textContent = isAuto
        ? '請輕點下方按鈕進行 Face ID / Touch ID 解鎖'
        : '驗證未完成，請點擊按鈕重試';
      if (!isAuto) {
        $('bioError').textContent = '請再試一次';
        $('bioError').classList.remove('hidden');
      }
    } finally {
      state.bioInFlight = false;
    }
  }

  // ========================================================================
  // Local Cache & Cloud Sync
  // ========================================================================

  function loadCache() {
    const cached = loadJson(KEYS.DATA, null);
    if (cached) {
      if (Array.isArray(cached.categories) && cached.categories.length) state.categories = cached.categories;
      if (Array.isArray(cached.events)) state.events = cached.events;
      if (Array.isArray(cached.insights)) state.insights = cached.insights;
    }
  }

  function persistCache() {
    saveJson(KEYS.DATA, {
      categories: state.categories,
      events: state.events,
      insights: state.insights,
      savedAt: new Date().toISOString()
    });
  }

  async function syncFromCloud(silent) {
    if (!isConnected() || state.syncing) return;
    state.syncing = true;
    $('btnSyncNow').classList.add('spinning');
    if (!silent) {
      $('syncBanner').textContent = '正在同步…';
      $('syncBanner').classList.remove('hidden');
    }
    try {
      const res = await window.MyMomentsAPI.bootstrap(state.conn);
      if (!res || !res.ok) throw new Error((res && res.error) || '同步失敗');
      if (res.user) {
        state.conn.userName = res.user.name || state.conn.userName;
        state.conn.allowCalendarSync = !!res.user.allowCalendarSync;
        saveJson(KEYS.CONN, state.conn);
      }
      if (Array.isArray(res.categories) && res.categories.length) state.categories = res.categories;
      state.events = Array.isArray(res.events) ? res.events : [];
      state.insights = Array.isArray(res.ai_insights) ? res.ai_insights : [];
      persistCache();
      renderAll();
      if (!silent) showToast('同步完成');
    } catch (err) {
      if (!silent) showToast(String(err.message || '同步失敗'));
    } finally {
      state.syncing = false;
      $('btnSyncNow').classList.remove('spinning');
      $('syncBanner').classList.add('hidden');
    }
  }

  // ========================================================================
  // Rendering
  // ========================================================================

  function renderAll() {
    const ownerEl = $('ownerBadge');
    if (state.conn.userName) {
      ownerEl.textContent = state.conn.userName;
      ownerEl.classList.remove('hidden');
    } else {
      ownerEl.classList.add('hidden');
    }

    const showOnboard = !isConnected() && !localStorage.getItem(KEYS.ONBOARD_DISMISSED);
    $('onboardingBanner').classList.toggle('hidden', !showOnboard);

    $('syncCalendarRow').classList.toggle('hidden', !state.conn.allowCalendarSync);

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.tab);
    });

    const showCatFilter = state.tab === 'timeline' || state.tab === 'starred';
    $('categoryFilterRow').classList.toggle('hidden', !showCatFilter);
    if (showCatFilter) renderCategoryFilters();

    renderFeed();
    renderTrashBadge();
  }

  function renderCategoryFilters() {
    const chips = [
      `<button type="button" class="filter-chip${state.activeCatId === '' ? ' active' : ''}" data-cat="">全部</button>`
    ];
    state.categories.forEach((c) => {
      const active = state.activeCatId === c.id ? ' active' : '';
      chips.push(
        `<button type="button" class="filter-chip${active}" data-cat="${escapeHtml(c.id)}">
          <span class="cat-dot dot-${escapeHtml(c.color || 'slate')}"></span>${escapeHtml(c.name)}
        </button>`
      );
    });
    $('categoryFilterRow').innerHTML = chips.join('');
    $('categoryFilterRow').querySelectorAll('.filter-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeCatId = btn.dataset.cat;
        renderCategoryFilters();
        renderFeed();
      });
    });
  }

  function getFilteredActiveEvents() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.events
      .filter((ev) => !ev.deleted_at)
      .filter((ev) => state.tab !== 'starred' || ev.starred)
      .filter((ev) => !state.activeCatId || ev.category_id === state.activeCatId)
      .filter((ev) => {
        if (!q) return true;
        const cat = getCategory(ev.category_id);
        const hay = [
          ev.title, ev.details, ev.mood, ev.tags, ev.date, cat ? cat.name : ''
        ].join(' ').toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  function renderFeed() {
    const container = $('feedContainer');

    if (state.tab === 'insights') {
      renderInsights(container);
      return;
    }

    if (state.tab === 'countdown') {
      renderCountdowns(container);
      return;
    }

    const list = getFilteredActiveEvents();
    if (!list.length) {
      container.innerHTML = `
        <div class="empty-state">
          <p>${state.searchQuery ? '找不到符合條件的筆記。' : (state.tab === 'starred' ? '還沒有標記星標的筆記。' : '還沒有紀錄，直接從下方輸入一句此刻的想法吧。')}</p>
        </div>`;
      return;
    }

    // Group by Month
    const groups = [];
    let currentKey = '';
    let currentItems = [];
    list.forEach((ev) => {
      const mk = getMonthKey(ev.date);
      if (mk !== currentKey) {
        if (currentItems.length) groups.push({ key: currentKey, items: currentItems });
        currentKey = mk;
        currentItems = [ev];
      } else {
        currentItems.push(ev);
      }
    });
    if (currentItems.length) groups.push({ key: currentKey, items: currentItems });

    container.innerHTML = groups.map((g) => `
      <h2 class="month-heading">${escapeHtml(g.key)}</h2>
      <div class="timeline-list">
        ${g.items.map(renderEntryCardHtml).join('')}
      </div>
    `).join('');

    bindFeedEvents(container);
  }

  function renderEntryCardHtml(ev) {
    const cat = getCategory(ev.category_id);
    const catClass = cat ? `cat-${cat.color || 'slate'}` : '';
    const cd = ev.countdown ? computeCountdown(ev.date) : null;
    const photos = Array.isArray(ev.photos) ? ev.photos : [];
    const singleClass = photos.length === 1 ? ' single' : '';

    const photosHtml = photos.length ? `
      <div class="entry-photos">
        ${photos.map((p, idx) => {
          const src = window.MyMomentsImages.getThumbUrl(p);
          return `<img class="entry-thumb${singleClass}" src="${escapeHtml(src)}" alt="${escapeHtml(p.filename || '照片')}" loading="lazy" data-photo-ev="${escapeHtml(ev.id)}" data-photo-idx="${idx}" />`;
        }).join('')}
      </div>` : '';

    const metaParts = [];
    if (cat) {
      metaParts.push(`<span class="meta-item"><span class="cat-dot dot-${escapeHtml(cat.color || 'slate')}"></span>${escapeHtml(cat.name)}</span>`);
    }
    if (ev.mood) {
      metaParts.push(`<span class="meta-item">${escapeHtml(ev.mood)}</span>`);
    }
    if (ev.tags) {
      const tagsFormatted = ev.tags.split(/[,\s]+/).filter(Boolean).map((t) => '#' + t.replace(/^#/, '')).join(' ');
      if (tagsFormatted) metaParts.push(`<span class="meta-item">${escapeHtml(tagsFormatted)}</span>`);
    }
    if (cd) {
      metaParts.push(`<span class="meta-item countdown-label">${escapeHtml(cd.short)}</span>`);
    }

    return `
      <div class="entry-wrap ${catClass}">
        <article class="entry-card" data-ev-id="${escapeHtml(ev.id)}">
          <div class="entry-top">
            <span class="entry-date">${escapeHtml(formatEntryDate(ev.date))}</span>
            <button type="button" class="star-btn${ev.starred ? ' active' : ''}" data-star-id="${escapeHtml(ev.id)}" aria-label="星標">${ev.starred ? '★' : '☆'}</button>
          </div>
          ${ev.title ? `<h3 class="entry-title">${escapeHtml(ev.title)}</h3>` : ''}
          ${ev.details ? `<p class="entry-details">${escapeHtml(ev.details)}</p>` : ''}
          ${photosHtml}
          ${metaParts.length ? `<div class="entry-meta">${metaParts.join('')}</div>` : ''}
        </article>
      </div>`;
  }

  function renderCountdowns(container) {
    const items = state.events
      .filter((ev) => !ev.deleted_at && ev.countdown)
      .map((ev) => ({ ev, cd: computeCountdown(ev.date) }))
      .filter((x) => x.cd)
      .sort((a, b) => {
        // 未來與今天優先顯示（由近到遠），過去日期排後面
        const aFuture = a.cd.days >= 0;
        const bFuture = b.cd.days >= 0;
        if (aFuture && !bFuture) return -1;
        if (!aFuture && bFuture) return 1;
        return aFuture ? a.cd.days - b.cd.days : b.cd.days - a.cd.days;
      });

    if (!items.length) {
      container.innerHTML = `<div class="empty-state"><p>還沒有倒數日紀錄。</p><p>點左下角「＋」展開選項，勾選「設為倒數日」即可追蹤重要日子。</p></div>`;
      return;
    }

    container.innerHTML = `<div class="simple-list">
      ${items.map(({ ev, cd }) => `
        <article class="countdown-card" data-ev-id="${escapeHtml(ev.id)}">
          <div>
            <div class="entry-date">${escapeHtml(formatEntryDate(ev.date).split(' ')[0] + ' ' + formatEntryDate(ev.date).split(' ')[1] + ' ' + formatEntryDate(ev.date).split(' ')[2])}</div>
            <h3 class="entry-title" style="margin-top:4px">${escapeHtml(ev.title || (ev.details || '').slice(0, 28) || '未命名日子')}</h3>
            ${ev.calendar_event_id ? '<div class="entry-date">已同步家庭日曆</div>' : ''}
          </div>
          <div class="countdown-num">
            <div class="countdown-big">${cd.days === 0 ? '今天' : Math.abs(cd.days)}</div>
            ${cd.days === 0 ? '' : `<div class="countdown-unit">${escapeHtml(cd.unit)}</div>`}
          </div>
        </article>
      `).join('')}
    </div>`;

    container.querySelectorAll('[data-ev-id]').forEach((el) => {
      el.addEventListener('click', () => openEditor(el.dataset.evId));
    });
  }

  function renderInsights(container) {
    if (!state.insights.length) {
      container.innerHTML = `
        <div class="empty-state">
          <p>尚無 AI 生活指引回顧。</p>
          <p>未來專屬 AI 直接讀取你的 Google 試算表後，可將每週或每月的洞察寫回 <code>ai_insights</code> 工作表並顯示於此。</p>
        </div>`;
      return;
    }

    container.innerHTML = `<div class="simple-list">
      ${state.insights.map((ins) => `
        <article class="insight-card">
          <div class="insight-period">${escapeHtml(ins.period_label || ins.period_type || '')}</div>
          <h3 class="insight-title">${escapeHtml(ins.title || '生活指引')}</h3>
          ${ins.summary ? `<p class="insight-summary">${escapeHtml(ins.summary)}</p>` : ''}
          ${ins.action_items ? `<p class="insight-actions">${escapeHtml(ins.action_items)}</p>` : ''}
          ${ins.mood_trend ? `<div class="insight-mood">${escapeHtml(ins.mood_trend)}</div>` : ''}
        </article>
      `).join('')}
    </div>`;
  }

  function bindFeedEvents(container) {
    container.querySelectorAll('[data-star-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleStar(btn.dataset.starId);
      });
    });

    container.querySelectorAll('[data-photo-ev]').forEach((img) => {
      img.addEventListener('click', (e) => {
        e.stopPropagation();
        const ev = state.events.find((x) => x.id === img.dataset.photoEv);
        if (ev && ev.photos && ev.photos.length) {
          openLightbox(ev.photos, Number(img.dataset.photoIdx || 0));
        }
      });
    });

    container.querySelectorAll('.entry-card').forEach((card) => {
      card.addEventListener('click', () => openEditor(card.dataset.evId));
    });
  }

  // ========================================================================
  // CRUD Actions
  // ========================================================================

  async function quickSave() {
    const input = $('quickInput');
    const text = input.value.trim();
    if (!text) return;

    const newEv = {
      id: uuid(),
      date: new Date().toISOString(),
      title: '',
      details: text,
      category_id: state.activeCatId || '',
      mood: '',
      tags: '',
      photos: [],
      countdown: false,
      starred: state.tab === 'starred',
      deleted_at: '',
      position: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    state.events.unshift(newEv);
    persistCache();
    input.value = '';
    input.style.height = 'auto';
    renderFeed();
    showToast('已記下');

    if (isConnected()) {
      try {
        const res = await window.MyMomentsAPI.upsertEvent(state.conn, newEv);
        if (res && res.ok && res.event) {
          replaceEventLocal(res.event);
        } else {
          showToast('本機已暫存，稍後再同步');
        }
      } catch (e) {
        showToast('離線已暫存於本機');
      }
    }
  }

  function replaceEventLocal(updated) {
    const idx = state.events.findIndex((e) => e.id === updated.id);
    if (idx >= 0) state.events[idx] = updated;
    else state.events.unshift(updated);
    persistCache();
    renderFeed();
    renderTrashBadge();
  }

  async function toggleStar(id) {
    const ev = state.events.find((x) => x.id === id);
    if (!ev) return;
    ev.starred = !ev.starred;
    ev.updated_at = new Date().toISOString();
    persistCache();
    renderFeed();

    if (isConnected()) {
      try {
        await window.MyMomentsAPI.toggleStar(state.conn, id, ev.starred);
      } catch (e) { /* keep optimistic */ }
    }
  }

  // ========================================================================
  // Editor Sheet
  // ========================================================================

  function openEditor(id) {
    const existing = id ? state.events.find((x) => x.id === id) : null;
    $('editorTitle').textContent = existing ? '編輯筆記' : '新筆記';
    $('editId').value = existing ? existing.id : '';
    $('editTitle').value = existing ? (existing.title || '') : '';
    $('editDetails').value = existing ? (existing.details || '') : ($('quickInput').value.trim() || '');
    $('editDate').value = toDatetimeLocalValue(existing ? existing.date : null);

    // Categories dropdown (with blank "未分類（隨手記）")
    $('editCategory').innerHTML = `<option value="">未分類（隨手記）</option>` +
      state.categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    $('editCategory').value = existing ? (existing.category_id || '') : (state.activeCatId || '');

    state.editorMood = existing ? (existing.mood || '') : '';
    renderMoodChips();

    $('editTags').value = existing ? (existing.tags || '') : '';
    $('editStarred').checked = existing ? !!existing.starred : (state.tab === 'starred');
    $('editCountdown').checked = existing ? !!existing.countdown : (state.tab === 'countdown');
    $('editSyncCalendar').checked = existing ? !!existing.calendar_event_id : false;

    state.editorPhotos = existing && Array.isArray(existing.photos)
      ? existing.photos.map((p) => Object.assign({}, p))
      : [];
    $('gphotoInputRow').classList.add('hidden');
    $('gphotoUrlInput').value = '';
    renderEditorPhotos();

    $('editorFooterActions').classList.toggle('hidden', !existing);
    $('editorModal').classList.remove('hidden');
  }

  function renderMoodChips() {
    $('editMoodChips').innerHTML = MOODS.map((m) =>
      `<button type="button" class="choice-chip${state.editorMood === m ? ' active' : ''}" data-mood="${escapeHtml(m)}">${escapeHtml(m)}</button>`
    ).join('');
    $('editMoodChips').querySelectorAll('.choice-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editorMood = state.editorMood === btn.dataset.mood ? '' : btn.dataset.mood;
        renderMoodChips();
      });
    });
  }

  function renderEditorPhotos() {
    const strip = $('editPhotosPreview');
    strip.innerHTML = state.editorPhotos.map((p, idx) => `
      <div class="preview-item">
        <img src="${escapeHtml(window.MyMomentsImages.getThumbUrl(p))}" alt="附件預覽" />
        <button type="button" class="preview-remove" data-rm-idx="${idx}" aria-label="移除">×</button>
      </div>
    `).join('');
    strip.querySelectorAll('.preview-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editorPhotos.splice(Number(btn.dataset.rmIdx), 1);
        renderEditorPhotos();
      });
    });
  }

  async function saveEditor() {
    const id = $('editId').value || uuid();
    const title = $('editTitle').value.trim();
    const details = $('editDetails').value.trim();
    if (!title && !details && !state.editorPhotos.length) {
      showToast('請至少輸入文字或加入照片');
      return;
    }

    const dtVal = $('editDate').value;
    const isoDate = dtVal ? new Date(dtVal).toISOString() : new Date().toISOString();
    const payload = {
      id,
      date: isoDate,
      title,
      details,
      category_id: $('editCategory').value,
      mood: state.editorMood,
      tags: $('editTags').value.trim(),
      photos: state.editorPhotos,
      countdown: $('editCountdown').checked,
      syncCalendar: state.conn.allowCalendarSync ? $('editSyncCalendar').checked : undefined,
      starred: $('editStarred').checked,
      deleted_at: '',
      updated_at: new Date().toISOString()
    };

    $('btnSaveEditor').disabled = true;
    $('btnSaveEditor').textContent = '儲存中…';

    try {
      if (isConnected()) {
        const res = await window.MyMomentsAPI.upsertEvent(state.conn, payload);
        if (!res || !res.ok) throw new Error((res && res.error) || '儲存失敗');
        replaceEventLocal(res.event);
      } else {
        replaceEventLocal(payload);
      }
      $('quickInput').value = '';
      $('editorModal').classList.add('hidden');
      showToast('已儲存');
    } catch (err) {
      showToast(String(err.message || '儲存失敗'));
    } finally {
      $('btnSaveEditor').disabled = false;
      $('btnSaveEditor').textContent = '儲存';
    }
  }

  async function softDeleteCurrent() {
    const id = $('editId').value;
    if (!id) return;
    const ev = state.events.find((x) => x.id === id);
    if (!ev) return;
    ev.deleted_at = new Date().toISOString();
    persistCache();
    $('editorModal').classList.add('hidden');
    renderFeed();
    renderTrashBadge();
    showToast('已移至回收桶');

    if (isConnected()) {
      try { await window.MyMomentsAPI.softDelete(state.conn, id); } catch (e) { /* ignore */ }
    }
  }

  // ========================================================================
  // Random Stroll (隨手翻閱)
  // ========================================================================

  function openStroll() {
    const pool = state.events.filter((e) => !e.deleted_at);
    if (!pool.length) {
      showToast('還沒有可翻閱的筆記');
      return;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    $('strollBody').innerHTML = renderEntryCardHtml(pick);
    bindFeedEvents($('strollBody'));
    $('strollModal').classList.remove('hidden');
  }

  // ========================================================================
  // Lightbox
  // ========================================================================

  function openLightbox(photos, startIdx) {
    state.lightboxPhotos = photos;
    state.lightboxIndex = startIdx || 0;
    updateLightbox();
    $('lightbox').classList.remove('hidden');
  }

  function updateLightbox() {
    const total = state.lightboxPhotos.length;
    const p = state.lightboxPhotos[state.lightboxIndex];
    if (!p) return;
    $('lightboxImg').src = window.MyMomentsImages.getFullUrl(p);
    $('lightboxCounter').textContent = `${state.lightboxIndex + 1} / ${total}`;
  }

  // ========================================================================
  // Settings / Categories / Trash / ZIP
  // ========================================================================

  function openSettings() {
    $('cfgGasUrl').value = state.conn.gasUrl || '';
    $('cfgToken').value = state.conn.token || '';
    $('connStatus').textContent = isConnected()
      ? `已連線：${state.conn.userName || '雲端空間'}`
      : '尚未連線，目前為本機體驗模式';
    renderLockSettings();
    renderCategoryManage();
    renderTrashList();
    $('settingsModal').classList.remove('hidden');
  }

  function renderLockSettings() {
    const cfg = window.MyMomentsLock.loadConfig();
    document.querySelectorAll('#lockSegmented button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lock === cfg.mode);
    });
    $('pinSetupBox').classList.toggle('hidden', cfg.mode !== 'pin' && !$('pinSetupBox').dataset.pending);
    if (cfg.mode === 'off') $('lockStatus').textContent = '目前未啟用鎖屏';
    else if (cfg.mode === 'pin') $('lockStatus').textContent = `已啟用 ${cfg.pinLength || 4} 碼 PIN 鎖屏`;
    else $('lockStatus').textContent = '已啟用 Face ID / Touch ID 鎖屏';
  }

  function renderCategoryManage() {
    $('categoryManageList').innerHTML = state.categories.map((c) => `
      <div class="manage-row">
        <span class="meta-item"><span class="cat-dot dot-${escapeHtml(c.color || 'slate')}"></span>${escapeHtml(c.name)}</span>
        <button type="button" class="btn-danger-text btn-sm" data-del-cat="${escapeHtml(c.id)}">移除</button>
      </div>
    `).join('');
    $('categoryManageList').querySelectorAll('[data-del-cat]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.delCat;
        state.categories = state.categories.filter((c) => c.id !== id);
        persistCache();
        renderCategoryManage();
        renderAll();
        if (isConnected()) {
          try { await window.MyMomentsAPI.deleteCategory(state.conn, id); } catch (e) { /* ignore */ }
        }
      });
    });
  }

  function renderTrashBadge() {
    const count = state.events.filter((e) => !!e.deleted_at).length;
    const el = $('trashCount');
    if (el) el.textContent = String(count);
  }

  function renderTrashList() {
    const deleted = state.events.filter((e) => !!e.deleted_at);
    $('trashCount').textContent = String(deleted.length);
    if (!deleted.length) {
      $('trashList').innerHTML = '<div class="settings-note">回收桶是空的</div>';
      return;
    }
    $('trashList').innerHTML = deleted.map((ev) => `
      <div class="manage-row">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ev.title || (ev.details || '').slice(0, 24) || '未命名筆記')}</span>
        <span style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="text-btn btn-sm" data-restore="${escapeHtml(ev.id)}">還原</button>
          <button type="button" class="btn-danger-text btn-sm" data-purge="${escapeHtml(ev.id)}">刪除</button>
        </span>
      </div>
    `).join('');

    $('trashList').querySelectorAll('[data-restore]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.restore;
        const ev = state.events.find((x) => x.id === id);
        if (ev) ev.deleted_at = '';
        persistCache();
        renderTrashList();
        renderFeed();
        if (isConnected()) {
          try { await window.MyMomentsAPI.restoreEvent(state.conn, id); } catch (e) { /* ignore */ }
        }
      });
    });

    $('trashList').querySelectorAll('[data-purge]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.purge;
        state.events = state.events.filter((x) => x.id !== id);
        persistCache();
        renderTrashList();
        if (isConnected()) {
          try { await window.MyMomentsAPI.purgeEvent(state.conn, id); } catch (e) { /* ignore */ }
        }
      });
    });
  }

  // ========================================================================
  // Event Wiring
  // ========================================================================

  function wireEvents() {
    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        renderAll();
      });
    });

    // Search
    $('btnToggleSearch').addEventListener('click', () => {
      const bar = $('searchBar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) $('searchInput').focus();
    });
    $('searchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderFeed();
    });
    $('btnClearSearch').addEventListener('click', () => {
      $('searchInput').value = '';
      state.searchQuery = '';
      $('searchBar').classList.add('hidden');
      renderFeed();
    });

    // Header actions
    $('btnRandomStroll').addEventListener('click', openStroll);
    $('btnSyncNow').addEventListener('click', () => {
      if (!isConnected()) { openSettings(); return; }
      syncFromCloud(false);
    });
    $('btnOpenSettings').addEventListener('click', openSettings);
    $('btnOnboardingSettings').addEventListener('click', openSettings);
    $('btnDismissOnboarding').addEventListener('click', () => {
      localStorage.setItem(KEYS.ONBOARD_DISMISSED, '1');
      $('onboardingBanner').classList.add('hidden');
    });

    // Quick Composer
    const qi = $('quickInput');
    qi.addEventListener('input', () => {
      qi.style.height = 'auto';
      qi.style.height = Math.min(120, qi.scrollHeight) + 'px';
    });
    qi.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        quickSave();
      }
    });
    $('quickComposer').addEventListener('submit', (e) => {
      e.preventDefault();
      quickSave();
    });
    $('btnOpenFullComposer').addEventListener('click', () => openEditor(''));

    // Editor
    $('btnCloseEditor').addEventListener('click', () => $('editorModal').classList.add('hidden'));
    $('btnSaveEditor').addEventListener('click', saveEditor);
    $('btnDeleteEvent').addEventListener('click', softDeleteCurrent);

    $('btnAddGPhotoToggle').addEventListener('click', () => {
      $('gphotoInputRow').classList.toggle('hidden');
      if (!$('gphotoInputRow').classList.contains('hidden')) $('gphotoUrlInput').focus();
    });
    $('btnAttachGPhoto').addEventListener('click', async () => {
      const url = $('gphotoUrlInput').value.trim();
      if (!url) return;
      $('btnAttachGPhoto').disabled = true;
      try {
        if (isConnected()) {
          const res = await window.MyMomentsAPI.resolveGPhoto(state.conn, url);
          if (!res || !res.ok) throw new Error((res && res.error) || '解析連結失敗');
          state.editorPhotos.push({
            type: 'gphotos',
            shareUrl: res.shareUrl,
            url: res.url,
            thumbUrl: res.thumbUrl,
            filename: res.filename
          });
        } else {
          state.editorPhotos.push({
            type: 'gphotos',
            shareUrl: url,
            url: url,
            thumbUrl: url,
            filename: 'Google 相簿'
          });
        }
        $('gphotoUrlInput').value = '';
        $('gphotoInputRow').classList.add('hidden');
        renderEditorPhotos();
      } catch (err) {
        showToast(String(err.message || '加入失敗'));
      } finally {
        $('btnAttachGPhoto').disabled = false;
      }
    });

    $('editPhotoFile').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      for (const f of files) {
        try {
          const compressed = await window.MyMomentsImages.compressImageFile(f, 1000, 0.78);
          state.editorPhotos.push(compressed);
        } catch (err) {
          showToast('圖片壓縮失敗：' + f.name);
        }
      }
      e.target.value = '';
      renderEditorPhotos();
    });

    // Random Stroll
    $('btnCloseStroll').addEventListener('click', () => $('strollModal').classList.add('hidden'));
    $('btnNextStroll').addEventListener('click', openStroll);

    // Settings
    $('btnCloseSettings').addEventListener('click', () => $('settingsModal').classList.add('hidden'));
    $('btnSaveConn').addEventListener('click', async () => {
      const gasUrl = $('cfgGasUrl').value.trim();
      const token = $('cfgToken').value.trim();
      if (!gasUrl || !token) {
        $('connStatus').textContent = '請填寫完整的 GAS 網址與 Token';
        return;
      }
      $('connStatus').textContent = '正在測試連線並初始化雲端空間…';
      try {
        const res = await window.MyMomentsAPI.ping({ gasUrl, token });
        if (!res || !res.ok) throw new Error((res && res.error) || '連線失敗');
        state.conn = {
          gasUrl,
          token,
          userName: res.userName || '',
          allowCalendarSync: !!res.allowCalendarSync
        };
        saveJson(KEYS.CONN, state.conn);
        $('connStatus').textContent = `連線成功（${res.userName} · ${res.eventCount} 則筆記）`;
        await syncFromCloud(true);
      } catch (err) {
        $('connStatus').textContent = String(err.message || '連線失敗');
      }
    });

    $('btnDisconnectConn').addEventListener('click', () => {
      state.conn = { gasUrl: '', token: '', userName: '', allowCalendarSync: false };
      saveJson(KEYS.CONN, state.conn);
      $('cfgGasUrl').value = '';
      $('cfgToken').value = '';
      $('connStatus').textContent = '已清除連線（本機快取仍保留）';
      renderAll();
    });

    $('btnCopyShareLink').addEventListener('click', async () => {
      if (!state.conn.gasUrl) {
        $('shareStatus').textContent = '請先完成自己的 GAS 連線設定';
        return;
      }
      const name = $('shareName').value.trim();
      const tok = $('shareToken').value.trim();
      if (!tok) {
        $('shareStatus').textContent = '請填入家人的專屬 Token';
        return;
      }
      const link = buildShareLink(name, tok);
      try {
        await navigator.clipboard.writeText(link);
        $('shareStatus').textContent = '已複製專屬開通連結，直接傳給家人點開即可使用';
      } catch (e) {
        $('shareStatus').textContent = link;
      }
    });

    // Theme & Skins
    document.querySelectorAll('#themeSegmented button').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
    });
    document.querySelectorAll('#skinGrid .skin-card').forEach((btn) => {
      btn.addEventListener('click', () => applySkin({ skin: btn.dataset.skin }));
    });
    document.querySelectorAll('.tint-dot').forEach((dot) => {
      dot.addEventListener('click', () => applySkin({ skin: 'tint', tint: dot.dataset.tint }));
    });
    $('skinTintColor').addEventListener('input', (e) => {
      applySkin({ skin: 'tint', tint: e.target.value });
    });
    $('skinScrimRange').addEventListener('input', (e) => {
      applySkin({ scrim: Number(e.target.value) });
    });
    $('skinPhotoInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const compressed = await window.MyMomentsImages.compressImageFile(file, 1200, 0.72);
        applySkin({ skin: 'photo', photo: compressed.dataUrl });
        showToast('已套用背景照片（僅存於本機）');
      } catch (err) {
        showToast('圖片處理失敗');
      } finally {
        e.target.value = '';
      }
    });
    $('btnClearSkinPhoto').addEventListener('click', () => {
      applySkin({ skin: 'paper', photo: '' });
      showToast('已移除背景照片');
    });

    // Single-Choice Lock
    document.querySelectorAll('#lockSegmented button').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.dataset.lock;
        if (mode === 'off') {
          window.MyMomentsLock.disableLock();
          $('pinSetupBox').dataset.pending = '';
          $('pinSetupBox').classList.add('hidden');
          renderLockSettings();
        } else if (mode === 'pin') {
          $('pinSetupBox').dataset.pending = '1';
          $('pinSetupBox').classList.remove('hidden');
          $('newPinInput').focus();
          $('lockStatus').textContent = '請輸入 4–6 碼數字並按「設定 PIN」';
        } else if (mode === 'webauthn') {
          try {
            await window.MyMomentsLock.enableBiometric(state.conn.userName || 'MyMoments');
            $('pinSetupBox').dataset.pending = '';
            $('pinSetupBox').classList.add('hidden');
            renderLockSettings();
            showToast('已啟用 Face ID / Touch ID');
          } catch (err) {
            $('lockStatus').textContent = String(err.message || '無法啟用生物辨識');
          }
        }
      });
    });

    $('btnSavePin').addEventListener('click', async () => {
      try {
        await window.MyMomentsLock.setPin($('newPinInput').value);
        $('newPinInput').value = '';
        $('pinSetupBox').dataset.pending = '';
        $('pinSetupBox').classList.add('hidden');
        renderLockSettings();
        showToast('PIN 鎖屏已啟用');
      } catch (err) {
        $('lockStatus').textContent = String(err.message || '設定失敗');
      }
    });

    // Lock Keypad & Biometric
    document.querySelectorAll('.pin-key').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.digit !== undefined) handlePinDigit(btn.dataset.digit);
        else if (btn.dataset.action === 'clear') {
          state.pinBuffer = '';
          renderPinDots(window.MyMomentsLock.loadConfig().pinLength || 4);
        } else if (btn.dataset.action === 'backspace') {
          state.pinBuffer = state.pinBuffer.slice(0, -1);
          renderPinDots(window.MyMomentsLock.loadConfig().pinLength || 4);
        }
      });
    });
    $('btnBioUnlock').addEventListener('click', () => triggerBioUnlock({ auto: false }));

    // Add Category
    $('btnAddCategory').addEventListener('click', async () => {
      const name = $('newCatName').value.trim();
      if (!name) return;
      const palette = ['sage', 'amber', 'slate'];
      const newCat = {
        id: 'cat_' + Date.now().toString(36),
        name,
        symbol: 'dot',
        color: palette[state.categories.length % palette.length],
        position: state.categories.length + 1
      };
      state.categories.push(newCat);
      $('newCatName').value = '';
      persistCache();
      renderCategoryManage();
      renderAll();
      if (isConnected()) {
        try { await window.MyMomentsAPI.upsertCategory(state.conn, newCat); } catch (e) { /* ignore */ }
      }
    });

    // Data Backup Export / Import (JSON)
    $('btnExportJson').addEventListener('click', () => {
      const payload = {
        app: 'MyMoments',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        ownerName: state.conn.userName || 'local',
        categories: state.categories,
        events: state.events,
        ai_insights: state.insights
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const day = new Date().toISOString().slice(0, 10);
      const safeOwner = (state.conn.userName || 'local').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '') || 'local';
      a.href = url;
      a.download = `MyMoments_${safeOwner}_${day}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('backupStatus').textContent = `已匯出 ${state.events.length} 則筆記、${state.categories.length} 個分類、${state.insights.length} 則 AI 指引`;
    });

    $('importJsonInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      $('backupStatus').textContent = '正在讀取備份檔…';
      $('importPreviewBox').classList.add('hidden');
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        const cats = Array.isArray(data.categories) ? data.categories : [];
        const events = Array.isArray(data.events) ? data.events : (Array.isArray(data) ? data : []);
        const insights = Array.isArray(data.ai_insights) ? data.ai_insights : [];
        if (!events.length && !cats.length && !insights.length) {
          throw new Error('找不到可匯入的筆記、分類或 AI 指引資料');
        }
        state.importPkg = { categories: cats, events, insights };
        $('importPreviewBox').innerHTML = `
          <div>偵測到 <strong>${events.length}</strong> 則筆記、<strong>${cats.length}</strong> 個分類、<strong>${insights.length}</strong> 則 AI 指引。</div>
          <button id="btnStartJsonImport" type="button" class="btn-primary btn-sm">確認匯入並合併</button>
        `;
        $('importPreviewBox').classList.remove('hidden');
        $('backupStatus').textContent = '';

        $('btnStartJsonImport').addEventListener('click', async () => {
          $('btnStartJsonImport').disabled = true;
          const pkg = state.importPkg;
          // 1. Merge into local state immediately (idempotent by id)
          const catMap = {};
          state.categories.forEach((c) => { catMap[c.id] = c; });
          pkg.categories.forEach((c) => { if (c && c.id) catMap[c.id] = c; });
          state.categories = Object.values(catMap);

          const evMap = {};
          state.events.forEach((ev) => { evMap[ev.id] = ev; });
          pkg.events.forEach((ev) => { if (ev && ev.id) evMap[ev.id] = ev; });
          state.events = Object.values(evMap);

          const insMap = {};
          state.insights.forEach((i) => { insMap[i.id] = i; });
          pkg.insights.forEach((i) => { if (i && i.id) insMap[i.id] = i; });
          state.insights = Object.values(insMap);

          persistCache();
          renderAll();

          // 2. If connected, push in batches of 8 to GAS
          if (isConnected()) {
            const batchSize = 8;
            let done = 0;
            let failed = 0;
            const total = pkg.events.length;
            if (total === 0 && pkg.categories.length) {
              const res = await window.MyMomentsAPI.batchImport(state.conn, pkg.categories, []);
              $('backupStatus').textContent = res && res.ok ? '分類匯入完成' : '雲端匯入失敗，已先保留於本機';
            } else {
              for (let i = 0; i < total; i += batchSize) {
                const slice = pkg.events.slice(i, i + batchSize);
                try {
                  const res = await window.MyMomentsAPI.batchImport(
                    state.conn,
                    i === 0 ? pkg.categories : [],
                    slice
                  );
                  if (res && res.ok) {
                    done += res.successCount || 0;
                    failed += slice.length - (res.successCount || 0);
                  } else {
                    failed += slice.length;
                  }
                } catch (err) {
                  failed += slice.length;
                }
                $('backupStatus').textContent = `雲端同步中：${Math.min(total, i + batchSize)} / ${total}（成功 ${done}，失敗 ${failed}）`;
              }
              await syncFromCloud(true);
              $('backupStatus').textContent = `匯入完成：成功 ${done} 筆，失敗 ${failed} 筆`;
            }
          } else {
            $('backupStatus').textContent = `已匯入至本機：${pkg.events.length} 則筆記（連線雲端後可同步）`;
          }
          $('importPreviewBox').classList.add('hidden');
          state.importPkg = null;
        });
      } catch (err) {
        $('backupStatus').textContent = String(err.message || 'JSON 格式解析失敗');
      } finally {
        e.target.value = '';
      }
    });

    // Lightbox
    $('btnCloseLightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'));
    $('btnLightboxPrev').addEventListener('click', () => {
      state.lightboxIndex = (state.lightboxIndex - 1 + state.lightboxPhotos.length) % state.lightboxPhotos.length;
      updateLightbox();
    });
    $('btnLightboxNext').addEventListener('click', () => {
      state.lightboxIndex = (state.lightboxIndex + 1) % state.lightboxPhotos.length;
      updateLightbox();
    });

    // Background auto-lock after 30s + check for app update
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        state.lastHiddenAt = Date.now();
      } else {
        if (state.lastHiddenAt && Date.now() - state.lastHiddenAt > 30000) {
          showLockIfNeeded(true);
        }
        checkForAppUpdate(false);
      }
    });

    // Update buttons
    $('btnApplyUpdate').addEventListener('click', applyAppUpdate);
    $('btnCheckUpdate').addEventListener('click', () => checkForAppUpdate(true));
  }

  // ========================================================================
  // In-App Update Detection & One-Tap Refresh
  // ========================================================================

  async function checkForAppUpdate(manual) {
    const statusEl = $('updateStatus');
    if (manual && statusEl) statusEl.textContent = '正在檢查更新…';
    try {
      const resp = await fetch(`./sw.js?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error('無法檢查更新');
      const swText = await resp.text();
      const m = swText.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
      const remoteCache = m ? m[1] : '';
      const hasUpdate = !!remoteCache && remoteCache !== APP_CACHE_VERSION;

      $('updateBanner').classList.toggle('hidden', !hasUpdate);
      if (manual && statusEl) {
        statusEl.textContent = hasUpdate
          ? `發現新版本（${remoteCache}），點上方「立即更新」即可套用。`
          : `目前已是最新版本（v${APP_VERSION}）`;
      }
      if (hasUpdate && manual) {
        $('settingsModal').classList.add('hidden');
      }
      return hasUpdate;
    } catch (e) {
      if (manual && statusEl) statusEl.textContent = '檢查失敗，請確認網路連線。';
      return false;
    }
  }

  async function applyAppUpdate() {
    const btn = $('btnApplyUpdate');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '更新中…';
    }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
    } catch (e) { /* proceed to reload */ }
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('v', String(Date.now()));
    window.location.replace(nextUrl.toString());
  }

  // ========================================================================
  // Boot
  // ========================================================================

  function init() {
    // 若先前點擊「立即更新」帶有暫時 ?v= 參數，清掉保持網址乾淨
    if (window.location.search.includes('v=')) {
      const clean = new URL(window.location.href);
      clean.searchParams.delete('v');
      history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
    }

    const verEl = $('appVersionText');
    if (verEl) verEl.textContent = `目前版本：v${APP_VERSION}`;

    applyTheme();
    applySkin();
    consumeSetupHash();
    loadCache();
    wireEvents();
    renderAll();

    const locked = showLockIfNeeded(true);
    if (!locked && isConnected()) {
      syncFromCloud(true);
    } else if (locked && isConnected()) {
      syncFromCloud(true);
    }

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              $('updateBanner').classList.remove('hidden');
            }
          });
        });
      }).catch(() => { /* ignore */ });
    }

    // 啟動後靜默檢查一次是否有新版
    checkForAppUpdate(false);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
