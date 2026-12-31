/**
 * ============================================================================
 * MyMoments — All-in-One 極簡筆記本 Google Apps Script 多空間後端 API
 * ============================================================================
 * 核心設計：
 *   1. 零門檻家人多空間隔離：依 token 嚴格路由至對應的獨立試算表與照片資料夾，
 *      每位家人彼此完全無法存取對方資料；亦向下相容單人 SECRET_TOKEN。
 *   2. 自動初始化 4 張工作表：events、categories、ai_insights、meta，
 *      並自動預寫 Stillline 經典 3 分類（生活、感悟、工作）。
 *   3. 雙軌照片策略：
 *      - Google 相簿分享連結（resolve_gphoto）：零重複儲存、不佔 Drive 空間
 *      - 輕量縮圖直傳（uploadPhotoToDrive）：存放於專屬 Photos 資料夾加速載圖
 *   4. 選配倒數日同步 Google「家庭」日曆（僅對 allowCalendarSync: true 開啟）。
 *   5. 支援 iPhone 捷徑 3 秒速記（action: "quick_add"）與舊 Stillline ZIP 分批匯入。
 * ============================================================================
 */

const GAS_VERSION = '1.0.0';

// ★★★ 請修改以下設定（切勿將真實 Token 提交到公開 GitHub 儲存庫） ★★★
const CONFIG = {
  // 預設父資料夾 ID（若留空則建於 My Drive 根目錄；Johnson 預設使用「02_旅遊與生活」）
  DEFAULT_PARENT_FOLDER_ID: '1HYfn3TtXDzb_QT34mRmEJ4V6BCfth1qI',

  // 預設 Google 日曆名稱（僅在 allowCalendarSync: true 時讀寫）
  DEFAULT_CALENDAR_NAME: '家庭',

  // 圖片解析快取時間（秒）
  CACHE_SECONDS: 21600,

  // 單次 batch_import 上限筆數（避免逾時）
  MAX_BATCH_IMPORT: 8,

  // ★ 家人多空間設定：新增一位家人只需多複製一個區塊、換上新的亂數 token 即可 ★
  USERS: [
    {
      id: 'johnson',
      name: 'Johnson',
      token: 'CHANGE_ME_JOHNSON_RANDOM_TOKEN',
      sheetId: '',            // 留空則首次連線自動建立並記錄於 ScriptProperties
      parentFolderId: '1HYfn3TtXDzb_QT34mRmEJ4V6BCfth1qI',
      photosFolderId: '',     // 留空則自動建立 MyMoments_Johnson_Photos
      allowCalendarSync: true,
      calendarName: '家庭'
    }
    // 家人範例（移除註解並換上至少 12 碼亂數 token 即可啟用）：
    // ,{
    //   id: 'family_1',
    //   name: '太太',
    //   token: 'CHANGE_ME_FAMILY1_RANDOM_TOKEN',
    //   sheetId: '',
    //   parentFolderId: '1HYfn3TtXDzb_QT34mRmEJ4V6BCfth1qI',
    //   photosFolderId: '',
    //   allowCalendarSync: false,
    //   calendarName: ''
    // }
  ],

  // 向下相容單人模式（若 USERS 內無對應 token 則檢查此處）
  SECRET_TOKEN: ''
};

// 四張工作表欄位定義（單一真相來源）
const SHEETS = {
  events: [
    'id', 'date', 'title', 'details', 'category_id',
    'mood', 'tags', 'photos_json', 'photo_filename',
    'countdown', 'calendar_event_id', 'starred',
    'deleted_at', 'position', 'schema_version',
    'created_at', 'updated_at'
  ],
  categories: [
    'id', 'name', 'symbol', 'color',
    'position', 'schema_version', 'updated_at'
  ],
  ai_insights: [
    'id', 'period_type', 'period_label', 'title',
    'summary', 'action_items', 'mood_trend',
    'source_event_ids', 'created_at'
  ],
  meta: ['key', 'value', 'updated_at']
};

const DEFAULT_CATEGORIES = [
  { id: 'cat_life', name: '生活', symbol: 'leaf', color: 'sage', position: 1 },
  { id: 'cat_thought', name: '感悟', symbol: 'sparkles', color: 'amber', position: 2 },
  { id: 'cat_work', name: '工作', symbol: 'briefcase', color: 'slate', position: 3 }
];

