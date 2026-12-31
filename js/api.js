/**
 * MyMoments GAS Web App API 通訊層
 * POST 統一採用 text/plain 避開瀏覽器 CORS OPTIONS 預檢請求
 */
(function (global) {
  function buildUrl(baseUrl, params) {
    const u = new URL(baseUrl);
    Object.keys(params || {}).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        u.searchParams.set(k, String(params[k]));
      }
    });
    return u.toString();
  }

  async function requestGet(config, action, extraParams) {
    if (!config || !config.gasUrl || !config.token) {
      return { ok: false, error: '尚未設定 GAS 連線網址或 Token' };
    }
    const url = buildUrl(config.gasUrl, Object.assign({ action, token: config.token }, extraParams || {}));
    const resp = await fetch(url, { method: 'GET', cache: 'no-store' });
    const data = await resp.json();
    return data;
  }

  async function requestPost(config, action, payload) {
    if (!config || !config.gasUrl || !config.token) {
      return { ok: false, error: '尚未設定 GAS 連線網址或 Token' };
    }
    const body = Object.assign({ action, token: config.token }, payload || {});
    const resp = await fetch(config.gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    const data = await resp.json();
    return data;
  }

  global.MyMomentsAPI = {
    ping: (cfg) => requestGet(cfg, 'ping'),
    bootstrap: (cfg) => requestGet(cfg, 'bootstrap'),
    resolveGPhoto: (cfg, url) => requestPost(cfg, 'resolve_gphoto', { url }),
    upsertEvent: (cfg, event) => requestPost(cfg, 'upsert_event', { event }),
    toggleStar: (cfg, id, starred) => requestPost(cfg, 'toggle_star', { id, starred }),
    softDelete: (cfg, id) => requestPost(cfg, 'soft_delete', { id }),
    restoreEvent: (cfg, id) => requestPost(cfg, 'restore_event', { id }),
    purgeEvent: (cfg, id) => requestPost(cfg, 'purge_event', { id }),
    upsertCategory: (cfg, category) => requestPost(cfg, 'upsert_category', { category }),
    deleteCategory: (cfg, id) => requestPost(cfg, 'delete_category', { id }),
    batchImport: (cfg, categories, events) => requestPost(cfg, 'batch_import', { categories, events })
  };
})(window);
