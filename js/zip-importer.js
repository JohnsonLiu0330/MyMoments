/**
 * MyMoments 舊 Stillline ZIP 匯入精靈
 * - 瀏覽器端直接解壓（依賴本地 vendor/jszip.min.js）
 * - 自動偵測 JSON 結構的分類、事件與照片檔名
 * - 每批最多 5 筆事件＋輕量壓縮圖片冪等上傳
 */
(function (global) {
  function parseStilllineJson(data) {
    let categories = [];
    let events = [];

    if (Array.isArray(data)) {
      events = data;
    } else if (data && typeof data === 'object') {
      if (Array.isArray(data.categories)) categories = data.categories;
      if (Array.isArray(data.events)) events = data.events;
      else if (Array.isArray(data.moments)) events = data.moments;
      else if (Array.isArray(data.items)) events = data.items;
    }

    const normCats = categories.map((c, idx) => ({
      id: String(c.id || ('cat_imp_' + idx)),
      name: String(c.name || c.title || ('分類 ' + (idx + 1))),
      symbol: String(c.symbol || 'dot'),
      color: idx === 0 ? 'sage' : (idx === 1 ? 'amber' : 'slate'),
      position: Number(c.position !== undefined ? c.position : idx + 1)
    }));

    const normEvents = events.map((ev, idx) => {
      const photoNames = [];
      if (Array.isArray(ev.photos)) {
        ev.photos.forEach((p) => {
          if (typeof p === 'string') photoNames.push(p);
          else if (p && p.filename) photoNames.push(p.filename);
        });
      }
      if (ev.photo_filename) photoNames.push(String(ev.photo_filename));

      return {
        id: String(ev.id || ('imp_' + Date.now() + '_' + idx)),
        date: String(ev.date || ev.created_at || new Date().toISOString()),
        title: String(ev.title || ''),
        details: String(ev.details || ev.note || ev.content || ''),
        category_id: String(ev.category_id || ev.categoryId || ''),
        mood: String(ev.mood || ''),
        tags: String(ev.tags || ''),
        countdown: !!(ev.countdown === true || ev.countdown === 1 || ev.countdown === '1' || ev.countdown === 'true'),
        starred: !!(ev.starred === true || ev.starred === 1 || ev.starred === 'true'),
        position: Number(ev.position || 0),
        _photoFilenames: Array.from(new Set(photoNames.filter(Boolean)))
      };
    });

    return { categories: normCats, events: normEvents };
  }

  async function inspectZip(file) {
    if (!global.JSZip) {
      throw new Error('缺少本地 ZIP 解壓元件（vendor/jszip.min.js），請確認檔案完整後重試。');
    }
    const zip = await global.JSZip.loadAsync(file);
    const jsonFiles = [];
    const imageMap = {};
    let sqliteFound = false;

    zip.forEach((path, entry) => {
      if (entry.dir) return;
      const lower = path.toLowerCase();
      if (lower.endsWith('.json')) {
        jsonFiles.push({ path, entry });
      } else if (/\.(sqlite|sqlite3|db)$/.test(lower)) {
        sqliteFound = true;
      } else if (/\.(jpg|jpeg|png|webp|heic)$/.test(lower)) {
        const base = path.split('/').pop();
        imageMap[base] = entry;
        imageMap[path] = entry;
      }
    });

    if (!jsonFiles.length) {
      if (sqliteFound) {
        throw new Error('偵測到此 ZIP 內為 SQLite 資料庫格式；目前版本優先支援 JSON 備份，請先轉為 JSON 後再匯入。');
      }
      throw new Error('ZIP 內找不到可辨識的 JSON 備份檔案。');
    }

    let allCategories = [];
    let allEvents = [];

    for (const jf of jsonFiles) {
      const text = await jf.entry.async('string');
      try {
        const parsed = JSON.parse(text);
        const extracted = parseStilllineJson(parsed);
        const lowerName = jf.path.toLowerCase();
        if (lowerName.includes('categor') && Array.isArray(parsed)) {
          extracted.categories = parsed.map((c, idx) => ({
            id: String(c.id || ('cat_imp_' + idx)),
            name: String(c.name || ''),
            symbol: String(c.symbol || 'dot'),
            color: idx === 0 ? 'sage' : (idx === 1 ? 'amber' : 'slate'),
            position: Number(c.position !== undefined ? c.position : idx + 1)
          }));
          allCategories = allCategories.concat(extracted.categories);
        } else {
          allCategories = allCategories.concat(extracted.categories);
          allEvents = allEvents.concat(extracted.events);
        }
      } catch (e) { /* skip invalid json */ }
    }

    // 去除重複分類 ID
    const catMap = {};
    allCategories.forEach((c) => { catMap[c.id] = c; });
    const uniqueCats = Object.values(catMap);

    let matchedPhotos = 0;
    allEvents.forEach((ev) => {
      ev._photoFilenames.forEach((fn) => {
        if (imageMap[fn]) matchedPhotos++;
      });
    });

    return {
      categories: uniqueCats,
      events: allEvents,
      imageMap,
      matchedPhotos,
      jsonCount: jsonFiles.length
    };
  }

  async function runImport(config, pkg, onProgress) {
    const batchSize = 5;
    let done = 0;
    let failed = 0;
    const total = pkg.events.length;

    for (let i = 0; i < total; i += batchSize) {
      const slice = pkg.events.slice(i, i + batchSize);
      const prepared = [];

      for (const ev of slice) {
        const photos = [];
        for (const fn of ev._photoFilenames) {
          const entry = pkg.imageMap[fn];
          if (!entry) continue;
          try {
            const blob = await entry.async('blob');
            const compressed = await global.MyMomentsImages.compressBlob(blob, fn, 1000, 0.78);
            photos.push(compressed);
          } catch (e) { /* skip broken photo */ }
        }
        prepared.push({
          id: ev.id,
          date: ev.date,
          title: ev.title,
          details: ev.details,
          category_id: ev.category_id,
          mood: ev.mood,
          tags: ev.tags,
          countdown: ev.countdown,
          starred: ev.starred,
          position: ev.position,
          photos: photos
        });
      }

      const res = await global.MyMomentsAPI.batchImport(
        config,
        i === 0 ? pkg.categories : [],
        prepared
      );
      if (res && res.ok) {
        done += res.successCount || 0;
        failed += prepared.length - (res.successCount || 0);
      } else {
        failed += prepared.length;
      }

      if (typeof onProgress === 'function') {
        onProgress({ done, failed, total, current: Math.min(total, i + batchSize) });
      }
    }

    return { done, failed, total };
  }

  global.MyMomentsZip = {
    inspectZip,
    runImport,
    _parseStilllineJsonForTest: parseStilllineJson
  };
})(window);
