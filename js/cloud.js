/**
 * My App - Unified Cloud Storage Client (Google Apps Script + Google Drive)
 * Shared cloud backend across all modules (LARP, Poké Lids, Poké Centers, Auth, Hidden Word).
 * Includes AbortController timeout protection & automatic GET retry on transient network errors.
 */
const CloudStorage = {
  DEFAULT_URL: 'https://script.google.com/macros/s/AKfycbwk8owkPxJzqPQ_qNgdphkEE7Wy0YmBc8W45KqiwPHbN9hQ-W9_RY1JfK_18VUr5Rv92A/exec',
  API_KEY: 'myapp-drive-2026',
  GET_TIMEOUT_MS: 15000,
  POST_TIMEOUT_MS: 22000,

  getEndpoint() {
    try {
      const custom = window.StorageManager ? StorageManager.get('gas_endpoint_url', '') : '';
      return (custom && custom.trim().startsWith('https://')) ? custom.trim() : this.DEFAULT_URL;
    } catch (e) {
      return this.DEFAULT_URL;
    }
  },

  parseGasResponse(text, status) {
    if (!text || !text.trim()) {
      throw new Error(`雲端回應為空 (${status})`);
    }
    const trimmed = text.trim();
    // GAS returns an HTML page when Code.gs is not deployed or permissions are restricted
    if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<HTML')) {
      const err = new Error('Google Apps Script 尚未貼上後端程式碼並重新部署「新版本」');
      err.isNeedsDeploy = true;
      throw err;
    }
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (e) {
      throw new Error(`雲端資料格式解析失敗 (${status})`);
    }
    if (!data || data.ok === false) {
      const err = new Error((data && data.error) ? data.error : 'Google Drive 雲端處理失敗');
      err.isApiError = true;
      throw err;
    }
    return data;
  },

  async fetchWithTimeout(url, options, timeoutMs) {
    if (typeof AbortController === 'undefined') {
      return fetch(url, options);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        const timeoutErr = new Error('雲端連線逾時，請檢查網路狀態後重試');
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },

  async get(action, params = {}, opts = {}) {
    const timeoutMs = Number(opts.timeoutMs) || this.GET_TIMEOUT_MS;
    const maxRetries = (opts.retries !== undefined) ? opts.retries : 1;

    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const url = new URL(this.getEndpoint());
        url.searchParams.set('action', action);
        url.searchParams.set('token', this.API_KEY);
        url.searchParams.set('_t', String(Date.now())); // bypass cache
        Object.keys(params || {}).forEach(k => {
          if (params[k] !== undefined && params[k] !== null) {
            url.searchParams.set(k, String(params[k]));
          }
        });

        const res = await this.fetchWithTimeout(url.toString(), {
          method: 'GET',
          redirect: 'follow'
        }, timeoutMs);
        const text = await res.text();
        return this.parseGasResponse(text, res.status);
      } catch (err) {
        lastErr = err;
        // Do not retry logical API errors or deploy errors or when offline
        if (err && (err.isNeedsDeploy || err.isApiError)) throw err;
        if (navigator.onLine === false) throw err;
        if (attempt < maxRetries) {
          await new Promise(r => setTimeout(r, 600));
        }
      }
    }
    throw lastErr;
  },

  async post(action, payload = {}, opts = {}) {
    const timeoutMs = Number(opts.timeoutMs) || this.POST_TIMEOUT_MS;
    // Use text/plain;charset=utf-8 to avoid browser CORS OPTIONS preflight (not supported by GAS)
    const body = JSON.stringify({
      action,
      token: this.API_KEY,
      ...payload
    });

    const res = await this.fetchWithTimeout(this.getEndpoint(), {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body
    }, timeoutMs);
    const text = await res.text();
    return this.parseGasResponse(text, res.status);
  },

  async ping() {
    return this.get('ping', {}, { retries: 0, timeoutMs: 10000 });
  }
};

window.CloudStorage = CloudStorage;