// ============================================================================
// HTTP 進入點
// ============================================================================

function doGet(e) {
  const params = (e && e.parameter) || {};
  const user = resolveUser(String(params.token || '').trim());
  if (!user) {
    return jsonResponse({ ok: false, error: 'Token 驗證失敗或尚未於 Code.gs 設定有效密鑰。' });
  }

  const action = String(params.action || 'ping').trim();
  try {
    if (action === 'ping') {
      const ws = ensureWorkspace(user);
      const events = readSheetObjects(ws.sheets.events, SHEETS.events);
      const categories = readSheetObjects(ws.sheets.categories, SHEETS.categories);
      const insights = readSheetObjects(ws.sheets.ai_insights, SHEETS.ai_insights);
      const cal = user.allowCalendarSync ? resolveCalendar(user.calendarName) : null;
      return jsonResponse({
        ok: true,
        gasVersion: GAS_VERSION,
        userId: user.id,
        userName: user.name,
        allowCalendarSync: !!user.allowCalendarSync,
        calendarFound: !!cal,
        calendarName: cal ? cal.getName() : '',
        sheetId: ws.sheetId,
        photosFolderId: ws.photosFolderId,
        eventCount: events.filter(function(r) { return !r.deleted_at; }).length,
        trashCount: events.filter(function(r) { return !!r.deleted_at; }).length,
        categoryCount: categories.length,
        insightCount: insights.length,
        serverTime: new Date().toISOString()
      });
    }

    if (action === 'bootstrap') {
      const ws = ensureWorkspace(user);
      const events = readSheetObjects(ws.sheets.events, SHEETS.events).map(normalizeEventOut);
      const categories = readSheetObjects(ws.sheets.categories, SHEETS.categories).map(normalizeCategoryOut);
      const insights = readSheetObjects(ws.sheets.ai_insights, SHEETS.ai_insights);
      const metaRows = readSheetObjects(ws.sheets.meta, SHEETS.meta);
      const meta = {};
      metaRows.forEach(function(m) { meta[m.key] = m.value; });

      return jsonResponse({
        ok: true,
        gasVersion: GAS_VERSION,
        user: {
          id: user.id,
          name: user.name,
          allowCalendarSync: !!user.allowCalendarSync
        },
        categories: categories.sort(function(a, b) { return (a.position || 0) - (b.position || 0); }),
        events: events,
        ai_insights: insights.sort(function(a, b) {
          return String(b.created_at || '').localeCompare(String(a.created_at || ''));
        }),
        meta: meta,
        serverTime: new Date().toISOString()
      });
    }

    if (action === 'resolve_gphoto') {
      const url = String(params.url || '').trim();
      return jsonResponse(resolveGooglePhotoUrl(url));
    }

    return jsonResponse({ ok: false, error: '不支援的 GET action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  let body = {};
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    body = JSON.parse(raw);
  } catch (parseErr) {
    return jsonResponse({ ok: false, error: '無效的 JSON 請求內容' });
  }

  const token = String(body.token || (e && e.parameter && e.parameter.token) || '').trim();
  const user = resolveUser(token);
  if (!user) {
    return jsonResponse({ ok: false, error: 'Token 驗證失敗或尚未於 Code.gs 設定有效密鑰。' });
  }

  const action = String(body.action || '').trim();
  const lock = LockService.getScriptLock();
  const needsLock = action !== 'resolve_gphoto';

  try {
    if (needsLock) {
      lock.waitLock(25000);
    }

    if (action === 'resolve_gphoto') {
      return jsonResponse(resolveGooglePhotoUrl(String(body.url || '').trim()));
    }

    const ws = ensureWorkspace(user);

    if (action === 'upsert_event') {
      const event = upsertSingleEvent(user, ws, body.event || body);
      touchMeta(ws.sheets.meta, 'last_updated_at', new Date().toISOString());
      return jsonResponse({ ok: true, event: event });
    }

    if (action === 'quick_add') {
      const event = handleQuickAdd(user, ws, body);
      touchMeta(ws.sheets.meta, 'last_updated_at', new Date().toISOString());
      return jsonResponse({
        ok: true,
        event: event,
        message: '已寫入 MyMoments（' + (event.title || (event.details || '').slice(0, 20)) + '）'
      });
    }

    if (action === 'toggle_star') {
      const updated = patchEventFields(ws.sheets.events, String(body.id || ''), {
        starred: !!body.starred,
        updated_at: new Date().toISOString()
      });
      if (!updated) return jsonResponse({ ok: false, error: '找不到指定的筆記' });
      return jsonResponse({ ok: true, event: normalizeEventOut(updated) });
    }

    if (action === 'soft_delete') {
      const now = new Date().toISOString();
      const updated = patchEventFields(ws.sheets.events, String(body.id || ''), {
        deleted_at: now,
        updated_at: now
      });
      if (!updated) return jsonResponse({ ok: false, error: '找不到指定的筆記' });
      return jsonResponse({ ok: true, event: normalizeEventOut(updated) });
    }

    if (action === 'restore_event') {
      const updated = patchEventFields(ws.sheets.events, String(body.id || ''), {
        deleted_at: '',
        updated_at: new Date().toISOString()
      });
      if (!updated) return jsonResponse({ ok: false, error: '找不到指定的筆記' });
      return jsonResponse({ ok: true, event: normalizeEventOut(updated) });
    }

    if (action === 'purge_event') {
      const res = purgeEventById(user, ws, String(body.id || ''));
      if (!res.ok) return jsonResponse(res);
      touchMeta(ws.sheets.meta, 'last_updated_at', new Date().toISOString());
      return jsonResponse(res);
    }

    if (action === 'upsert_category') {
      const cat = upsertSingleCategory(ws.sheets.categories, body.category || body);
      touchMeta(ws.sheets.meta, 'last_updated_at', new Date().toISOString());
      return jsonResponse({ ok: true, category: normalizeCategoryOut(cat) });
    }

    if (action === 'delete_category') {
      const delOk = deleteRowById(ws.sheets.categories, SHEETS.categories, String(body.id || ''));
      return jsonResponse({ ok: delOk });
    }

    if (action === 'save_insight') {
      const insight = appendInsight(ws.sheets.ai_insights, body.insight || body);
      return jsonResponse({ ok: true, insight: insight });
    }

    if (action === 'batch_import') {
      const res = handleBatchImport(user, ws, body);
      touchMeta(ws.sheets.meta, 'last_updated_at', new Date().toISOString());
      return jsonResponse(res);
    }

    return jsonResponse({ ok: false, error: '不支援的 POST action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    if (needsLock) {
      try { lock.releaseLock(); } catch (le) { /* ignore */ }
    }
  }
}

// ============================================================================
// 身分驗證與獨立空間自動初始化
// ============================================================================

function isPlaceholderToken(t) {
  return !t || t.indexOf('CHANGE_ME') === 0 || t.length < 8;
}

function resolveUser(token) {
  if (isPlaceholderToken(token)) return null;

  if (Array.isArray(CONFIG.USERS)) {
    for (let i = 0; i < CONFIG.USERS.length; i++) {
      const u = CONFIG.USERS[i];
      if (!u || isPlaceholderToken(u.token)) continue;
      if (safeEquals(token, u.token)) {
        return {
          id: String(u.id || ('user_' + i)),
          name: String(u.name || '使用者'),
          sheetId: String(u.sheetId || '').trim(),
          parentFolderId: String(u.parentFolderId || CONFIG.DEFAULT_PARENT_FOLDER_ID || '').trim(),
          photosFolderId: String(u.photosFolderId || '').trim(),
          allowCalendarSync: !!u.allowCalendarSync,
          calendarName: String(u.calendarName || CONFIG.DEFAULT_CALENDAR_NAME || '家庭').trim()
        };
      }
    }
  }

  // 向下相容單人設定
  if (!isPlaceholderToken(CONFIG.SECRET_TOKEN) && safeEquals(token, CONFIG.SECRET_TOKEN)) {
    return {
      id: 'default',
      name: 'MyMoments',
      sheetId: '',
      parentFolderId: String(CONFIG.DEFAULT_PARENT_FOLDER_ID || '').trim(),
      photosFolderId: '',
      allowCalendarSync: true,
      calendarName: String(CONFIG.DEFAULT_CALENDAR_NAME || '家庭').trim()
    };
  }

  return null;
}

function safeEquals(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function ensureWorkspace(user) {
  const props = PropertiesService.getScriptProperties();
  const sheetPropKey = 'MM_SHEET_' + user.id;
  const folderPropKey = 'MM_PHOTOS_' + user.id;

  let parentFolder = null;
  if (user.parentFolderId) {
    try {
      parentFolder = DriveApp.getFolderById(user.parentFolderId);
    } catch (e) {
      parentFolder = null;
    }
  }

  // 1. 取得或建立專屬照片資料夾
  let photosFolderId = user.photosFolderId || props.getProperty(folderPropKey) || '';
  let photosFolder = null;
  if (photosFolderId) {
    try { photosFolder = DriveApp.getFolderById(photosFolderId); } catch (e) { photosFolder = null; }
  }
  if (!photosFolder) {
    const folderName = 'MyMoments_' + safeName(user.name) + '_Photos';
    photosFolder = parentFolder
      ? findOrCreateFolder(parentFolder, folderName)
      : findOrCreateRootFolder(folderName);
    photosFolderId = photosFolder.getId();
    props.setProperty(folderPropKey, photosFolderId);
  }

  // 2. 取得或建立專屬 Google 試算表
  let sheetId = user.sheetId || props.getProperty(sheetPropKey) || '';
  let ss = null;
  if (sheetId) {
    try { ss = SpreadsheetApp.openById(sheetId); } catch (e) { ss = null; }
  }
  if (!ss) {
    const dbName = 'MyMoments_' + safeName(user.name) + '_DB';
    ss = SpreadsheetApp.create(dbName);
    sheetId = ss.getId();
    if (parentFolder) {
      try {
        const dbFile = DriveApp.getFileById(sheetId);
        dbFile.moveTo(parentFolder);
      } catch (me) { /* ignore move failure */ }
    }
    props.setProperty(sheetPropKey, sheetId);
  }

  // 3. 確保 4 張工作表與標題列完整
  const sheets = {};
  Object.keys(SHEETS).forEach(function(sheetName) {
    let sh = ss.getSheetByName(sheetName);
    if (!sh) {
      sh = ss.insertSheet(sheetName);
    }
    const headers = SHEETS[sheetName];
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    }
    sheets[sheetName] = sh;
  });

  // 移除預設空白工作表（若已建立其他表）
  const defaultSheet = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 4) {
    try { ss.deleteSheet(defaultSheet); } catch (de) { /* ignore */ }
  }

  // 4. 若 categories 空白則預寫預設 3 分類（生活、感悟、工作）
  if (sheets.categories.getLastRow() <= 1) {
    const now = new Date().toISOString();
    const rows = DEFAULT_CATEGORIES.map(function(c) {
      return [c.id, c.name, c.symbol, c.color, c.position, 1, now];
    });
    sheets.categories.getRange(2, 1, rows.length, SHEETS.categories.length).setValues(rows);
  }

  // 5. 初始化 meta
  if (sheets.meta.getLastRow() <= 1) {
    const now = new Date().toISOString();
    touchMeta(sheets.meta, 'schema_version', '1');
    touchMeta(sheets.meta, 'owner_name', user.name);
    touchMeta(sheets.meta, 'photos_folder_id', photosFolderId);
    touchMeta(sheets.meta, 'db_created_at', now);
  }

  return {
    ss: ss,
    sheetId: sheetId,
    photosFolder: photosFolder,
    photosFolderId: photosFolderId,
    sheets: sheets
  };
}

function findOrCreateFolder(parent, name) {
  const it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent.createFolder(name);
}

function findOrCreateRootFolder(name) {
  const it = DriveApp.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(name);
}

function safeName(name) {
  return String(name || 'User').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '').slice(0, 24) || 'User';
}

// ============================================================================
// 事件 CRUD 與雙軌照片處理
// ============================================================================

function upsertSingleEvent(user, ws, input) {
  const now = new Date().toISOString();
  const id = String(input.id || generateUuid()).trim();
  const existing = findRowById(ws.sheets.events, SHEETS.events, id);

  // 處理照片陣列（保留既有 + 上傳新 base64 壓縮圖 + Google 相簿連結）
  const finalPhotos = [];
  const incomingPhotos = Array.isArray(input.photos) ? input.photos : parseJsonArray(input.photos_json);

  for (let i = 0; i < incomingPhotos.length; i++) {
    const p = incomingPhotos[i];
    if (!p) continue;
    if (p.type === 'gphotos' && (p.url || p.thumbUrl || p.shareUrl)) {
      let resolvedUrl = p.url || p.thumbUrl || '';
      if (!resolvedUrl && p.shareUrl) {
        const res = resolveGooglePhotoUrl(p.shareUrl);
        if (res.ok) resolvedUrl = res.url;
      }
      finalPhotos.push({
        type: 'gphotos',
        shareUrl: String(p.shareUrl || '').trim(),
        url: String(resolvedUrl).trim(),
        thumbUrl: String(p.thumbUrl || resolvedUrl).trim(),
        filename: String(p.filename || 'Google 相簿').trim()
      });
    } else if (p.dataUrl || p.base64) {
      const uploaded = uploadPhotoToDrive(
        ws.photosFolder,
        p.filename || ('moment_' + Date.now() + '_' + i + '.jpg'),
        p.dataUrl || p.base64,
        p.mimeType || 'image/jpeg'
      );
      finalPhotos.push(uploaded);
    } else if (p.driveFileId) {
      finalPhotos.push({
        type: 'drive',
        driveFileId: String(p.driveFileId),
        url: String(p.url || ('https://lh3.googleusercontent.com/d/' + p.driveFileId + '=w1600')),
        thumbUrl: String(p.thumbUrl || ('https://lh3.googleusercontent.com/d/' + p.driveFileId + '=w600')),
        filename: String(p.filename || 'photo.jpg'),
        width: Number(p.width || 0),
        height: Number(p.height || 0)
      });
    }
  }

  const title = String(input.title || '').trim();
  const details = String(input.details || input.text || '').trim();
  const dateStr = String(input.date || (existing ? existing.data.date : now)).trim();
  const categoryId = String(input.category_id || '').trim();
  const mood = String(input.mood || '').trim();
  const tags = String(input.tags || '').trim();
  const countdown = toBool(input.countdown);
  const starred = toBool(input.starred);
  const deletedAt = String(input.deleted_at || (existing ? existing.data.deleted_at : '') || '').trim();
  const position = input.position !== undefined && input.position !== '' ? Number(input.position) : (existing ? Number(existing.data.position || 0) : 0);
  const firstFilename = finalPhotos.length ? (finalPhotos[0].filename || (finalPhotos[0].type === 'gphotos' ? 'gphotos' : '')) : String(input.photo_filename || '');

  // 選配 Google「家庭」日曆同步
  let calendarEventId = existing ? String(existing.data.calendar_event_id || '') : String(input.calendar_event_id || '');
  if (user.allowCalendarSync && input.syncCalendar !== undefined) {
    calendarEventId = syncCountdownToCalendar(user, {
      calendarEventId: calendarEventId,
      enabled: !!input.syncCalendar && countdown && !deletedAt,
      title: title || details.slice(0, 40) || 'MyMoments 倒數日',
      description: details,
      dateStr: dateStr
    });
  }

  const record = {
    id: id,
    date: dateStr,
    title: title,
    details: details,
    category_id: categoryId,
    mood: mood,
    tags: tags,
    photos_json: JSON.stringify(finalPhotos),
    photo_filename: firstFilename,
    countdown: countdown,
    calendar_event_id: calendarEventId,
    starred: starred,
    deleted_at: deletedAt,
    position: isNaN(position) ? 0 : position,
    schema_version: 1,
    created_at: existing ? String(existing.data.created_at || now) : now,
    updated_at: now
  };

  writeObjectRow(ws.sheets.events, SHEETS.events, record, existing ? existing.rowIndex : -1);
  return normalizeEventOut(record);
}

function handleQuickAdd(user, ws, body) {
  const categories = readSheetObjects(ws.sheets.categories, SHEETS.categories);
  let categoryId = String(body.category_id || '').trim();
  if (!categoryId && body.categoryName) {
    const match = categories.find(function(c) {
      return String(c.name || '').trim() === String(body.categoryName || '').trim();
    });
    if (match) categoryId = match.id;
  }

  const photos = [];
  if (body.gphotoUrl) {
    photos.push({ type: 'gphotos', shareUrl: String(body.gphotoUrl).trim() });
  }
  if (body.photoBase64) {
    photos.push({
      type: 'drive',
      filename: String(body.photoFilename || ('shortcut_' + Date.now() + '.jpg')),
      base64: String(body.photoBase64),
      mimeType: String(body.photoMimeType || 'image/jpeg')
    });
  }

  return upsertSingleEvent(user, ws, {
    date: body.date || new Date().toISOString(),
    title: String(body.title || '').trim(),
    details: String(body.details || body.text || '').trim(),
    category_id: categoryId,
    mood: String(body.mood || '').trim(),
    tags: String(body.tags || '').trim(),
    countdown: !!body.countdown,
    syncCalendar: body.syncCalendar,
    photos: photos
  });
}

function handleBatchImport(user, ws, body) {
  const items = Array.isArray(body.events) ? body.events.slice(0, CONFIG.MAX_BATCH_IMPORT) : [];
  const cats = Array.isArray(body.categories) ? body.categories : [];
  let catUpserted = 0;

  cats.forEach(function(c) {
    if (!c || (!c.id && !c.name)) return;
    upsertSingleCategory(ws.sheets.categories, c);
    catUpserted++;
  });

  const results = [];
  items.forEach(function(item) {
    try {
      const ev = upsertSingleEvent(user, ws, item);
      results.push({ id: ev.id, ok: true });
    } catch (err) {
      results.push({ id: String(item.id || ''), ok: false, error: String(err.message || err) });
    }
  });

  return {
    ok: true,
    categoriesUpserted: catUpserted,
    results: results,
    successCount: results.filter(function(r) { return r.ok; }).length
  };
}

function uploadPhotoToDrive(folder, filename, dataUrlOrBase64, mimeType) {
  let cleanBase64 = String(dataUrlOrBase64 || '');
  let detectedMime = mimeType || 'image/jpeg';
  const match = cleanBase64.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    detectedMime = match[1];
    cleanBase64 = match[2];
  }
  const bytes = Utilities.base64Decode(cleanBase64);
  const blob = Utilities.newBlob(bytes, detectedMime, String(filename || 'moment.jpg'));
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const fid = file.getId();
  return {
    type: 'drive',
    driveFileId: fid,
    url: 'https://lh3.googleusercontent.com/d/' + fid + '=w1600',
    thumbUrl: 'https://lh3.googleusercontent.com/d/' + fid + '=w600',
    filename: file.getName()
  };
}

