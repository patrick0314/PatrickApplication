/**
 * My App - Authentication & Member Directory Manager
 * Mandatory Google Sign-In (Google Identity Services).
 * Registers signed-in members into Google Drive users_db.json so friends can
 * @ tag each other during Poké Lids check-ins.
 */
const AuthManager = {
  GOOGLE_CLIENT_ID: '372326235102-2kuafp1v9mvv5djqfmc70hjuruomuqa3.apps.googleusercontent.com',
  ADMIN_GOOGLE_IDS: ['101951112464223818728'], // Patrick
  USER_KEY: 'auth_user_v1',
  USER_COOKIE: 'myapp_auth_user_v1',
  MEMBERS_KEY: 'auth_members_v1',
  WHITELIST_KEY: 'auth_whitelist_v1',

  // Default access modes:
  // - Multiplayer games: 'public' (open to all signed-in users by default)
  // - Personal record features: 'whitelist' (requires admin Patrick's approval)
  // - Admin tools: 'admin_only' (strictly Patrick only)
  DEFAULT_FEATURE_MODES: {
    werewolf: 'public',
    codenames: 'public',
    arthur: 'public',
    colortone: 'public',
    hiddenword: 'public',
    larp: 'whitelist',
    pokelids: 'whitelist',
    pokecenters: 'whitelist',
    pokopia: 'whitelist',
    whitelist: 'admin_only'
  },

  state: {
    user: null,         // { googleId, name, nickname, avatar, email }
    members: [],        // [{ googleId, name, nickname, avatar, email, updatedAt }]
    whitelist: null,    // { features: { [featureId]: { mode, allowedGoogleIds } }, updatedAt }
    whitelistLoaded: false,
    syncingWhitelist: false,
    gisInitialized: false,
    syncingMembers: false
  },

  init() {
    this.loadLocal();
    this.fetchMembers(false);
    this.fetchWhitelist(false);
    this.initGisWhenReady();
    this.enforceLoginGate();
  },

  getDefaultWhitelist() {
    const features = {};
    Object.keys(this.DEFAULT_FEATURE_MODES).forEach(key => {
      if (this.DEFAULT_FEATURE_MODES[key] === 'admin_only') return;
      features[key] = {
        mode: this.DEFAULT_FEATURE_MODES[key],
        allowedGoogleIds: []
      };
    });
    return { features, updatedAt: '' };
  },

  normalizeWhitelist(raw) {
    const defaults = this.getDefaultWhitelist();
    const srcFeatures = (raw && raw.features && typeof raw.features === 'object') ? raw.features : {};
    const merged = {};
    const allKeys = new Set([...Object.keys(defaults.features), ...Object.keys(srcFeatures)]);
    allKeys.forEach(key => {
      if (this.DEFAULT_FEATURE_MODES[key] === 'admin_only') return;
      const def = defaults.features[key] || { mode: 'whitelist', allowedGoogleIds: [] };
      const src = srcFeatures[key] || {};
      const mode = (src.mode === 'public' || src.mode === 'whitelist') ? src.mode : def.mode;
      const ids = Array.from(new Set(
        (Array.isArray(src.allowedGoogleIds) ? src.allowedGoogleIds : def.allowedGoogleIds)
          .map(id => String(id || '').trim())
          .filter(Boolean)
      ));
      merged[key] = { mode, allowedGoogleIds: ids };
    });
    return {
      features: merged,
      updatedAt: (raw && raw.updatedAt) ? String(raw.updatedAt) : ''
    };
  },

  loadLocal() {
    let savedUser = StorageManager.get(this.USER_KEY, null);
    // Cookie fallback for mobile PWA background storage eviction
    if ((!savedUser || !savedUser.googleId) && StorageManager.getCookie) {
      const rawCookie = StorageManager.getCookie(this.USER_COOKIE);
      if (rawCookie) {
        try {
          const parsed = JSON.parse(rawCookie);
          if (parsed && parsed.googleId) {
            savedUser = parsed;
            StorageManager.set(this.USER_KEY, savedUser);
          }
        } catch (e) {}
      }
    }
    this.state.user = (savedUser && savedUser.googleId) ? savedUser : null;

    const savedMembers = StorageManager.get(this.MEMBERS_KEY, []);
    this.state.members = Array.isArray(savedMembers) ? savedMembers : [];

    const savedWhitelist = StorageManager.get(this.WHITELIST_KEY, null);
    this.state.whitelist = this.normalizeWhitelist(savedWhitelist);
  },

  saveLocalUser() {
    if (this.state.user) {
      StorageManager.set(this.USER_KEY, this.state.user);
      if (StorageManager.setCookie) {
        StorageManager.setCookie(this.USER_COOKIE, JSON.stringify(this.state.user));
      }
    } else {
      StorageManager.remove(this.USER_KEY);
      if (StorageManager.setCookie) {
        StorageManager.setCookie(this.USER_COOKIE, '', -1);
      }
    }
  },

  saveLocalMembers() {
    StorageManager.set(this.MEMBERS_KEY, this.state.members);
  },

  saveLocalWhitelist() {
    StorageManager.set(this.WHITELIST_KEY, this.normalizeWhitelist(this.state.whitelist));
  },

  isGoogleLoggedIn() {
    return !!(this.state.user && this.state.user.googleId);
  },

  isAdminGoogleId(googleId) {
    return this.ADMIN_GOOGLE_IDS.includes(String(googleId || '').trim());
  },

  isAdmin() {
    if (!this.isGoogleLoggedIn()) return false;
    return this.isAdminGoogleId(this.state.user.googleId);
  },

  getWhitelist() {
    if (!this.state.whitelist) {
      this.state.whitelist = this.getDefaultWhitelist();
    }
    return this.state.whitelist;
  },

  getFeatureRule(featureId) {
    const wl = this.getWhitelist();
    if (wl.features && wl.features[featureId]) {
      return wl.features[featureId];
    }
    const defMode = this.DEFAULT_FEATURE_MODES[featureId] || 'whitelist';
    return { mode: defMode, allowedGoogleIds: [] };
  },

  canAccessFeature(featureId) {
    const id = String(featureId || '').toLowerCase();
    if (!id || id === 'dashboard' || id === 'settings') return true;
    if (id === 'whitelist' || this.DEFAULT_FEATURE_MODES[id] === 'admin_only') {
      return this.isAdmin();
    }
    if (this.isAdmin()) return true;
    if (!this.isGoogleLoggedIn()) return false;

    const rule = this.getFeatureRule(id);
    if (rule.mode === 'public') return true;
    const myId = String(this.state.user.googleId);
    return Array.isArray(rule.allowedGoogleIds) && rule.allowedGoogleIds.map(String).includes(myId);
  },

  getUser() {
    return this.state.user;
  },

  getDisplayName() {
    if (this.isGoogleLoggedIn()) {
      return this.state.user.nickname || this.state.user.name || '成員';
    }
    const settings = StorageManager.get('settings', { userName: 'default' });
    return (settings && settings.userName && settings.userName !== 'default')
      ? settings.userName
      : '成員';
  },

  getMembers() {
    return this.state.members || [];
  },

  // UTF-8 safe JWT payload decoder (preserves Traditional Chinese / Japanese characters)
  decodeJwtPayload(token) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length < 2) return null;
      let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      while (base64.length % 4) base64 += '=';
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const jsonStr = new TextDecoder('utf-8').decode(bytes);
      return JSON.parse(jsonStr);
    } catch (e) {
      console.error('[Auth] Failed to decode Google JWT:', e);
      return null;
    }
  },

  initGisWhenReady(retries = 30) {
    if (this.state.gisInitialized) return true;
    if (window.google && google.accounts && google.accounts.id) {
      google.accounts.id.initialize({
        client_id: this.GOOGLE_CLIENT_ID,
        callback: (res) => this.handleGoogleCredential(res),
        auto_select: false,
        cancel_on_tap_outside: false
      });
      this.state.gisInitialized = true;
      return true;
    }
    if (retries > 0) {
      setTimeout(() => this.initGisWhenReady(retries - 1), 250);
    }
    return false;
  },

  mountGoogleButton(containerId, options = {}, retries = 30) {
    const el = document.getElementById(containerId);
    if (!el) return;

    if (window.google && google.accounts && google.accounts.id) {
      if (!this.state.gisInitialized) {
        this.initGisWhenReady(0);
      }
      el.innerHTML = '';
      const isDark = document.documentElement.classList.contains('dark');
      google.accounts.id.renderButton(el, {
        type: 'standard',
        theme: isDark ? 'filled_black' : 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'pill',
        locale: 'zh_TW',
        width: Math.min(300, Math.max(240, el.offsetWidth || 280)),
        ...options
      });
      return;
    }

    if (retries > 0) {
      if (!el.dataset.loadingShown) {
        el.dataset.loadingShown = '1';
        el.innerHTML = `<div class="py-3 text-center text-xs text-slate-400">正在載入 Google 登入按鈕...</div>`;
      }
      setTimeout(() => this.mountGoogleButton(containerId, options, retries - 1), 250);
    } else {
      el.innerHTML = `
        <div class="space-y-2 text-center">
          <p class="text-xs text-amber-500 font-semibold">無法載入 Google 登入服務，請確認網路連線</p>
          <button onclick="location.reload()" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold tap-scale">重新整理</button>
        </div>
      `;
    }
  },

  // =========================================================================
  // Mandatory First-Time Login Gate (No Guest Mode)
  // =========================================================================
  enforceLoginGate() {
    if (this.isGoogleLoggedIn()) {
      this.hideLoginGate();
    } else {
      this.showLoginGate();
    }
  },

  isInAppBrowser() {
    const ua = navigator.userAgent || '';
    return /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
  },

  copyCurrentUrlForBrowser() {
    const url = window.location.href;
    const done = () => {
      if (window.App) App.showToast('📋 已複製網址，請貼到 Safari / Chrome 開啟！', 'success');
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(done).catch(() => {
        window.prompt('請複製網址並用 Safari / Chrome 開啟：', url);
      });
    } else {
      window.prompt('請複製網址並用 Safari / Chrome 開啟：', url);
    }
  },

  showLoginGate() {
    if (document.getElementById('global-login-gate')) return;

    const isInApp = this.isInAppBrowser();
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent || '');

    const gate = document.createElement('div');
    gate.id = 'global-login-gate';
    gate.className = 'fixed inset-0 z-[80] flex items-center justify-center p-5 bg-slate-50 dark:bg-[#0b0f19] fade-in overflow-y-auto';
    gate.innerHTML = `
      <div class="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-7 text-center space-y-5">
        <!-- App Brand Emblem -->
        <div class="flex flex-col items-center space-y-3">
          <div class="w-16 h-16 rounded-3xl bg-gradient-to-tr from-indigo-700 via-indigo-600 to-violet-500 flex items-center justify-center text-white shadow-xl shadow-indigo-600/30">
            <i data-lucide="app-window" class="w-8 h-8"></i>
          </div>
          <div class="space-y-1">
            <h1 class="text-xl font-black tracking-tight text-slate-900 dark:text-white">歡迎使用 My App</h1>
            <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              初次使用請先登入 Google 帳號<br>即可同步雲端紀錄、打卡實拍照與 @ 標記同行旅伴
            </p>
          </div>
        </div>

        <!-- Feature Highlights -->
        <div class="grid grid-cols-3 gap-2 text-[10px] font-bold text-slate-500 dark:text-slate-400">
          <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 space-y-1">
            <div class="text-base">📜</div>
            <div>劇本殺紀錄</div>
          </div>
          <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 space-y-1">
            <div class="text-base">🗺️</div>
            <div>寶可夢井蓋</div>
          </div>
          <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 space-y-1">
            <div class="text-base">🎲</div>
            <div>多人桌遊房</div>
          </div>
        </div>

        ${isInApp ? `
          <!-- LINE / Social In-App Browser Warning (Prevents blank white screen on Google OAuth!) -->
          <div class="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300/80 dark:border-amber-700/70 text-left space-y-2">
            <div class="text-xs font-black text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
              <span>⚠️</span>
              <span>偵測到 LINE / 社群內建瀏覽器</span>
            </div>
            <p class="text-[11px] text-amber-800/90 dark:text-amber-200/90 leading-relaxed">
              內建瀏覽器進行 Google 登入容易出現空白畫面。請點右上角或右下角選單，選擇 <strong>「以預設瀏覽器開啟（${isIOS ? 'Safari' : 'Chrome'}）」</strong> 再登入！
            </p>
            <button
              onclick="AuthManager.copyCurrentUrlForBrowser()"
              class="tap-scale w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-black shadow-sm"
            >
              📋 複製網址改用 ${isIOS ? 'Safari' : 'Chrome'} 開啟
            </button>
          </div>
        ` : ''}

        <!-- Official Google Sign-In Button -->
        <div class="pt-1 space-y-3">
          <div id="login-gate-google-btn" class="flex justify-center min-h-[48px]"></div>
          <p class="text-[10px] text-slate-400 dark:text-slate-500 leading-relaxed">
            僅取用基本名稱與頭像作身分識別，不會存取您個人的 Google 雲端硬碟。
          </p>
        </div>
      </div>
    `;

    document.body.appendChild(gate);
    if (window.lucide) lucide.createIcons();
    this.mountGoogleButton('login-gate-google-btn');
  },

  hideLoginGate() {
    const gate = document.getElementById('global-login-gate');
    if (gate) gate.remove();
  },

  async handleGoogleCredential(response) {
    if (!response || !response.credential) {
      App.showToast('Google 登入未完成', 'error');
      return;
    }

    const payload = this.decodeJwtPayload(response.credential);
    if (!payload || !payload.sub) {
      App.showToast('無法解析 Google 帳號資訊', 'error');
      return;
    }

    const googleUser = {
      googleId: String(payload.sub),
      name: payload.name || payload.given_name || 'Google 成員',
      nickname: payload.name || payload.given_name || 'Google 成員',
      avatar: payload.picture || '',
      email: payload.email || ''
    };

    // Save locally immediately & unlock app
    this.state.user = googleUser;
    this.saveLocalUser();

    const settings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
    settings.userName = googleUser.nickname;
    StorageManager.set('settings', settings);

    this.hideLoginGate();
    this.closeAuthModal();
    App.showToast(`✅ 歡迎 ${googleUser.nickname}！登入成功`, 'success');
    this.notifyAuthChanged(true);
    this.fetchWhitelist(false);

    // Register / sync with Google Drive users_db.json
    try {
      const res = await CloudStorage.post('users_upsert', {
        user: {
          ...googleUser,
          keepExistingNickname: true
        }
      });
      if (res && res.user) {
        this.state.user = {
          googleId: res.user.googleId,
          name: res.user.name,
          nickname: res.user.nickname || res.user.name,
          avatar: res.user.avatar || googleUser.avatar,
          email: res.user.email || googleUser.email || ''
        };
        this.saveLocalUser();

        const updatedSettings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
        updatedSettings.userName = this.state.user.nickname;
        StorageManager.set('settings', updatedSettings);
      }
      if (res && Array.isArray(res.users)) {
        this.state.members = res.users;
        this.saveLocalMembers();
      }
      this.notifyAuthChanged();
    } catch (err) {
      console.warn('[Auth] Failed to register user in Google Drive:', err);
      this.upsertLocalMember(googleUser);
      if (err && err.message && err.message.includes('Unknown POST action')) {
        App.showToast('提醒：請將新版 Code.gs 更新部署至 Apps Script 以啟用雲端成員名冊', 'info');
      }
    }
  },

  upsertLocalMember(user) {
    if (!user || !user.googleId) return;
    const idx = this.state.members.findIndex(m => String(m.googleId) === String(user.googleId));
    if (idx >= 0) {
      this.state.members[idx] = { ...this.state.members[idx], ...user };
    } else {
      this.state.members.push({ ...user, updatedAt: new Date().toISOString() });
    }
    this.saveLocalMembers();
  },

  async fetchMembers(forceToast = false) {
    if (this.state.syncingMembers) return this.state.members;
    this.state.syncingMembers = true;
    try {
      const res = await CloudStorage.get('users_get_all');
      if (res && Array.isArray(res.users)) {
        this.state.members = res.users;
        this.saveLocalMembers();
        if (this.isGoogleLoggedIn()) {
          const me = res.users.find(u => String(u.googleId) === String(this.state.user.googleId));
          if (me && me.nickname && me.nickname !== this.state.user.nickname) {
            this.state.user.nickname = me.nickname;
            this.saveLocalUser();
            const settings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
            settings.userName = me.nickname;
            StorageManager.set('settings', settings);
          }
        }
        window.dispatchEvent(new CustomEvent('myapp:members-updated'));
      }
      if (forceToast) {
        App.showToast(`✅ 已更新成員名單（共 ${this.state.members.length} 位）`, 'success');
      }
    } catch (err) {
      console.warn('[Auth] Failed to fetch members:', err);
    } finally {
      this.state.syncingMembers = false;
    }
    return this.state.members;
  },

  async fetchWhitelist(forceToast = false) {
    if (this.state.syncingWhitelist) return this.getWhitelist();
    this.state.syncingWhitelist = true;
    const beforeSig = JSON.stringify((this.state.whitelist && this.state.whitelist.features) || {});
    const wasLoaded = this.state.whitelistLoaded;
    const prevCanAccess = window.App ? this.canAccessFeature(App.activeTab) : true;
    try {
      const res = await CloudStorage.get('whitelist_get');
      if (res && res.whitelist) {
        this.state.whitelist = this.normalizeWhitelist(res.whitelist);
        this.saveLocalWhitelist();
      }
      this.state.whitelistLoaded = true;
      const afterSig = JSON.stringify((this.state.whitelist && this.state.whitelist.features) || {});
      const nextCanAccess = window.App ? this.canAccessFeature(App.activeTab) : true;
      const changed = (afterSig !== beforeSig) || (prevCanAccess !== nextCanAccess);

      window.dispatchEvent(new CustomEvent('myapp:whitelist-updated'));
      if (window.App && (changed || (!wasLoaded && !nextCanAccess) || (App.activeTab === 'whitelist' && forceToast))) {
        if (App.activeTab === 'dashboard' || App.activeTab === 'whitelist' || !nextCanAccess || !prevCanAccess) {
          App.render({ silent: true });
        }
      }
      if (forceToast) {
        App.showToast('✅ 已同步最新白名單權限', 'success');
      }
    } catch (err) {
      console.warn('[Auth] Failed to fetch whitelist:', err);
      this.state.whitelistLoaded = true;
      if (window.App && !this.canAccessFeature(App.activeTab)) {
        App.render({ silent: true });
      }
      if (forceToast) {
        const isNeedUpdate = err.isNeedsDeploy || (err.message && err.message.includes('Unknown'));
        App.showToast(
          isNeedUpdate
            ? '請更新部署新版 GAS 後端程式碼以啟用雲端白名單同步'
            : '白名單同步失敗，目前使用本機快取',
          'error'
        );
      }
    } finally {
      this.state.syncingWhitelist = false;
    }
    return this.getWhitelist();
  },

  async saveWhitelist(nextWhitelist) {
    if (!this.isAdmin()) {
      throw new Error('僅限管理員（Patrick）修改白名單');
    }
    const normalized = this.normalizeWhitelist(nextWhitelist);
    normalized.updatedAt = new Date().toISOString();
    this.state.whitelist = normalized;
    this.saveLocalWhitelist();
    window.dispatchEvent(new CustomEvent('myapp:whitelist-updated'));

    const res = await CloudStorage.post('whitelist_save', {
      adminGoogleId: this.state.user.googleId,
      whitelist: normalized
    });
    if (res && res.whitelist) {
      this.state.whitelist = this.normalizeWhitelist(res.whitelist);
      this.saveLocalWhitelist();
      window.dispatchEvent(new CustomEvent('myapp:whitelist-updated'));
    }
    return this.state.whitelist;
  },

  async updateNickname(newNickname) {
    const clean = String(newNickname || '').trim();
    if (!clean) return;

    const settings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
    settings.userName = clean;
    StorageManager.set('settings', settings);

    if (this.isGoogleLoggedIn()) {
      this.state.user.nickname = clean;
      this.saveLocalUser();
      this.upsertLocalMember(this.state.user);

      try {
        const res = await CloudStorage.post('users_upsert', {
          user: {
            ...this.state.user,
            keepExistingNickname: false
          }
        });
        if (res && Array.isArray(res.users)) {
          this.state.members = res.users;
          this.saveLocalMembers();
        }
      } catch (err) {
        console.warn('[Auth] Failed to sync nickname to cloud:', err);
      }
    }

    this.notifyAuthChanged();
  },

  signOut() {
    this.state.user = null;
    this.saveLocalUser();
    if (window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch (e) {}
    }
    this.closeAuthModal();
    App.showToast('已登出 Google 帳號', 'info');
    this.notifyAuthChanged();
    this.showLoginGate();
  },

  notifyAuthChanged(forceRender = false) {
    if (window.App) {
      App.updateHeader();
      const needsLoad = typeof App.isModuleLoaded === 'function' && !App.isModuleLoaded(App.activeTab);
      if (
        forceRender ||
        needsLoad ||
        App.activeTab === 'dashboard' ||
        App.activeTab === 'settings' ||
        App.activeTab === 'whitelist' ||
        !this.canAccessFeature(App.activeTab)
      ) {
        App.render();
      }
    }
    window.dispatchEvent(new CustomEvent('myapp:auth-updated'));
  },

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  // =========================================================================
  // Account Profile Modal (Accessible from Header Avatar)
  // =========================================================================
  openAuthModal() {
    if (!this.isGoogleLoggedIn()) {
      this.showLoginGate();
      return;
    }

    const existing = document.getElementById('global-auth-modal');
    if (existing) existing.remove();

    const user = this.state.user;
    const currentNick = user.nickname || user.name || '';

    const modal = document.createElement('div');
    modal.id = 'global-auth-modal';
    modal.className = 'fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm fade-in p-0 sm:p-4';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 shadow-2xl overflow-hidden">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div class="flex items-center space-x-2">
            <span class="text-base">🔵</span>
            <h3 class="text-sm font-black text-slate-900 dark:text-white">Google 成員帳號</h3>
          </div>
          <button onclick="AuthManager.closeAuthModal()" class="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 tap-scale">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <!-- Body -->
        <div class="p-5 space-y-4">
          <div class="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50 flex items-center gap-3.5">
            ${user.avatar
              ? `<img src="${this.escapeHtml(user.avatar)}" alt="" referrerpolicy="no-referrer" class="w-12 h-12 rounded-full ring-2 ring-emerald-500/60 shrink-0" />`
              : `<div class="w-12 h-12 rounded-full bg-emerald-500 text-white font-black flex items-center justify-center shrink-0">${this.escapeHtml((currentNick || 'G').slice(0, 1))}</div>`
            }
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="text-sm font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(currentNick)}</span>
                <span class="px-1.5 py-0.5 rounded-md bg-emerald-500 text-white text-[9px] font-extrabold shrink-0">Google 已登入</span>
              </div>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                朋友打卡時可直接 @ 標記您
              </p>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="block text-[11px] font-bold text-slate-500 dark:text-slate-400">對外顯示與被 @ 的暱稱</label>
            <div class="flex gap-2">
              <input
                type="text"
                id="auth-modal-nickname"
                value="${this.escapeHtml(currentNick)}"
                placeholder="輸入大家習慣叫您的暱稱..."
                onkeydown="if(event.key==='Enter') AuthManager.saveNicknameFromModal()"
                class="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
              <button
                onclick="AuthManager.saveNicknameFromModal()"
                class="px-4 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-extrabold tap-scale shrink-0"
              >
                更新
              </button>
            </div>
          </div>

          <button
            onclick="AuthManager.signOut()"
            class="w-full py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition tap-scale"
          >
            登出 Google 帳號
          </button>
        </div>
      </div>
    `;

    modal.onclick = (e) => {
      if (e.target === modal) this.closeAuthModal();
    };
    document.body.appendChild(modal);
    if (window.lucide) lucide.createIcons();
  },

  closeAuthModal() {
    const modal = document.getElementById('global-auth-modal');
    if (modal) modal.remove();
  },

  async saveNicknameFromModal() {
    const val = (document.getElementById('auth-modal-nickname')?.value || '').trim();
    if (!val) {
      App.showToast('請輸入暱稱', 'error');
      return;
    }
    await this.updateNickname(val);
    this.closeAuthModal();
    App.showToast(`✅ 已更新顯示暱稱為「${val}」`, 'success');
  }
};

window.AuthManager = AuthManager;
