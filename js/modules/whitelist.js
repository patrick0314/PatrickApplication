/**
 * My App - Admin Whitelist Management Module (管理者權限：白名單管理)
 * Exclusive to Patrick (ADMIN_GOOGLE_IDS).
 * Allows toggling each feature between "全員開放" and "白名單制",
 * and clicking registered Google member names to grant or revoke feature access.
 */
const WhitelistModule = {
  id: 'whitelist',
  name: '白名單',
  icon: 'shield-check',

  state: {
    activeSubTab: 'by_feature', // 'by_feature' | 'by_member'
    memberSearch: '',
    syncStatus: 'idle',         // 'idle' | 'syncing' | 'saving' | 'synced' | 'error' | 'needs_setup'
    lastError: ''
  },

  _initialized: false,
  _saveTimer: null,
  _savingInFlight: false,
  _needsFollowUpSave: false,

  init() {
    if (this._initialized) return;
    this._initialized = true;

    window.addEventListener('myapp:members-updated', () => {
      if (window.App && App.activeTab === 'whitelist') this.renderView();
    });
    window.addEventListener('myapp:whitelist-updated', () => {
      if (window.App && App.activeTab === 'whitelist') this.renderView();
    });
    window.addEventListener('myapp:auth-updated', () => {
      if (window.App && App.activeTab === 'whitelist') this.renderView();
    });
  },

  escapeHtml(str) {
    return window.AuthManager ? AuthManager.escapeHtml(str) : String(str || '');
  },

  getManageableFeatures() {
    const all = (window.DashboardModule && Array.isArray(DashboardModule.features))
      ? DashboardModule.features
      : [];
    return all.filter(f => f.id !== 'whitelist');
  },

  getRegisteredMembers() {
    const raw = window.AuthManager ? AuthManager.getMembers() : [];
    const list = Array.isArray(raw) ? [...raw] : [];

    // Ensure currently signed-in admin appears even if users_db.json hasn't synced yet
    const me = window.AuthManager ? AuthManager.getUser() : null;
    if (me && me.googleId && !list.some(m => String(m.googleId) === String(me.googleId))) {
      list.unshift(me);
    }

    return list.sort((a, b) => {
      const aAdmin = AuthManager.isAdminGoogleId(a.googleId) ? 0 : 1;
      const bAdmin = AuthManager.isAdminGoogleId(b.googleId) ? 0 : 1;
      if (aAdmin !== bAdmin) return aAdmin - bAdmin;
      const aName = (a.nickname || a.name || '').toLowerCase();
      const bName = (b.nickname || b.name || '').toLowerCase();
      return aName.localeCompare(bName, 'zh-Hant');
    });
  },

  getNonAdminMembers() {
    const q = (this.state.memberSearch || '').trim().toLowerCase();
    return this.getRegisteredMembers().filter(m => {
      if (AuthManager.isAdminGoogleId(m.googleId)) return false;
      if (!q) return true;
      const hay = [m.nickname, m.name, m.email, m.googleId].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  },

  getMemberLabel(m) {
    const nick = (m.nickname || '').trim();
    const gName = (m.name || '').trim();
    if (nick && gName && nick.toLowerCase() !== gName.toLowerCase()) {
      return `${nick} (${gName})`;
    }
    return nick || gName || '未命名成員';
  },

  // =========================================================================
  // Cloud Sync & Serialized Save Queue
  // =========================================================================
  async syncAll(showToast = false) {
    if (!window.AuthManager || !AuthManager.isAdmin()) return;
    this.state.syncStatus = 'syncing';
    this.state.lastError = '';
    this.updateSyncStatusUI();

    try {
      await Promise.all([
        AuthManager.fetchMembers(false),
        AuthManager.fetchWhitelist(false)
      ]);
      this.state.syncStatus = 'synced';
      if (showToast) {
        App.showToast('✅ 已同步最新 Google 成員與白名單設定', 'success');
      }
    } catch (err) {
      const isNeedUpdate = err && (err.isNeedsDeploy || (err.message && err.message.includes('Unknown')));
      this.state.syncStatus = isNeedUpdate ? 'needs_setup' : 'error';
      this.state.lastError = err ? err.message : '同步失敗';
      if (showToast) {
        App.showToast(isNeedUpdate ? '請更新部署新版 GAS 後端以啟用白名單同步' : '雲端同步失敗', 'error');
      }
    }
    this.renderView();
  },

  scheduleCloudSave() {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this.state.syncStatus = 'saving';
    this.updateSyncStatusUI();

    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.flushCloudSave();
    }, 350);
  },

  async flushCloudSave() {
    if (this._savingInFlight) {
      this._needsFollowUpSave = true;
      return;
    }
    this._savingInFlight = true;
    this._needsFollowUpSave = false;
    this.state.syncStatus = 'saving';
    this.updateSyncStatusUI();

    try {
      const current = AuthManager.getWhitelist();
      await AuthManager.saveWhitelist(current);
      this.state.syncStatus = 'synced';
      this.state.lastError = '';
    } catch (err) {
      console.warn('[Whitelist] Save failed:', err);
      const isNeedUpdate = err && (err.isNeedsDeploy || (err.message && err.message.includes('Unknown')));
      this.state.syncStatus = isNeedUpdate ? 'needs_setup' : 'error';
      this.state.lastError = err ? err.message : '儲存失敗';
      App.showToast(
        isNeedUpdate
          ? '已暫存本機，請更新部署新版 GAS 後再點同步儲存至雲端'
          : `白名單雲端儲存失敗：${this.state.lastError}`,
        'error'
      );
    } finally {
      this._savingInFlight = false;
      this.updateSyncStatusUI();
      if (this._needsFollowUpSave) {
        this.flushCloudSave();
      }
    }
  },

  // =========================================================================
  // Admin Mutations (Toggle Mode / Toggle Member / Bulk Actions)
  // =========================================================================
  setFeatureMode(featureId, mode) {
    if (!AuthManager.isAdmin()) return;
    if (mode !== 'public' && mode !== 'whitelist') return;

    const wl = AuthManager.normalizeWhitelist(AuthManager.getWhitelist());
    if (!wl.features[featureId]) {
      wl.features[featureId] = { mode, allowedGoogleIds: [] };
    } else {
      wl.features[featureId].mode = mode;
    }

    AuthManager.state.whitelist = wl;
    AuthManager.saveLocalWhitelist();
    if ('vibrate' in navigator) navigator.vibrate(12);

    const feat = this.getManageableFeatures().find(f => f.id === featureId);
    const featName = feat ? feat.name : featureId;
    App.showToast(
      mode === 'public'
        ? `🌐「${featName}」已設為全員開放`
        : `🔒「${featName}」已改為白名單制`,
      'info'
    );

    this.renderView();
    this.scheduleCloudSave();
  },

  toggleMemberAccess(featureId, googleId) {
    if (!AuthManager.isAdmin()) return;
    const gid = String(googleId || '').trim();
    if (!gid || AuthManager.isAdminGoogleId(gid)) return;

    const wl = AuthManager.normalizeWhitelist(AuthManager.getWhitelist());
    if (!wl.features[featureId]) {
      wl.features[featureId] = { mode: 'whitelist', allowedGoogleIds: [] };
    }
    const rule = wl.features[featureId];
    const exists = rule.allowedGoogleIds.includes(gid);
    if (exists) {
      rule.allowedGoogleIds = rule.allowedGoogleIds.filter(id => id !== gid);
    } else {
      rule.allowedGoogleIds.push(gid);
    }

    AuthManager.state.whitelist = wl;
    AuthManager.saveLocalWhitelist();
    if ('vibrate' in navigator) navigator.vibrate(15);

    const feat = this.getManageableFeatures().find(f => f.id === featureId);
    const member = this.getRegisteredMembers().find(m => String(m.googleId) === gid);
    const featName = feat ? feat.name : featureId;
    const memberName = member ? (member.nickname || member.name) : '成員';
    App.showToast(
      exists
        ? `已將「${memberName}」移出「${featName}」白名單`
        : `✅ 已將「${memberName}」加入「${featName}」白名單`,
      exists ? 'info' : 'success'
    );

    this.renderView();
    this.scheduleCloudSave();
  },

  grantAllMembers(featureId) {
    if (!AuthManager.isAdmin()) return;
    const nonAdmins = this.getRegisteredMembers().filter(m => !AuthManager.isAdminGoogleId(m.googleId));
    if (nonAdmins.length === 0) return;

    const wl = AuthManager.normalizeWhitelist(AuthManager.getWhitelist());
    if (!wl.features[featureId]) {
      wl.features[featureId] = { mode: 'whitelist', allowedGoogleIds: [] };
    }
    wl.features[featureId].allowedGoogleIds = nonAdmins.map(m => String(m.googleId));
    AuthManager.state.whitelist = wl;
    AuthManager.saveLocalWhitelist();

    const feat = this.getManageableFeatures().find(f => f.id === featureId);
    App.showToast(`✅ 已將所有成員加入「${feat ? feat.name : featureId}」白名單`, 'success');
    this.renderView();
    this.scheduleCloudSave();
  },

  clearFeatureMembers(featureId) {
    if (!AuthManager.isAdmin()) return;
    const wl = AuthManager.normalizeWhitelist(AuthManager.getWhitelist());
    if (!wl.features[featureId]) return;
    wl.features[featureId].allowedGoogleIds = [];
    AuthManager.state.whitelist = wl;
    AuthManager.saveLocalWhitelist();

    const feat = this.getManageableFeatures().find(f => f.id === featureId);
    App.showToast(`已清空「${feat ? feat.name : featureId}」白名單（僅管理員可用）`, 'info');
    this.renderView();
    this.scheduleCloudSave();
  },

  switchSubTab(tab) {
    this.state.activeSubTab = tab;
    this.renderView();
  },

  handleSearch(val) {
    this.state.memberSearch = val || '';
    const listWrap = document.getElementById('whitelist-dynamic-content');
    if (listWrap) {
      listWrap.innerHTML = this.state.activeSubTab === 'by_feature'
        ? this.renderByFeatureHTML()
        : this.renderByMemberHTML();
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  clearSearch() {
    this.state.memberSearch = '';
    this.renderView();
  },

  // =========================================================================
  // Rendering
  // =========================================================================
  updateSyncStatusUI() {
    const btn = document.getElementById('whitelist-sync-btn');
    if (btn) {
      btn.innerHTML = this.renderSyncIconHTML();
      if (window.lucide) lucide.createIcons();
    }
    const badge = document.getElementById('whitelist-save-status');
    if (badge) {
      badge.innerHTML = this.renderSaveStatusBadgeHTML();
    }
  },

  renderSyncIconHTML() {
    const s = this.state.syncStatus;
    if (s === 'syncing' || s === 'saving') {
      return `<i data-lucide="loader-2" class="w-4 h-4 text-purple-500 animate-spin"></i>`;
    }
    if (s === 'needs_setup' || s === 'error') {
      return `<i data-lucide="cloud-off" class="w-4 h-4 text-amber-500"></i>`;
    }
    return `<i data-lucide="refresh-cw" class="w-4 h-4 text-emerald-500"></i>`;
  },

  renderSaveStatusBadgeHTML() {
    const s = this.state.syncStatus;
    if (s === 'saving') {
      return `<span class="text-[10px] font-bold text-purple-600 dark:text-purple-400">☁️ 正在儲存至 Google Drive...</span>`;
    }
    if (s === 'synced') {
      return `<span class="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">✓ 已與雲端同步</span>`;
    }
    if (s === 'needs_setup') {
      return `<span class="text-[10px] font-bold text-amber-600 dark:text-amber-400">⚠️ 需更新 GAS 部署才能雲端同步</span>`;
    }
    if (s === 'error') {
      return `<span class="text-[10px] font-bold text-red-500">⚠️ 雲端同步異常，點右上角重試</span>`;
    }
    return `<span class="text-[10px] font-semibold text-slate-400">點選 Google 名稱即時開通或移除權限</span>`;
  },

  renderFeatureIconHTML(feat) {
    if (feat.image) {
      return `
        <div class="w-10 h-10 rounded-xl ${feat.imageSquare ? '' : 'bg-slate-100 dark:bg-slate-700/80 p-0.5'} flex items-center justify-center shadow-sm overflow-hidden shrink-0">
          <img src="${feat.image}" alt="${this.escapeHtml(feat.name)}" class="w-full h-full ${feat.imageSquare ? 'rounded-xl' : 'rounded-full'} object-cover" />
        </div>
      `;
    }
    return `
      <div class="w-10 h-10 rounded-xl bg-gradient-to-tr ${feat.gradient || 'from-indigo-700 to-violet-700'} text-white flex items-center justify-center text-lg shadow-sm shrink-0">
        ${feat.emoji || '✨'}
      </div>
    `;
  },

  renderMemberAvatarHTML(m, sizeClass = 'w-5 h-5') {
    const initial = this.escapeHtml((m.nickname || m.name || '?').slice(0, 1));
    if (m.avatar) {
      return `<img src="${this.escapeHtml(m.avatar)}" alt="" referrerpolicy="no-referrer" class="${sizeClass} rounded-full object-cover shrink-0" />`;
    }
    return `<span class="${sizeClass} rounded-full bg-indigo-500/90 text-white text-[10px] font-black flex items-center justify-center shrink-0">${initial}</span>`;
  },

  renderFeatureCardHTML(feat) {
    const rule = AuthManager.getFeatureRule(feat.id);
    const isPublic = rule.mode === 'public';
    const allowedSet = new Set((rule.allowedGoogleIds || []).map(String));
    const allNonAdmins = this.getRegisteredMembers().filter(m => !AuthManager.isAdminGoogleId(m.googleId));
    const filteredNonAdmins = this.getNonAdminMembers();
    const allowedCount = allNonAdmins.filter(m => allowedSet.has(String(m.googleId))).length;

    return `
      <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3.5">
        <!-- Feature Header & Mode Switch -->
        <div class="flex items-start justify-between gap-2.5">
          <div class="flex items-center space-x-3 min-w-0">
            ${this.renderFeatureIconHTML(feat)}
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <h3 class="text-sm font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(feat.name)}</h3>
                <span class="text-[9px] ${feat.badgeClass || ''} font-bold px-1.5 py-0.5 rounded-full">
                  ${this.escapeHtml(feat.category || '')}
                </span>
              </div>
              <p class="text-[11px] font-semibold mt-0.5 ${isPublic ? 'text-blue-600 dark:text-blue-400' : 'text-purple-600 dark:text-purple-400'}">
                ${isPublic
                  ? '🌐 全員開放（所有 Google 登入者可用）'
                  : `🔒 白名單制（已開通 ${allowedCount} 位成員 + Patrick）`
                }
              </p>
            </div>
          </div>
        </div>

        <!-- Mode Toggle Pills -->
        <div class="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-700/60">
          <button
            onclick="WhitelistModule.setFeatureMode('${feat.id}', 'whitelist')"
            class="py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold transition tap-scale flex items-center justify-center gap-1 ${
              !isPublic
                ? 'bg-white dark:bg-slate-800 text-purple-600 dark:text-purple-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400'
            }"
          >
            <i data-lucide="lock" class="w-3 h-3"></i>
            <span>僅限白名單</span>
          </button>
          <button
            onclick="WhitelistModule.setFeatureMode('${feat.id}', 'public')"
            class="py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold transition tap-scale flex items-center justify-center gap-1 ${
              isPublic
                ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400'
            }"
          >
            <i data-lucide="globe" class="w-3 h-3"></i>
            <span>全員開放</span>
          </button>
        </div>

        ${isPublic ? `
          <div class="px-3 py-2.5 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/40 text-[11px] text-blue-700 dark:text-blue-300 leading-relaxed">
            目前所有已登入 Google 帳號的使用者皆預設擁有此功能權限。若需限制特定成員使用，請點擊上方「僅限白名單」。
          </div>
        ` : `
          <div class="space-y-2.5">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                點選 Google 名稱加入／移除白名單
              </span>
              ${allNonAdmins.length > 0 ? `
                <div class="flex items-center gap-2">
                  <button
                    onclick="WhitelistModule.grantAllMembers('${feat.id}')"
                    class="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 hover:underline tap-scale"
                  >
                    全選
                  </button>
                  <span class="text-slate-300 dark:text-slate-600 text-[10px]">|</span>
                  <button
                    onclick="WhitelistModule.clearFeatureMembers('${feat.id}')"
                    class="text-[10px] font-extrabold text-slate-400 hover:text-red-500 tap-scale"
                  >
                    清空
                  </button>
                </div>
              ` : ''}
            </div>

            <div class="flex flex-wrap gap-2">
              <!-- Permanent Admin Chip -->
              <span class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-purple-50 dark:bg-purple-950/50 border border-purple-200/80 dark:border-purple-800/60 text-[11px] font-extrabold text-purple-700 dark:text-purple-300">
                <span>👑</span>
                <span>Patrick（管理員）</span>
              </span>

              ${filteredNonAdmins.map(m => {
                const gid = String(m.googleId);
                const allowed = allowedSet.has(gid);
                return `
                  <button
                    onclick="WhitelistModule.toggleMemberAccess('${feat.id}', '${this.escapeHtml(gid)}')"
                    class="tap-scale inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-2xl text-[11px] font-bold transition border ${
                      allowed
                        ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm shadow-emerald-500/25'
                        : 'bg-slate-50 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                    }"
                  >
                    ${this.renderMemberAvatarHTML(m, 'w-5 h-5')}
                    <span class="max-w-[160px] truncate">${this.escapeHtml(this.getMemberLabel(m))}</span>
                    <span class="text-[11px] font-black ml-0.5">${allowed ? '✓' : '+'}</span>
                  </button>
                `;
              }).join('')}
            </div>

            ${allNonAdmins.length === 0 ? `
              <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-700 text-[11px] text-slate-400 text-center">
                目前尚無其他已登入的 Google 帳號；好友登入 App 後，其名稱將自動顯示於此供您點選開通。
              </div>
            ` : (filteredNonAdmins.length === 0 ? `
              <p class="text-[11px] text-slate-400">找不到符合「${this.escapeHtml(this.state.memberSearch)}」的 Google 成員</p>
            ` : '')}
          </div>
        `}
      </div>
    `;
  },

  renderByFeatureHTML() {
    const features = this.getManageableFeatures();
    const restrictedFeatures = features.filter(f => AuthManager.getFeatureRule(f.id).mode !== 'public');
    const publicFeatures = features.filter(f => AuthManager.getFeatureRule(f.id).mode === 'public');

    return `
      <div class="space-y-5">
        ${restrictedFeatures.length > 0 ? `
          <div class="space-y-2.5">
            <div class="flex items-center justify-between px-1">
              <h2 class="text-xs font-extrabold text-purple-600 dark:text-purple-400 flex items-center gap-1.5">
                <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                <span>白名單管制功能（${restrictedFeatures.length}）</span>
              </h2>
            </div>
            <div class="space-y-3">
              ${restrictedFeatures.map(f => this.renderFeatureCardHTML(f)).join('')}
            </div>
          </div>
        ` : ''}

        ${publicFeatures.length > 0 ? `
          <div class="space-y-2.5">
            <div class="flex items-center justify-between px-1">
              <h2 class="text-xs font-extrabold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                <i data-lucide="globe" class="w-3.5 h-3.5"></i>
                <span>全員開放功能（${publicFeatures.length}）</span>
              </h2>
            </div>
            <div class="space-y-3">
              ${publicFeatures.map(f => this.renderFeatureCardHTML(f)).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  },

  renderByMemberHTML() {
    const features = this.getManageableFeatures();
    const allMembers = this.getRegisteredMembers();
    const q = (this.state.memberSearch || '').trim().toLowerCase();
    const filtered = allMembers.filter(m => {
      if (!q) return true;
      const hay = [m.nickname, m.name, m.email, m.googleId].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      return `
        <div class="p-8 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-center space-y-2">
          <div class="text-2xl">🔍</div>
          <p class="text-xs font-bold text-slate-600 dark:text-slate-300">找不到符合的 Google 成員</p>
        </div>
      `;
    }

    return `
      <div class="space-y-3">
        ${filtered.map(m => {
          const gid = String(m.googleId);
          const isAdm = AuthManager.isAdminGoogleId(gid);
          const label = this.getMemberLabel(m);
          return `
            <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-3 min-w-0">
                  ${this.renderMemberAvatarHTML(m, 'w-10 h-10')}
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <span class="text-sm font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(label)}</span>
                      ${isAdm ? `<span class="px-1.5 py-0.5 rounded-full bg-purple-100 dark:bg-purple-950/70 text-purple-600 dark:text-purple-400 text-[9px] font-extrabold shrink-0">👑 管理員</span>` : ''}
                    </div>
                    ${m.email ? `<p class="text-[10px] text-slate-400 truncate">${this.escapeHtml(m.email)}</p>` : ''}
                  </div>
                </div>
              </div>

              ${isAdm ? `
                <div class="px-3 py-2 rounded-2xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/60 dark:border-purple-800/40 text-[11px] font-bold text-purple-700 dark:text-purple-300">
                  👑 管理者帳號永久擁有所有功能與白名單管理權限
                </div>
              ` : `
                <div class="flex flex-wrap gap-2">
                  ${features.map(feat => {
                    const rule = AuthManager.getFeatureRule(feat.id);
                    const isPublic = rule.mode === 'public';
                    const allowed = isPublic || (rule.allowedGoogleIds || []).map(String).includes(gid);

                    if (isPublic) {
                      return `
                        <button
                          onclick="App.showToast('「${this.escapeHtml(feat.name)}」目前為全員開放，如需單獨控管請至「依功能設定」切換為白名單制', 'info')"
                          class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-800/50 text-[11px] font-bold text-blue-600 dark:text-blue-400 tap-scale"
                        >
                          <span>${feat.emoji || '✨'}</span>
                          <span>${this.escapeHtml(feat.name)}</span>
                          <span class="text-[9px] opacity-80">預設開放</span>
                        </button>
                      `;
                    }

                    return `
                      <button
                        onclick="WhitelistModule.toggleMemberAccess('${feat.id}', '${this.escapeHtml(gid)}')"
                        class="tap-scale inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl text-[11px] font-bold transition border ${
                          allowed
                            ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm shadow-emerald-500/25'
                            : 'bg-slate-50 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                        }"
                      >
                        <span>${feat.emoji || '✨'}</span>
                        <span>${this.escapeHtml(feat.name)}</span>
                        <span class="font-black">${allowed ? '✓' : '+'}</span>
                      </button>
                    `;
                  }).join('')}
                </div>
              `}
            </div>
          `;
        }).join('')}
      </div>
    `;
  },

  render() {
    this.init();

    if (!window.AuthManager || !AuthManager.isAdmin()) {
      return `
        <div class="pb-24 pt-10 fade-in">
          <div class="p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-center space-y-4 shadow-sm">
            <div class="w-14 h-14 mx-auto rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center text-2xl">
              🛡️
            </div>
            <div class="space-y-1">
              <h2 class="text-base font-black text-slate-900 dark:text-white">僅限管理者使用</h2>
              <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                白名單管理屬於管理者權限，僅開放管理員 Patrick 存取。
              </p>
            </div>
            <button
              onclick="App.switchTab('dashboard')"
              class="px-5 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-extrabold tap-scale shadow-md shadow-indigo-600/20"
            >
              返回首頁
            </button>
          </div>
        </div>
      `;
    }

    const totalMembers = this.getRegisteredMembers().length;

    return `
      <div class="pb-24 space-y-3.5 fade-in">
        <!-- Top Header -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center space-x-2.5 min-w-0">
            <button
              onclick="App.switchTab('dashboard')"
              class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale shrink-0"
              title="返回首頁"
            >
              <i data-lucide="chevron-left" class="w-5 h-5"></i>
            </button>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <h1 class="text-base font-black text-slate-900 dark:text-white tracking-tight truncate">
                  白名單管理
                </h1>
                <span class="px-1.5 py-0.5 rounded-full bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200/60 dark:border-purple-800/50 text-[9px] font-extrabold shrink-0">
                  管理者權限
                </span>
              </div>
              <p class="text-[10px] font-semibold text-slate-400 truncate">
                已註冊 ${totalMembers} 位 Google 成員 · 控制各功能開通權限
              </p>
            </div>
          </div>

          <button
            id="whitelist-sync-btn"
            onclick="WhitelistModule.syncAll(true)"
            class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center shadow-sm tap-scale shrink-0"
            title="重新同步成員與白名單"
          >
            ${this.renderSyncIconHTML()}
          </button>
        </div>

        <!-- View Mode Tabs -->
        <div class="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/50 dark:border-slate-700/50">
          <button
            onclick="WhitelistModule.switchSubTab('by_feature')"
            class="py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center space-x-1.5 transition-all tap-scale ${
              this.state.activeSubTab === 'by_feature'
                ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400'
            }"
          >
            <i data-lucide="layout-grid" class="w-3.5 h-3.5"></i>
            <span>依功能設定</span>
          </button>
          <button
            onclick="WhitelistModule.switchSubTab('by_member')"
            class="py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center space-x-1.5 transition-all tap-scale ${
              this.state.activeSubTab === 'by_member'
                ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400'
            }"
          >
            <i data-lucide="users" class="w-3.5 h-3.5"></i>
            <span>依成員檢視</span>
          </button>
        </div>

        <!-- Member Search + Sync Status -->
        <div class="space-y-1.5">
          <div class="relative">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="text"
              id="whitelist-member-search"
              value="${this.escapeHtml(this.state.memberSearch)}"
              oninput="WhitelistModule.handleSearch(this.value)"
              placeholder="搜尋 Google 名稱或暱稱..."
              class="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500/25 focus:border-purple-400 shadow-sm"
            />
            ${this.state.memberSearch ? `
              <button
                onclick="WhitelistModule.clearSearch()"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center tap-scale"
              >
                <i data-lucide="x" class="w-3.5 h-3.5"></i>
              </button>
            ` : ''}
          </div>
          <div id="whitelist-save-status" class="px-1">
            ${this.renderSaveStatusBadgeHTML()}
          </div>
        </div>

        <!-- Dynamic Cards -->
        <div id="whitelist-dynamic-content">
          ${this.state.activeSubTab === 'by_feature' ? this.renderByFeatureHTML() : this.renderByMemberHTML()}
        </div>
      </div>
    `;
  },

  renderView() {
    const container = document.getElementById('module-content');
    if (!container || !window.App || App.activeTab !== 'whitelist') return;
    container.innerHTML = this.render();
    if (window.lucide) lucide.createIcons();
  }
};

window.WhitelistModule = WhitelistModule;