function purgeEventById(user, ws, id) {
  if (!id) return { ok: false, error: '缺少事件 ID' };
  const found = findRowById(ws.sheets.events, SHEETS.events, id);
  if (!found) return { ok: false, error: '找不到指定的筆記' };

  // 移除 Drive 輕量縮圖檔（移至垃圾桶）
  const photos = parseJsonArray(found.data.photos_json);
  photos.forEach(function(p) {
    if (p && p.driveFileId) {
      try { DriveApp.getFileById(p.driveFileId).setTrashed(true); } catch (e) { /* ignore */ }
    }
  });

  // 移除關聯行事曆事件
  if (user.allowCalendarSync && found.data.calendar_event_id) {
    try {
      const cal = resolveCalendar(user.calendarName);
      if (cal) {
        const ce = cal.getEventById(found.data.calendar_event_id);
        if (ce) ce.deleteEvent();
      }
    } catch (ceErr) { /* ignore */ }
  }

  ws.sheets.events.deleteRow(found.rowIndex);
  return { ok: true, id: id };
}

// ============================================================================
// Google 相簿分享連結解析（零重複儲存）
// ============================================================================

function resolveGooglePhotoUrl(sharedUrl) {
  const cleanUrl = String(sharedUrl || '').trim();
  if (!cleanUrl || !/^https:\/\/(photos\.app\.goo\.gl|photos\.google\.com)\//.test(cleanUrl)) {
    return { ok: false, error: '請貼上有效的 Google 相簿分享連結（https://photos.app.goo.gl/...）' };
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = 'gp_' + Utilities.base64EncodeWebSafe(cleanUrl).slice(0, 60);
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* ignore */ }
  }

  try {
    const resp = UrlFetchApp.fetch(cleanUrl, {
      muteHttpExceptions: true,
      followRedirects: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8'
      }
    });
    if (resp.getResponseCode() !== 200) {
      return { ok: false, error: '無法讀取該連結（HTTP ' + resp.getResponseCode() + '）' };
    }
    const html = resp.getContentText('UTF-8');

    // 優先擷取 og:image（單張分享連結最穩定）
    let imgUrl = '';
    const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (ogMatch && ogMatch[1]) {
      imgUrl = decodeHtmlEntities(ogMatch[1]);
    }

    // 備援擷取內嵌 lh3.googleusercontent.com/pw/
    if (!imgUrl) {
      const pwMatch = html.match(/https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9\-_]+/);
      if (pwMatch && pwMatch[0]) {
        imgUrl = pwMatch[0];
      }
    }

    if (!imgUrl) {
      return { ok: false, error: '找不到圖片，請確認 Google 相簿已開啟「分享連結」' };
    }

    // 統一去掉尾端舊尺寸參數後再組裝縮圖與高畫質網址
    const baseImgUrl = imgUrl.replace(/=[whs]\d+[^"'\s]*$/, '');
    const titleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    const result = {
      ok: true,
      shareUrl: cleanUrl,
      url: baseImgUrl + '=w1600',
      thumbUrl: baseImgUrl + '=w600',
      filename: titleMatch && titleMatch[1] ? decodeHtmlEntities(titleMatch[1]).slice(0, 60) : 'Google 相簿'
    };

    cache.put(cacheKey, JSON.stringify(result), CONFIG.CACHE_SECONDS);
    return result;
  } catch (err) {
    return { ok: false, error: '解析 Google 相簿連結失敗：' + String(err.message || err) };
  }
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// ============================================================================
// Google「家庭」行事曆倒數同步
// ============================================================================

function resolveCalendar(name) {
  const target = String(name || '家庭').trim();
  const cals = CalendarApp.getCalendarsByName(target);
  return cals && cals.length ? cals[0] : null;
}

function syncCountdownToCalendar(user, opts) {
  const cal = resolveCalendar(user.calendarName);
  if (!cal) return opts.calendarEventId || '';

  let existingEv = null;
  if (opts.calendarEventId) {
    try { existingEv = cal.getEventById(opts.calendarEventId); } catch (e) { existingEv = null; }
  }

  if (!opts.enabled) {
    if (existingEv) {
      try { existingEv.deleteEvent(); } catch (e) { /* ignore */ }
    }
    return '';
  }

  const parsedDate = parseDateOnly(opts.dateStr);
  if (!parsedDate) return opts.calendarEventId || '';

  const eventTitle = '[MyMoments] ' + opts.title;
  const desc = (opts.description ? opts.description + '\n\n' : '') + '由 MyMoments 倒數日同步';

  if (existingEv) {
    existingEv.setTitle(eventTitle);
    existingEv.setDescription(desc);
    existingEv.setAllDayDate(parsedDate);
    return existingEv.getId();
  }

  const created = cal.createAllDayEvent(eventTitle, parsedDate, { description: desc });
  try {
    created.addPopupReminder(60 * 12); // 前一天中午提醒（單位：分鐘）
  } catch (re) { /* ignore */ }
  return created.getId();
}

function parseDateOnly(str) {
  const m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
}

// ============================================================================
// 分類與 AI 指引操作
// ============================================================================

function upsertSingleCategory(sheet, input) {
  const now = new Date().toISOString();
  const id = String(input.id || ('cat_' + Utilities.getUuid().slice(0, 8))).trim();
  const existing = findRowById(sheet, SHEETS.categories, id);
  const record = {
    id: id,
    name: String(input.name || (existing ? existing.data.name : '新分類')).trim(),
    symbol: String(input.symbol || (existing ? existing.data.symbol : 'dot')).trim(),
    color: String(input.color || (existing ? existing.data.color : 'slate')).trim(),
    position: input.position !== undefined ? Number(input.position) : (existing ? Number(existing.data.position || 99) : sheet.getLastRow()),
    schema_version: 1,
    updated_at: now
  };
  writeObjectRow(sheet, SHEETS.categories, record, existing ? existing.rowIndex : -1);
  return record;
}

function appendInsight(sheet, input) {
  const now = new Date().toISOString();
  const record = {
    id: String(input.id || generateUuid()).trim(),
    period_type: String(input.period_type || 'weekly').trim(),
    period_label: String(input.period_label || now.slice(0, 10)).trim(),
    title: String(input.title || '生活回顧').trim(),
    summary: String(input.summary || '').trim(),
    action_items: String(input.action_items || '').trim(),
    mood_trend: String(input.mood_trend || '').trim(),
    source_event_ids: Array.isArray(input.source_event_ids)
      ? input.source_event_ids.join(',')
      : String(input.source_event_ids || '').trim(),
    created_at: String(input.created_at || now).trim()
  };
  writeObjectRow(sheet, SHEETS.ai_insights, record, -1);
  return record;
}

// ============================================================================
// 試算表通用讀寫工具
// ============================================================================

function readSheetObjects(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map(function(row) {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      const val = row[i];
      obj[headers[i]] = val instanceof Date ? val.toISOString() : val;
    }
    return obj;
  });
}

