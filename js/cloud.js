/**
 * My App - Unified Cloud Storage Client (Google Apps Script + Google Drive)
 * Shared cloud backend across all modules (LARP & Poké Lids).
 * Uses CORS-safelisted GET and text/plain POST to communicate smoothly with GAS Web Apps.
 */
const CloudStorage = {
  DEFAULT_URL: 'https://script.google.com/macros/s/AKfycbwk8owkPxJzqPQ_qNgdphkEE7Wy0YmBc8W45KqiwPHbN9hQ-W9_RY1JfK_18VUr5Rv92A/exec',
  API_KEY: 'myapp-drive-2026',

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
      throw new Error((data && data.error) ? data.error : 'Google Drive 雲端處理失敗');
    }
    return data;
  },

  async get(action, params = {}) {
    const url = new URL(this.getEndpoint());
    url.searchParams.set('action', action);
    url.searchParams.set('token', this.API_KEY);
    url.searchParams.set('_t', String(Date.now())); // bypass cache
    Object.keys(params || {}).forEach(k => {
      if (params[k] !== undefined && params[k] !== null) {
        url.searchParams.set(k, String(params[k]));
      }
    });

    const res = await fetch(url.toString(), {
      method: 'GET',
      redirect: 'follow'
    });
    const text = await res.text();
    return this.parseGasResponse(text, res.status);
  },

  async post(action, payload = {}) {
    // Use text/plain;charset=utf-8 to avoid browser CORS OPTIONS preflight (not supported by GAS)
    const body = JSON.stringify({
      action,
      token: this.API_KEY,
      ...payload
    });

    const res = await fetch(this.getEndpoint(), {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body
    });
    const text = await res.text();
    return this.parseGasResponse(text, res.status);
  },

  async ping() {
    return this.get('ping');
  }
};

window.CloudStorage = CloudStorage;
