/**
 * My App - Authentication & Member Directory Manager
 * Supports two identity modes:
 *   1. Google Sign-In (Google Identity Services) -> registers into Google Drive users_db.json
 *      so friends can @ tag each other during Poké Lids check-ins.
 *   2. Guest Mode -> custom nickname without requiring Google login.
 */
const AuthManager = {
  GOOGLE_CLIENT_ID: '372326235102-2kuafp1v9mvv5djqfmc70hjuruomuqa3.apps.googleusercontent.com',
  USER_KEY: 'auth_user_v1',
  MEMBERS_KEY: 'auth_members_v1',

  state: {
    user: null,         // null (Guest) or { googleId, name, nickname, avatar }
    members: [],        // [{ googleId, name, nickname, avatar, updatedAt }]
    gisInitialized: false,
    syncingMembers: false
  },

  init() {
    this.loadLocal();
    this.fetchMembers(false);
    this.initGisWhenReady();
  },

  loadLocal() {
    const savedUser = StorageManager.get(this.USER_KEY, null);
    this.state.user = (savedUser && savedUser.googleId) ? savedUser : null;

    const savedMembers = StorageManager.get(this.MEMBERS_KEY, []);
    this.state.members = Array.isArray(savedMembers) ? savedMembers : [];
  },

  saveLocalUser() {
    if (this.state.user) {
      StorageManager.set(this.USER_KEY, this.state.user);
    } else {
      StorageManager.remove(this.USER_KEY);
    }
  },

  saveLocalMembers() {
    StorageManager.set(this.MEMBERS_KEY, this.state.members);
  },

  isGoogleLoggedIn() {
    return !!(this.state.user && this.state.user.googleId);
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
      : '訪客';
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

  initGisWhenReady(retries = 25) {
    if (this.state.gisInitialized) return true;
    if (window.google && google.accounts && google.accounts.id) {
      google.accounts.id.initialize({
        client_id: this.GOOGLE_CLIENT_ID,
        callback: (res) => this.handleGoogleCredential(res),
        auto_select: false,
        cancel_on_tap_outside: true
      });
      this.state.gisInitialized = true;
      return true;
    }
    if (retries > 0) {
      setTimeout(() => this.initGisWhenReady(retries - 1), 250);
    }
    return false;
  },

  mountGoogleButton(containerId, options = {}, retries = 25) {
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
        width: Math.min(320, Math.max(220, el.offsetWidth || 280)),
        ...options
      });
      return;
    }

    if (retries > 0) {
      if (!el.dataset.loadingShown) {
        el.dataset.loadingShown = '1';
        el.innerHTML = `<div class="py-2.5 text-center text-[11px] text-slate-400">正在載入 Google 登入按鈕...</div>`;
      }
      setTimeout(() => this.mountGoogleButton(containerId, options, retries - 1), 250);
    } else {
      el.innerHTML = `<div class="py-2 text-center text-[11px] text-amber-500 font-semibold">無法載入 Google 登入服務（請確認網路連線）</div>`;
    }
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
      avatar: payload.picture || ''
    };

    // Save locally immediately for responsive UX
    this.state.user = googleUser;
    this.saveLocalUser();

    // Sync nickname to App settings
    const settings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
    settings.userName = googleUser.nickname;
    StorageManager.set('settings', settings);

    this.closeAuthModal();
    App.showToast(`✅ 歡迎 ${googleUser.nickname}！已使用 Google 登入`, 'success');
    this.notifyAuthChanged();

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
          avatar: res.user.avatar || googleUser.avatar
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
      // Still add self into local member list fallback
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
        // If current Google user exists on cloud with updated nickname, keep synced
        if (this.isGoogleLoggedIn()) {
          const me = res.users.find(u => String(u.googleId) === String(this.state.user.googleId));
          if (me && me.nickname && me.nickname !== this.state.user.nickname) {
            this.state.user.nickname = me.nickname;
            this.saveLocalUser();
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

  signOutToGuest() {
    this.state.user = null;
    this.saveLocalUser();
    if (window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch (e) {}
    }
    this.closeAuthModal();
    App.showToast('已登出 Google，切換回訪客模式', 'info');
    this.notifyAuthChanged();
  },

  notifyAuthChanged() {
    if (window.App) {
      App.updateHeader();
      if (App.activeTab === 'settings') {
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
  // Global Account / Login Modal (Accessible from Header & Poké Lids)
  // =========================================================================
  openAuthModal() {
    const existing = document.getElementById('global-auth-modal');
    if (existing) existing.remove();

    const isGoogle = this.isGoogleLoggedIn();
    const user = this.state.user;
    const settings = StorageManager.get('settings', { userName: 'default' });
    const currentNick = isGoogle ? (user.nickname || user.name) : (settings.userName === 'default' ? '' : settings.userName);

    const modal = document.createElement('div');
    modal.id = 'global-auth-modal';
    modal.className = 'fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm fade-in p-0 sm:p-4';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 shadow-2xl overflow-hidden">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div class="flex items-center space-x-2">
            <span class="text-base">${isGoogle ? '🔵' : '👤'}</span>
            <h3 class="text-sm font-black text-slate-900 dark:text-white">
              ${isGoogle ? 'Google 成員帳號' : '登入 / 切換身分'}
            </h3>
          </div>
          <button onclick="AuthManager.closeAuthModal()" class="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 tap-scale">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <!-- Body -->
        <div class="p-5 space-y-4">
          ${isGoogle ? `
            <!-- Logged-in Google Profile -->
            <div class="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50 flex items-center gap-3.5">
              ${user.avatar
                ? `<img src="${this.escapeHtml(user.avatar)}" alt="" referrerpolicy="no-referrer" class="w-12 h-12 rounded-full ring-2 ring-emerald-500/60 shrink-0" />`
                : `<div class="w-12 h-12 rounded-full bg-emerald-500 text-white font-black flex items-center justify-center shrink-0">${this.escapeHtml((user.nickname || 'G').slice(0, 1))}</div>`
              }
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="text-sm font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(user.nickname || user.name)}</span>
                  <span class="px-1.5 py-0.5 rounded-md bg-emerald-500 text-white text-[9px] font-extrabold shrink-0">Google 已登入</span>
                </div>
                <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  朋友打卡時可直接 @ 標記您
                </p>
              </div>
            </div>

            <!-- Customize Display Nickname -->
            <div class="space-y-1.5">
              <label class="block text-[11px] font-bold text-slate-500 dark:text-slate-400">對外顯示與被 @ 的暱稱</label>
              <div class="flex gap-2">
                <input
                  type="text"
                  id="auth-modal-nickname"
                  value="${this.escapeHtml(currentNick)}"
                  placeholder="輸入大家習慣叫您的暱稱..."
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
              onclick="AuthManager.signOutToGuest()"
              class="w-full py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition tap-scale"
            >
              登出 Google（切換回訪客模式）
            </button>
          ` : `
            <!-- Option 1: Google Sign-In -->
            <div class="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/50 space-y-3 text-center">
              <div>
                <h4 class="text-xs font-black text-slate-900 dark:text-white">🔵 使用 Google 帳號登入</h4>
                <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  登入後會顯示您的頭像，朋友打卡井蓋時就能直接 <strong>@ 標記您</strong>！
                </p>
              </div>
              <div id="auth-modal-google-btn" class="flex justify-center min-h-[44px]"></div>
            </div>

            <div class="flex items-center gap-3">
              <div class="h-px flex-1 bg-slate-200 dark:bg-slate-800"></div>
              <span class="text-[10px] font-bold text-slate-400">或</span>
              <div class="h-px flex-1 bg-slate-200 dark:bg-slate-800"></div>
            </div>

            <!-- Option 2: Guest Mode -->
            <div class="space-y-2">
              <label class="block text-xs font-black text-slate-800 dark:text-slate-200">
                👤 訪客模式（自訂名稱）
              </label>
              <div class="flex gap-2">
                <input
                  type="text"
                  id="auth-modal-guest-name"
                  value="${this.escapeHtml(currentNick)}"
                  placeholder="輸入訪客暱稱..."
                  onkeydown="if(event.key==='Enter') AuthManager.saveGuestFromModal()"
                  class="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  onclick="AuthManager.saveGuestFromModal()"
                  class="px-4 py-2.5 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-extrabold tap-scale shrink-0"
                >
                  以訪客繼續
                </button>
              </div>
              <p class="text-[10px] text-slate-400">訪客模式不需登入即可使用所有功能，但不會出現在可被 @ 的成員名單中。</p>
            </div>
          `}
        </div>
      </div>
    `;

    modal.onclick = (e) => {
      if (e.target === modal) this.closeAuthModal();
    };
    document.body.appendChild(modal);
    if (window.lucide) lucide.createIcons();

    if (!isGoogle) {
      this.mountGoogleButton('auth-modal-google-btn');
    }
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
  },

  saveGuestFromModal() {
    const val = (document.getElementById('auth-modal-guest-name')?.value || '').trim();
    if (!val) {
      App.showToast('請輸入訪客名稱', 'error');
      return;
    }
    const settings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
    settings.userName = val;
    StorageManager.set('settings', settings);
    this.closeAuthModal();
    this.notifyAuthChanged();
    App.showToast(`👤 已設定訪客名稱：${val}`, 'success');
  }
};

window.AuthManager = AuthManager;