function findRowById(sheet, headers, id) {
  if (!id) return null;
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return null;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      const rowValues = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
      const data = {};
      for (let j = 0; j < headers.length; j++) {
        data[headers[j]] = rowValues[j] instanceof Date ? rowValues[j].toISOString() : rowValues[j];
      }
      return { rowIndex: i + 2, data: data };
    }
  }
  return null;
}

function writeObjectRow(sheet, headers, obj, rowIndex) {
  const row = headers.map(function(h) {
    const v = obj[h];
    return v === undefined || v === null ? '' : v;
  });
  if (rowIndex > 1) {
    sheet.getRange(rowIndex, 1, 1, headers.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }
}

function patchEventFields(sheet, id, patch) {
  const found = findRowById(sheet, SHEETS.events, id);
  if (!found) return null;
  const merged = Object.assign({}, found.data, patch);
  writeObjectRow(sheet, SHEETS.events, merged, found.rowIndex);
  return merged;
}

function deleteRowById(sheet, headers, id) {
  const found = findRowById(sheet, headers, id);
  if (!found) return false;
  sheet.deleteRow(found.rowIndex);
  return true;
}

function touchMeta(metaSheet, key, value) {
  const now = new Date().toISOString();
  const found = findRowById(metaSheet, SHEETS.meta, key);
  const row = [key, String(value), now];
  if (found) {
    metaSheet.getRange(found.rowIndex, 1, 1, 3).setValues([row]);
  } else {
    metaSheet.appendRow(row);
  }
}

function normalizeEventOut(r) {
  return {
    id: String(r.id || ''),
    date: String(r.date || ''),
    title: String(r.title || ''),
    details: String(r.details || ''),
    category_id: String(r.category_id || ''),
    mood: String(r.mood || ''),
    tags: String(r.tags || ''),
    photos: parseJsonArray(r.photos_json),
    photo_filename: String(r.photo_filename || ''),
    countdown: toBool(r.countdown),
    calendar_event_id: String(r.calendar_event_id || ''),
    starred: toBool(r.starred),
    deleted_at: String(r.deleted_at || ''),
    position: Number(r.position || 0),
    schema_version: Number(r.schema_version || 1),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || '')
  };
}

function normalizeCategoryOut(c) {
  return {
    id: String(c.id || ''),
    name: String(c.name || ''),
    symbol: String(c.symbol || 'dot'),
    color: String(c.color || 'slate'),
    position: Number(c.position || 0),
    schema_version: Number(c.schema_version || 1),
    updated_at: String(c.updated_at || '')
  };
}

function parseJsonArray(str) {
  if (Array.isArray(str)) return str;
  if (!str) return [];
  try {
    const parsed = JSON.parse(String(str));
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function toBool(v) {
  return v === true || v === 'true' || v === 'TRUE' || v === 1 || v === '1';
}

function generateUuid() {
  return Utilities.getUuid();
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
