/**
 * My App Main Controller
 * Modular Registry, Navigation, Theme, and Notification Management
 */
const App = {
  APP_VERSION: 'v87',
  activeTab: 'dashboard',
  _loadedAssets: {},
  _loadedModules: {},
  _loadingModules: {},
  _pendingRoute: null,
  _lightboxState: null,
  _modalBackStack: [],
  _suppressNextPopstate: false,
  pwa: {
    deferredPrompt: null,
    swReg: null,
    waitingWorker: null
  },

  // Lazy-loaded feature module dependency manifest (keeps initial boot < 85KB!)
  MODULE_DEPS: {
    werewolf: {
      global: 'WerewolfModule',
      scripts: ['js/vendor/mqtt.min.js', 'js/vendor/qrcode.min.js', 'js/mp-helper.js', 'js/modules/werewolf.js']
    },
    codenames: {
      global: 'CodenamesModule',
      scripts: ['js/vendor/mqtt.min.js', 'js/vendor/qrcode.min.js', 'js/mp-helper.js', 'js/modules/codenames.js']
    },
    arthur: {
      global: 'ArthurModule',
      scripts: ['js/vendor/mqtt.min.js', 'js/vendor/qrcode.min.js', 'js/mp-helper.js', 'js/modules/arthur.js']
    },
    colortone: {
      global: 'ColorToneModule',
      scripts: ['js/vendor/mqtt.min.js', 'js/vendor/qrcode.min.js', 'js/mp-helper.js', 'js/modules/colortone.js']
    },
    hiddenword: {
      global: 'HiddenWordModule',
      scripts: ['js/vendor/mqtt.min.js', 'js/vendor/qrcode.min.js', 'js/mp-helper.js', 'js/modules/hiddenword.js']
    },
    larp: {
      global: 'LarpModule',
      scripts: ['js/modules/larp.js']
    },
    pokelids: {
      global: 'PokelidsModule',
      styles: [
        'js/vendor/leaflet.css',
        'js/vendor/MarkerCluster.css'
      ],
      scripts: [
        'js/vendor/leaflet.js',
        'js/vendor/leaflet.markercluster.js',
        'js/modules/pokelids.js'
      ]
    },
    pokecenters: {
      global: 'PokecentersModule',
      styles: [
        'js/vendor/leaflet.css',
        'js/vendor/MarkerCluster.css'
      ],
      scripts: [
        'js/vendor/leaflet.js',
        'js/vendor/leaflet.markercluster.js',
        'js/modules/pokecenters.js'
      ]
    },
    pokopia: {
      global: 'PokopiaModule',
      scripts: ['js/modules/pokopia.js']
    },
    whitelist: {
      global: 'WhitelistModule',
      scripts: ['js/modules/whitelist.js']
    }
  },

  // Primary Bottom Nav Tab IDs
  navTabs: ['dashboard', 'settings'],

  modules: [
    {
      id: 'dashboard',
      name: '首頁',
      icon: 'layout-grid',
      render: () => DashboardModule.render(),
      init: () => DashboardModule.init()
    },
    {
      id: 'werewolf',
      name: '一夜狼人殺',
      icon: 'moon',
      render: () => WerewolfModule.render(),
      init: () => WerewolfModule.init()
    },
    {
      id: 'codenames',
      name: '機密代號',
      icon: 'key',
      render: () => CodenamesModule.render(),
      init: () => CodenamesModule.init()
    },
    {
      id: 'arthur',
      name: '亞瑟傳奇',
      icon: 'shield',
      render: () => ArthurModule.render(),
      init: () => ArthurModule.init()
    },
    {
      id: 'colortone',
      name: '色感挑戰',
      icon: 'palette',
      render: () => ColorToneModule.render(),
      init: () => ColorToneModule.init()
    },
    {
      id: 'hiddenword',
      name: '關鍵字猜謎',
      icon: 'brain',
      render: () => HiddenWordModule.render(),
      init: () => HiddenWordModule.init()
    },
    {
      id: 'larp',
      name: '劇本殺紀錄',
      icon: 'book-open',
      render: () => LarpModule.render(),
      init: () => LarpModule.init()
    },
    {
      id: 'pokelids',
      name: '寶可夢井蓋',
      icon: 'map-pin',
      render: () => PokelidsModule.render(),
      init: () => PokelidsModule.init()
    },
    {
      id: 'pokecenters',
      name: '寶可夢中心',
      icon: 'store',
      render: () => PokecentersModule.render(),
      init: () => PokecentersModule.init()
    },
    {
      id: 'pokopia',
      name: 'Pokopia 家具',
      icon: 'armchair',
      render: () => PokopiaModule.render(),
      init: () => PokopiaModule.init()
    },
    {
      id: 'whitelist',
      name: '白名單',
      icon: 'shield-check',
      render: () => WhitelistModule.render(),
      init: () => WhitelistModule.init()
    },
    {
      id: 'settings',
      name: '設定',
      icon: 'settings',
      render: () => SettingsModule.render()
    }
  ],

  init() {
    StorageManager.init();
    if (window.AuthManager) AuthManager.init();
    this.applyTheme();
    this.updateHeader();
    this.initErrorBoundary();
    this.initScrollHelpers();
    this.initPwaInstall();
    this.initOfflineMonitor();
    this.registerServiceWorker();

    setInterval(() => this.updateHeader(), 30000);

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      const settings = StorageManager.get('settings', {});
      if (settings.theme === 'system') {
        this.applyTheme();
      }
    });

    this.handleInitialRoute();
    this.render();
    this.scheduleFavoritePrefetch();

    window.addEventListener('popstate', () => {
      if (this._suppressNextPopstate) {
        this._suppressNextPopstate = false;
        return;
      }
      if (this._modalBackStack.length > 0) {
        const top = this._modalBackStack.pop();
        try {
          if (top && typeof top.closeFn === 'function') top.closeFn(true);
        } catch (e) {}
        return;
      }
      this.handleRouteUpdate();
    });
    window.addEventListener('hashchange', () => this.handleRouteUpdate());

    window.addEventListener('myapp:storage-updated', () => {
      this.updateHeader();
      this.updateBadges();
    });

    window.addEventListener('myapp:data-cleared', () => {
      this.updateHeader();
      this.render();
    });
  },

  parseRoute() {
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (hash) {
        const [pathPart, queryPart] = hash.split('?');
        const segments = pathPart.split('/').filter(Boolean);
        const tab = segments[0] ? segments[0].toLowerCase() : null;
        const subId = segments[1] ? decodeURIComponent(segments[1]) : null;
        let queryScript = null;
        let roomCode = null;
        if (queryPart) {
          const params = new URLSearchParams(queryPart);
          queryScript = params.get('script') || params.get('id');
          roomCode = params.get('room');
        }
        return { tab, scriptId: subId || queryScript, roomCode };
      }

      const searchParams = new URLSearchParams(window.location.search);
      const searchScript = searchParams.get('script') || searchParams.get('id');
      const searchTab = searchParams.get('tab');
      const searchRoom = searchParams.get('room');
      if (searchScript) {
        return { tab: searchTab ? searchTab.toLowerCase() : 'larp', scriptId: searchScript, roomCode: searchRoom };
      }
      if (searchTab) {
        return { tab: searchTab.toLowerCase(), scriptId: null, roomCode: searchRoom };
      }
    } catch (e) {
      console.warn('[Router] Failed to parse route:', e);
    }
    return null;
  },

  isModuleLoaded(moduleId) {
    const dep = this.MODULE_DEPS[moduleId];
    if (!dep) return true;
    return !!(this._loadedModules[moduleId] || window[dep.global]);
  },

  loadStyleOnce(href) {
    if (this._loadedAssets[href]) return this._loadedAssets[href];
    const finalHref = href.startsWith('http') ? href : `${href}?v=${this.APP_VERSION}`;
    const p = new Promise((resolve) => {
      if (document.querySelector(`link[data-lazy-href="${href}"]`) || document.querySelector(`link[href="${href}"]`)) {
        resolve();
        return;
      }
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = finalHref;
      link.dataset.lazyHref = href;
      if (href.startsWith('http')) link.crossOrigin = 'anonymous';
      link.onload = () => resolve();
      link.onerror = () => resolve();
      document.head.appendChild(link);
    });
    this._loadedAssets[href] = p;
    return p;
  },

  loadScriptOnce(src) {
    if (this._loadedAssets[src]) return this._loadedAssets[src];
    const finalSrc = src.startsWith('http') ? src : `${src}?v=${this.APP_VERSION}`;
    const p = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-lazy-src="${src}"]`);
      if (existing) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = finalSrc;
      s.dataset.lazySrc = src;
      if (src.startsWith('http')) s.crossOrigin = 'anonymous';
      s.onload = () => resolve();
      s.onerror = () => {
        delete this._loadedAssets[src];
        reject(new Error(`Failed to load ${src}`));
      };
      document.head.appendChild(s);
    });
    this._loadedAssets[src] = p;
    return p;
  },

  async loadModule(moduleId) {
    const dep = this.MODULE_DEPS[moduleId];
    if (!dep || this._loadedModules[moduleId] || window[dep.global]) return true;
    if (this._loadingModules[moduleId]) return this._loadingModules[moduleId];

    const promise = (async () => {
      if (Array.isArray(dep.styles)) {
        await Promise.all(dep.styles.map(href => this.loadStyleOnce(href)));
      }
      for (const src of (dep.scripts || [])) {
        await this.loadScriptOnce(src);
      }
      this._loadedModules[moduleId] = true;
      return true;
    })().finally(() => {
      delete this._loadingModules[moduleId];
    });

    this._loadingModules[moduleId] = promise;
    return promise;
  },

  applyRouteToLoadedModule(tab, route) {
    if (!route) return;
    if (tab === 'larp' && window.LarpModule) {
      if (route.scriptId) {
        LarpModule.state.currentView = 'detail';
        LarpModule.state.selectedScriptId = route.scriptId;
      } else if (LarpModule.state.currentView !== 'list') {
        LarpModule.state.currentView = 'list';
      }
    } else if (tab === 'pokelids' && window.PokelidsModule) {
      if (route.scriptId) {
        PokelidsModule.state.currentView = 'detail';
        PokelidsModule.state.selectedLidId = route.scriptId;
      } else if (PokelidsModule.state.currentView === 'detail') {
        PokelidsModule.state.currentView = PokelidsModule.state.activeSubTab || 'map';
      }
    } else if (tab === 'pokecenters' && window.PokecentersModule) {
      if (route.scriptId) {
        PokecentersModule.state.currentView = 'detail';
        PokecentersModule.state.selectedCenterId = route.scriptId;
      } else if (PokecentersModule.state.currentView === 'detail') {
        PokecentersModule.state.currentView = PokecentersModule.state.activeSubTab || 'map';
      }
    } else if (route.roomCode) {
      const dep = this.MODULE_DEPS[tab];
      const modGlobal = dep ? window[dep.global] : null;
      if (modGlobal && typeof modGlobal.autoJoinRoom === 'function') {
        setTimeout(() => modGlobal.autoJoinRoom(route.roomCode), 80);
      }
    }
  },

  handleInitialRoute() {
    const route = this.parseRoute();
    if (!route || !route.tab) return;

    const targetModule = this.modules.find(m => m.id === route.tab);
    if (targetModule) {
      this.activeTab = targetModule.id;
      this._pendingRoute = route;
      if (this.isModuleLoaded(targetModule.id)) {
        this.applyRouteToLoadedModule(targetModule.id, route);
        this._pendingRoute = null;
      }
    }
  },

  handleRouteUpdate() {
    const route = this.parseRoute();
    const targetTab = (route && route.tab && this.modules.some(m => m.id === route.tab)) ? route.tab : 'dashboard';

    this.activeTab = targetTab;
    this._pendingRoute = route;

    if (this.isModuleLoaded(targetTab)) {
      this.applyRouteToLoadedModule(targetTab, route);
      this._pendingRoute = null;
    }
    this.render();
    this.scrollToTop(false);
  },

  getDisplayName() {
    const settings = window.StorageManager ? StorageManager.get('settings', {}) : {};
    const raw = (settings && settings.userName) ? String(settings.userName).trim() : '';
    if (raw && raw !== 'default') return raw;
    if (window.AuthManager && AuthManager.isGoogleLoggedIn()) {
      const u = AuthManager.getUser();
      const gName = (u && (u.nickname || u.name)) ? String(u.nickname || u.name).trim() : '';
      if (gName) return gName;
    }
    return '玩家';
  },

  getActiveMultiplayerSession() {
    const tab = this.activeTab;
    if (tab === 'werewolf' && window.WerewolfModule && WerewolfModule.state && WerewolfModule.state.roomId && WerewolfModule.state.currentView !== 'lobby') {
      return {
        roomId: WerewolfModule.state.roomId,
        leave: () => {
          if (typeof WerewolfModule.leaveRoom === 'function') WerewolfModule.leaveRoom(true);
        }
      };
    }
    if (tab === 'codenames' && window.CodenamesModule && CodenamesModule.state && CodenamesModule.state.roomId && CodenamesModule.state.currentView !== 'lobby') {
      return {
        roomId: CodenamesModule.state.roomId,
        leave: () => {
          if (typeof CodenamesModule.leaveRoom === 'function') CodenamesModule.leaveRoom(true);
        }
      };
    }
    if (tab === 'arthur' && window.ArthurModule && ArthurModule.state && ArthurModule.state.roomId && ArthurModule.state.currentView !== 'lobby') {
      return {
        roomId: ArthurModule.state.roomId,
        leave: () => {
          if (typeof ArthurModule.leaveRoom === 'function') ArthurModule.leaveRoom(true);
        }
      };
    }
    if (tab === 'colortone' && window.ColorToneModule && ColorToneModule.state && ColorToneModule.state.roomId && ColorToneModule.state.playMode === 'mp' && ColorToneModule.state.currentView !== 'home') {
      return {
        roomId: ColorToneModule.state.roomId,
        leave: () => {
          if (typeof ColorToneModule.disconnectRoom === 'function') ColorToneModule.disconnectRoom(false);
        }
      };
    }
    if (tab === 'hiddenword' && window.HiddenWordModule && HiddenWordModule.state && HiddenWordModule.state.roomId && ['mp_room', 'mp_play', 'mp_result'].includes(HiddenWordModule.state.currentView)) {
      return {
        roomId: HiddenWordModule.state.roomId,
        leave: () => {
          if (typeof HiddenWordModule.disconnectRoom === 'function') HiddenWordModule.disconnectRoom(false);
        }
      };
    }
    return null;
  },

  cleanupModuleOnLeave(tabId) {
    if (tabId === 'pokelids' && window.PokelidsModule && typeof PokelidsModule.destroyMap === 'function') {
      PokelidsModule.destroyMap();
    } else if (tabId === 'pokecenters' && window.PokecentersModule && typeof PokecentersModule.destroyMap === 'function') {
      PokecentersModule.destroyMap();
    } else if (tabId === 'colortone' && window.ColorToneModule && typeof ColorToneModule.disconnectRoom === 'function') {
      ColorToneModule.disconnectRoom(false);
    } else if (tabId === 'hiddenword' && window.HiddenWordModule && typeof HiddenWordModule.disconnectRoom === 'function') {
      HiddenWordModule.disconnectRoom(false);
    }
    if (window.MpRoomHelper && ['werewolf', 'codenames', 'arthur', 'colortone', 'hiddenword'].includes(tabId)) {
      MpRoomHelper.releaseWakeLock(tabId);
    }
  },

  // =========================================================================
  // Unified Scroll Helpers (#module-content + window) & Back-to-Top Button
  // =========================================================================
  getScrollContainer() {
    return document.getElementById('module-content');
  },

  getScrollTop() {
    const main = this.getScrollContainer();
    return (main && main.scrollTop > 0) ? main.scrollTop : (window.scrollY || 0);
  },

  scrollToTop(smooth = false) {
    const main = this.getScrollContainer();
    const behavior = smooth ? 'smooth' : 'auto';
    if (main) {
      try { main.scrollTo({ top: 0, behavior }); } catch (e) { main.scrollTop = 0; }
    }
    try { window.scrollTo({ top: 0, behavior }); } catch (e) { window.scrollTo(0, 0); }
    this.updateBackToTopVisibility();
  },

  restoreScrollTop(pos = 0) {
    const y = Math.max(0, Number(pos) || 0);
    const main = this.getScrollContainer();
    requestAnimationFrame(() => {
      if (main) main.scrollTop = y;
      if (y > 0 && (!main || main.scrollTop === 0)) window.scrollTo(0, y);
      this.updateBackToTopVisibility();
    });
  },

  updateBackToTopVisibility() {
    const btn = document.getElementById('global-back-to-top');
    if (!btn) return;
    const isSubModule = !this.navTabs.includes(this.activeTab);
    const scrolled = this.getScrollTop() > 380;
    btn.classList.toggle('hidden', !scrolled);
    btn.classList.toggle('bottom-20', !isSubModule);
    btn.classList.toggle('bottom-6', isSubModule);
  },

  initScrollHelpers() {
    const onScroll = () => this.updateBackToTopVisibility();
    const main = this.getScrollContainer();
    if (main) main.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
  },

  // =========================================================================
  // Lightweight Global Error Boundary (Prevents silent mobile freezes)
  // =========================================================================
  initErrorBoundary() {
    if (this._errorBoundaryBound) return;
    this._errorBoundaryBound = true;
    let lastErrorToastAt = 0;

    const notifyGracefully = (err) => {
      const msg = String((err && (err.message || err.reason?.message || err.reason)) || err || '');
      if (!msg || /ResizeObserver|Script error|cancelled|AbortError/i.test(msg)) return;
      console.error('[MyApp Guard]', err);
      const now = Date.now();
      if (now - lastErrorToastAt > 6000) {
        lastErrorToastAt = now;
        this.showToast('⚠️ 發生暫時性異常，已自動保護畫面', 'error');
      }
    };

    window.addEventListener('error', (e) => notifyGracefully(e.error || e.message));
    window.addEventListener('unhandledrejection', (e) => notifyGracefully(e.reason));
  },

  // =========================================================================
  // Offline Mode Indicator Banner
  // =========================================================================
  initOfflineMonitor() {
    const syncBanner = (showRestoredToast = false) => {
      const banner = document.getElementById('pwa-offline-banner');
      const isOffline = navigator.onLine === false;
      if (banner) {
        banner.classList.toggle('hidden', !isOffline);
      }
      if (!isOffline && showRestoredToast) {
        this.showToast('🌐 已恢復網路連線', 'success');
      }
    };

    syncBanner(false);
    window.addEventListener('offline', () => syncBanner(false));
    window.addEventListener('online', () => syncBanner(true));
  },

  // =========================================================================
  // Idle Prefetch of Favorite Feature Modules (0ms switch after idle!)
  // =========================================================================
  scheduleFavoritePrefetch() {
    if (navigator.onLine === false) return;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) return;

    const runPrefetch = async () => {
      if (navigator.onLine === false) return;
      const favs = window.StorageManager ? StorageManager.get('favorites', []) : [];
      if (!Array.isArray(favs) || favs.length === 0) return;

      const targets = favs
        .filter(id => this.MODULE_DEPS[id] && !this.isModuleLoaded(id))
        .filter(id => !window.AuthManager || AuthManager.canAccessFeature(id))
        .slice(0, 3);

      for (const id of targets) {
        if (navigator.onLine === false) break;
        try {
          await this.loadModule(id);
        } catch (e) {}
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => runPrefetch(), { timeout: 3500 });
    } else {
      setTimeout(runPrefetch, 2000);
    }
  },

  // =========================================================================
  // Zero-Asset Web Audio Sound Effects (Great tactile feedback on iOS!)
  // =========================================================================
  sound: {
    _ctx: null,

    isEnabled() {
      const settings = window.StorageManager ? StorageManager.get('settings', {}) : {};
      return settings.soundEnabled !== false;
    },

    getContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this._ctx) {
        try { this._ctx = new AudioCtx(); } catch (e) { return null; }
      }
      if (this._ctx.state === 'suspended') {
        this._ctx.resume().catch(() => {});
      }
      return this._ctx;
    },

    tone(ctx, freq, startOffset, duration, type = 'sine', gainPeak = 0.08) {
      const now = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },

    play(kind = 'tap', force = false) {
      if (!force && !this.isEnabled()) return;
      const ctx = this.getContext();
      if (!ctx) return;
      try {
        if (kind === 'tap') {
          this.tone(ctx, 680, 0, 0.045, 'triangle', 0.05);
        } else if (kind === 'tick') {
          this.tone(ctx, 920, 0, 0.055, 'sine', 0.07);
        } else if (kind === 'join') {
          this.tone(ctx, 523.25, 0, 0.11, 'sine', 0.07);
          this.tone(ctx, 659.25, 0.09, 0.15, 'sine', 0.08);
        } else if (kind === 'reveal') {
          this.tone(ctx, 440, 0, 0.12, 'triangle', 0.06);
          this.tone(ctx, 554.37, 0.08, 0.14, 'triangle', 0.06);
          this.tone(ctx, 659.25, 0.16, 0.22, 'sine', 0.07);
        } else if (kind === 'success') {
          this.tone(ctx, 523.25, 0, 0.10, 'triangle', 0.07);
          this.tone(ctx, 659.25, 0.08, 0.10, 'triangle', 0.07);
          this.tone(ctx, 783.99, 0.16, 0.12, 'triangle', 0.08);
          this.tone(ctx, 1046.5, 0.25, 0.26, 'sine', 0.08);
        } else if (kind === 'alert') {
          this.tone(ctx, 392, 0, 0.14, 'sawtooth', 0.05);
          this.tone(ctx, 293.66, 0.14, 0.22, 'sawtooth', 0.05);
        }
      } catch (e) {}
    }
  },

  goBackHome() {
    const activeMp = this.getActiveMultiplayerSession();
    if (activeMp) {
      this.confirm({
        title: '確定要退出多人房間嗎？',
        message: `您目前正在房間 #${activeMp.roomId} 進行中，返回首頁將會離開此房間。`,
        confirmText: '退出並返回首頁',
        cancelText: '繼續留在房間',
        isDestructive: true,
        onConfirm: () => {
          try { activeMp.leave(); } catch (e) {}
          this.switchTab('dashboard', true);
        }
      });
      return;
    }
    this.cleanupModuleOnLeave(this.activeTab);
    this.switchTab('dashboard', true);
  },

  updateHeader() {
    const displayName = this.getDisplayName();
    const isSubModule = !this.navTabs.includes(this.activeTab);
    const currentModule = this.modules.find(m => m.id === this.activeTab);
    const leftEl = document.getElementById('app-header-left');
    if (leftEl) {
      if (isSubModule && currentModule) {
        leftEl.innerHTML = `
          <button
            onclick="App.goBackHome()"
            class="tap-scale flex items-center gap-1 pr-2 py-1 -ml-1 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            title="返回首頁"
          >
            <i data-lucide="chevron-left" class="w-5 h-5 text-indigo-600 dark:text-indigo-400"></i>
            <span class="font-black text-base tracking-tight text-slate-900 dark:text-white truncate max-w-[180px]">${currentModule.name}</span>
          </button>
        `;
      } else {
        const brandText = (!displayName || displayName === '玩家') ? 'MyApp' : `${displayName}'s App`;
        leftEl.innerHTML = `
          <div class="h-7 w-7 rounded-xl bg-gradient-to-tr from-indigo-700 to-indigo-500 flex items-center justify-center text-white shadow-md shadow-indigo-600/30 shrink-0">
            <i data-lucide="app-window" class="w-4 h-4"></i>
          </div>
          <span id="app-header-title" class="font-black text-base tracking-tight text-slate-800 dark:text-slate-100 truncate">${brandText}</span>
        `;
      }
    }

    const dateEl = document.getElementById('app-header-date');
    if (dateEl) {
      const now = new Date();
      const month = now.getMonth() + 1;
      const day = now.getDate();
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      dateEl.textContent = `${month}/${day} ${hours}:${minutes}`;
    }

    const authBtn = document.getElementById('app-header-auth-btn');
    if (authBtn && window.AuthManager) {
      if (AuthManager.isGoogleLoggedIn()) {
        const u = AuthManager.getUser();
        const initial = AuthManager.escapeHtml((u.nickname || u.name || 'G').slice(0, 1));
        authBtn.className = 'tap-scale relative flex items-center justify-center w-8 h-8 rounded-full ring-2 ring-emerald-500/70 bg-emerald-500/15 overflow-visible shrink-0';
        authBtn.innerHTML = u.avatar
          ? `<img src="${AuthManager.escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer" class="w-full h-full rounded-full object-cover" /><span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-slate-900"></span>`
          : `<span class="text-xs font-black text-emerald-600 dark:text-emerald-400">${initial}</span><span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-slate-900"></span>`;
      } else {
        authBtn.className = 'tap-scale flex items-center space-x-1 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0';
        authBtn.innerHTML = `<i data-lucide="user-circle-2" class="w-3.5 h-3.5 text-indigo-500"></i><span>登入</span>`;
      }
    }
  },

  applyTheme() {
    const settings = StorageManager.get('settings', { theme: 'system' });
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
    
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0b0f19' : '#f8fafc');
    }
  },

  isPwaStandalone() {
    return (
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  },

  isIOS() {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  },

  isInAppBrowser() {
    const ua = navigator.userAgent || '';
    return /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
  },

  shouldShowInstallBanner() {
    if (this.isPwaStandalone()) return false;
    const dismissedAt = Number(StorageManager.get('pwa_banner_dismissed_at', 0)) || 0;
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    return (Date.now() - dismissedAt) > sevenDaysMs;
  },

  dismissInstallBanner() {
    StorageManager.set('pwa_banner_dismissed_at', Date.now());
    const banner = document.getElementById('dashboard-pwa-banner');
    if (banner) banner.remove();
  },

  initPwaInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.pwa.deferredPrompt = e;
      if (this.activeTab === 'dashboard' || this.activeTab === 'settings') {
        this.render();
      }
    });

    window.addEventListener('appinstalled', () => {
      this.pwa.deferredPrompt = null;
      this.showToast('🎉 MyApp 已成功安裝到手機桌面！', 'success');
      if (this.activeTab === 'dashboard' || this.activeTab === 'settings') {
        this.render();
      }
    });
  },

  async triggerPwaInstall() {
    if (this.isPwaStandalone()) {
      this.showToast('您目前已經是從桌面 MyApp 開啟囉！', 'success');
      return;
    }
    if (this.pwa.deferredPrompt) {
      try {
        const promptEvent = this.pwa.deferredPrompt;
        this.pwa.deferredPrompt = null;
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          this.showToast('📲 正在安裝 MyApp 到桌面...', 'success');
        }
        if (this.activeTab === 'dashboard' || this.activeTab === 'settings') {
          this.render();
        }
        return;
      } catch (e) {
        console.warn('[PWA] Install prompt error:', e);
      }
    }
    this.openInstallGuideModal();
  },

  pushModalBackHandler(id, closeFn) {
    this._modalBackStack = this._modalBackStack.filter(item => item.id !== id);
    this._modalBackStack.push({ id, closeFn });
    try {
      history.pushState({ __modalBackId: id }, '', window.location.href);
    } catch (e) {}
  },

  popModalBackHandler(id, fromPopstate = false) {
    const idx = this._modalBackStack.findIndex(item => item.id === id);
    if (idx >= 0) this._modalBackStack.splice(idx, 1);
    if (!fromPopstate && history.state && history.state.__modalBackId === id) {
      this._suppressNextPopstate = true;
      try {
        history.back();
      } catch (e) {
        this._suppressNextPopstate = false;
      }
    }
  },

  closeInstallGuideModal(fromPopstate = false) {
    const existing = document.getElementById('pwa-install-guide-modal');
    if (existing) existing.remove();
    this.popModalBackHandler('pwa-install-guide-modal', fromPopstate);
  },

  openInstallGuideModal() {
    this.closeInstallGuideModal(true);

    const isIOS = this.isIOS();
    const isInApp = this.isInAppBrowser();

    const modal = document.createElement('div');
    modal.id = 'pwa-install-guide-modal';
    modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/65 backdrop-blur-sm p-4 fade-in';
    modal.onclick = (e) => { if (e.target === modal) this.closeInstallGuideModal(false); };

    modal.innerHTML = `
      <div class="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <img src="icons/icon-192.png" alt="MyApp" class="w-11 h-11 rounded-2xl shadow-md" />
            <div>
              <h3 class="text-base font-black text-slate-900 dark:text-white">安裝 MyApp 到桌面</h3>
              <p class="text-[11px] text-slate-500 dark:text-slate-400">完全免費 · iOS / Android 皆可全螢幕使用</p>
            </div>
          </div>
          <button onclick="App.closeInstallGuideModal(false)" class="tap-scale w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center text-sm font-bold">✕</button>
        </div>

        ${isInApp ? `
          <div class="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 space-y-1">
            <div class="font-black">⚠️ 偵測到 LINE / 社群內建瀏覽器</div>
            <p class="text-[11px] leading-relaxed">
              請先點右上角或右下角選單，選擇 <strong>「以預設瀏覽器開啟（${isIOS ? 'Safari' : 'Chrome'}）」</strong>，再依照下方步驟即可安裝！
            </p>
          </div>
        ` : ''}

        ${isIOS ? `
          <div class="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/50 space-y-2">
            <div class="text-xs font-black text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
              <span>🍎</span><span>iPhone / iPad（Safari）安裝步驟</span>
            </div>
            <ol class="text-[11px] text-slate-600 dark:text-slate-300 space-y-1.5 pl-4 list-decimal leading-relaxed">
              <li>確認使用 <strong>Safari</strong> 開啟此頁面</li>
              <li>點擊下方工具列正中間的 <strong>「分享」圖示（📤）</strong></li>
              <li>往下滑找到並點選 <strong>「加入主畫面」</strong></li>
              <li>點右上角 <strong>「新增」</strong>，桌面就會出現 <strong>MyApp</strong> 圖示！</li>
            </ol>
          </div>
        ` : `
          <div class="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/50 space-y-2">
            <div class="text-xs font-black text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
              <span>🤖</span><span>Android（Chrome）安裝步驟</span>
            </div>
            <ol class="text-[11px] text-slate-600 dark:text-slate-300 space-y-1.5 pl-4 list-decimal leading-relaxed">
              <li>確認使用 <strong>Chrome</strong> 開啟此頁面</li>
              <li>點擊右上角 <strong>「⋮ 選單」</strong></li>
              <li>點選 <strong>「安裝應用程式」</strong> 或 <strong>「加到主畫面」</strong></li>
              <li>按下確認，<strong>MyApp</strong> 就會裝進手機桌面與應用程式清單！</li>
            </ol>
          </div>
        `}

        <button
          onclick="App.closeInstallGuideModal(false)"
          class="tap-scale w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-md shadow-indigo-600/25"
        >
          我知道了
        </button>
      </div>
    `;

    document.body.appendChild(modal);
    this.pushModalBackHandler('pwa-install-guide-modal', (fromPop) => this.closeInstallGuideModal(fromPop));
  },

  showUpdateBanner(worker) {
    if (!worker) return;
    this.pwa.waitingWorker = worker;
    const el = document.getElementById('pwa-update-banner');
    if (el) el.classList.remove('hidden');
  },

  hideUpdateBanner() {
    const el = document.getElementById('pwa-update-banner');
    if (el) el.classList.add('hidden');
  },

  applyPwaUpdate() {
    const worker = this.pwa.waitingWorker || (this.pwa.swReg && this.pwa.swReg.waiting);
    if (worker) {
      this.hideUpdateBanner();
      this.showToast('🔄 正在套用 MyApp 最新版本...', 'info');
      worker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  },

  async checkForPwaUpdate() {
    if (!('serviceWorker' in navigator)) {
      this.showToast('此瀏覽器不支援背景版本檢查，請直接重新整理', 'info');
      return;
    }
    try {
      const reg = this.pwa.swReg || await navigator.serviceWorker.getRegistration();
      if (!reg) {
        this.showToast('目前為最新版本 (' + this.APP_VERSION + ')', 'success');
        return;
      }
      this.showToast('🔍 正在檢查 MyApp 新版本...', 'info');
      await reg.update();
      if (reg.waiting) {
        this.showUpdateBanner(reg.waiting);
        this.showToast('✨ 發現新版本，請點擊下方按鈕更新！', 'success');
      } else if (reg.installing) {
        this.showToast('⬇️ 正在下載新版本...', 'info');
      } else {
        this.showToast(`✅ 已是最新版本（${this.APP_VERSION}）`, 'success');
      }
    } catch (e) {
      this.showToast('檢查更新失敗，請確認網路連線', 'error');
    }
  },

  registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      const attachReg = (reg) => {
        this.pwa.swReg = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          this.showUpdateBanner(reg.waiting);
        }
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              this.showUpdateBanner(newWorker);
            }
          });
        });
      };

      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js')
          .then((reg) => {
            console.log('[PWA] Service Worker registered:', reg.scope);
            attachReg(reg);
            reg.update().catch(() => {});
          })
          .catch((err) => console.warn('[PWA] Service Worker registration failed:', err));
      });

      // Check for updates whenever the user returns to the standalone PWA
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.pwa.swReg) {
          this.pwa.swReg.update().catch(() => {});
        }
      });
    }
  },

  switchTab(tabId, updateHistory = true) {
    if (window.AuthManager && !AuthManager.canAccessFeature(tabId)) {
      this.showToast(
        tabId === 'whitelist'
          ? '此功能屬於管理者權限，僅限 Patrick 使用'
          : '此功能尚未開通權限，請聯繫管理員 Patrick',
        'error'
      );
      if (this.activeTab !== 'dashboard') {
        this.switchTab('dashboard', updateHistory);
      }
      return;
    }

    const isDifferent = this.activeTab !== tabId;
    if (isDifferent) {
      this.hideCloudUpdatePill();
    }
    if (isDifferent && (this.activeTab === 'pokelids' || this.activeTab === 'pokecenters')) {
      this.cleanupModuleOnLeave(this.activeTab);
    }
    this.activeTab = tabId;
    
    if ('vibrate' in navigator && isDifferent) navigator.vibrate(10);

    if (updateHistory) {
      const targetHash = tabId === 'dashboard' ? '' : `#${tabId}`;
      if (window.location.hash !== targetHash) {
        if (targetHash === '') {
          history.pushState({ tab: 'dashboard' }, '', window.location.pathname + window.location.search);
        } else {
          history.pushState({ tab: tabId }, '', targetHash);
        }
      }
    }

    this.render();
    this.scrollToTop(false);
  },

  renderAccessDeniedView(mod) {
    const isAdminOnly = mod.id === 'whitelist';
    const isChecking = !isAdminOnly && window.AuthManager && !AuthManager.state.whitelistLoaded;

    if (isChecking) {
      return `
        <div class="pb-24 pt-16 flex flex-col items-center justify-center space-y-3 text-slate-400 fade-in">
          <div class="w-11 h-11 rounded-full border-4 border-indigo-500/20 border-t-indigo-500 animate-spin"></div>
          <p class="text-xs font-bold">正在驗證功能存取權限...</p>
        </div>
      `;
    }

    return `
      <div class="pb-24 pt-10 fade-in">
        <div class="p-6 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-center space-y-4 shadow-sm">
          <div class="w-14 h-14 mx-auto rounded-2xl ${isAdminOnly ? 'bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400' : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'} flex items-center justify-center text-2xl">
            ${isAdminOnly ? '🛡️' : '🔒'}
          </div>
          <div class="space-y-1">
            <h2 class="text-base font-black text-slate-900 dark:text-white">
              ${isAdminOnly ? '僅限管理者使用' : `尚未開通「${mod.name}」權限`}
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              ${isAdminOnly
                ? '白名單管理屬於管理者權限，僅開放管理員 Patrick 存取。'
                : '此功能目前採白名單制，請聯繫管理員 Patrick 開通您的 Google 帳號權限。'
              }
            </p>
          </div>
          <div class="flex items-center justify-center gap-2.5 pt-1">
            ${!isAdminOnly ? `
              <button
                onclick="AuthManager.fetchWhitelist(true)"
                class="px-4 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold tap-scale"
              >
                🔄 重新檢查權限
              </button>
            ` : ''}
            <button
              onclick="App.switchTab('dashboard')"
              class="px-5 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-extrabold tap-scale shadow-md shadow-indigo-600/20"
            >
              返回首頁
            </button>
          </div>
        </div>
      </div>
    `;
  },

  renderModuleLoadingView(mod) {
    return `
      <div class="pb-24 pt-20 flex flex-col items-center justify-center space-y-3 text-slate-400 fade-in">
        <div class="w-11 h-11 rounded-full border-4 border-indigo-500/20 border-t-indigo-500 animate-spin"></div>
        <p class="text-xs font-bold text-slate-500 dark:text-slate-400">正在載入「${mod.name}」...</p>
      </div>
    `;
  },

  // =========================================================================
  // Zero-Flash Silent Render & Non-Intrusive Cloud Update Pill
  // =========================================================================
  computeSyncSignature(data) {
    try {
      return JSON.stringify(data);
    } catch (e) {
      return String(Date.now());
    }
  },

  isUserBusyInteracting() {
    const active = document.activeElement;
    if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) {
      return true;
    }
    if (
      document.getElementById('global-photo-lightbox') ||
      document.getElementById('pokelid-checkin-modal') ||
      document.getElementById('pokecenter-checkin-modal') ||
      document.querySelector('.modal-overlay')
    ) {
      return true;
    }
    const main = document.getElementById('module-content');
    if ((main && main.scrollTop > 120) || window.scrollY > 120) {
      return true;
    }
    return false;
  },

  renderSilent(fn) {
    const main = document.getElementById('module-content');
    const prevMainScroll = main ? main.scrollTop : 0;
    const prevWinScroll = window.scrollY;
    if (main) main.classList.add('no-fade');
    try {
      if (typeof fn === 'function') {
        fn();
      } else {
        this.render({ silent: true });
      }
    } finally {
      if (main) main.scrollTop = prevMainScroll;
      if (prevWinScroll > 0) window.scrollTo(0, prevWinScroll);
      requestAnimationFrame(() => {
        if (main) main.classList.remove('no-fade');
      });
    }
  },

  showCloudUpdatePill(message, onApply) {
    this.hideCloudUpdatePill();
    const wrap = document.createElement('div');
    wrap.id = 'global-cloud-update-pill';
    wrap.className = 'fixed top-16 inset-x-0 z-50 flex justify-center px-4 pointer-events-none';
    const safeMsg = String(message || '雲端有新內容，點此刷新').replace(/</g, '&lt;');
    wrap.innerHTML = `
      <div class="pointer-events-auto flex items-center gap-2 pl-3.5 pr-2 py-2 rounded-full bg-indigo-600 text-white border border-indigo-400/40 shadow-2xl shadow-indigo-950/50 text-xs font-extrabold max-w-full fade-in">
        <button id="global-cloud-update-apply" class="tap-scale flex items-center gap-1.5 truncate">
          <span>✨</span>
          <span class="truncate">${safeMsg}</span>
        </button>
        <button onclick="App.hideCloudUpdatePill()" class="tap-scale w-6 h-6 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-[10px] shrink-0" title="關閉">
          ✕
        </button>
      </div>
    `;
    document.body.appendChild(wrap);
    const applyBtn = document.getElementById('global-cloud-update-apply');
    if (applyBtn) {
      applyBtn.onclick = () => {
        this.hideCloudUpdatePill();
        if (typeof onApply === 'function') onApply();
      };
    }
  },

  hideCloudUpdatePill() {
    const existing = document.getElementById('global-cloud-update-pill');
    if (existing) existing.remove();
  },

  render(opts = {}) {
    const container = document.getElementById('module-content');
    const currentModule = this.modules.find(m => m.id === this.activeTab) || this.modules[0];
    const isSilent = !!(opts && opts.silent);
    const prevScroll = (isSilent && container) ? container.scrollTop : 0;

    if (isSilent && container) {
      container.classList.add('no-fade');
    }

    if (container) {
      if (window.AuthManager && !AuthManager.canAccessFeature(currentModule.id)) {
        container.innerHTML = this.renderAccessDeniedView(currentModule);
      } else if (!this.isModuleLoaded(currentModule.id)) {
        container.innerHTML = this.renderModuleLoadingView(currentModule);
        const targetId = currentModule.id;
        this.loadModule(targetId)
          .then(() => {
            if (this.activeTab === targetId) {
              if (this._pendingRoute && this._pendingRoute.tab === targetId) {
                const pr = this._pendingRoute;
                this._pendingRoute = null;
                this.applyRouteToLoadedModule(targetId, pr);
              }
              this.render();
            }
          })
          .catch(() => {
            if (this.activeTab === targetId) {
              this.showToast(`無法載入「${currentModule.name}」，請檢查網路連線`, 'error');
              this.switchTab('dashboard', false);
            }
          });
      } else {
        container.innerHTML = currentModule.render();
      }
    }

    if (isSilent && container) {
      container.scrollTop = prevScroll;
      requestAnimationFrame(() => container.classList.remove('no-fade'));
    }

    this.updateHeader();
    this.renderNav();
    this.updateBackToTopVisibility();

    if (window.lucide) {
      lucide.createIcons();
    }
  },

  renderNav() {
    const navBar = document.getElementById('app-bottom-nav');
    const isSubModule = !this.navTabs.includes(this.activeTab);
    if (navBar) {
      navBar.classList.toggle('translate-y-full', isSubModule);
      navBar.classList.toggle('opacity-0', isSubModule);
      navBar.classList.toggle('pointer-events-none', isSubModule);
    }

    const navContainer = document.getElementById('bottom-nav-items');
    if (!navContainer) return;

    // Maintain only the primary tabs: '首頁' and '設定'
    const displayedModules = this.modules.filter(m => this.navTabs.includes(m.id));

    navContainer.innerHTML = displayedModules.map(mod => {
      const isActive = mod.id === this.activeTab || (mod.id === 'dashboard' && this.activeTab !== 'settings');
      const badgeCount = mod.badge ? mod.badge() : 0;

      return `
        <button 
          onclick="App.switchTab('${mod.id}')"
          class="relative flex flex-col items-center justify-center flex-1 py-1 tap-scale transition-colors ${
            isActive ? 'text-indigo-600 dark:text-indigo-400 font-bold' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
          }"
        >
          <div class="relative">
            <i data-lucide="${mod.icon}" class="w-5 h-5 ${isActive ? 'stroke-[2.5]' : 'stroke-[1.8]'}"></i>
            ${badgeCount > 0 ? `
              <span class="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-indigo-600 text-[10px] text-white flex items-center justify-center font-bold">
                ${badgeCount}
              </span>
            ` : ''}
          </div>
          <span class="text-[11px] mt-1">${mod.name}</span>
        </button>
      `;
    }).join('');
  },

  // =========================================================================
  // Global Multi-Photo Swipeable Full-Screen Lightbox
  // =========================================================================
  openLightbox(items, startIndex = 0) {
    const rawList = Array.isArray(items) ? items : [items];
    const normalized = rawList
      .map(it => (typeof it === 'string' ? { url: it, caption: '' } : it))
      .filter(it => it && it.url);
    if (normalized.length === 0) return;

    this.closeLightbox();
    const idx = Math.max(0, Math.min(normalized.length - 1, Number(startIndex) || 0));

    const overlay = document.createElement('div');
    overlay.id = 'global-photo-lightbox';
    overlay.className = 'fixed inset-0 z-[90] bg-black/95 backdrop-blur-md flex flex-col items-center justify-between p-4 select-none fade-in';

    let touchStartX = 0;
    let touchStartY = 0;
    overlay.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 1) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });
    overlay.addEventListener('touchend', (e) => {
      if (!e.changedTouches || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
        this.stepLightbox(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    const keyHandler = (e) => {
      if (e.key === 'Escape') this.closeLightbox();
      else if (e.key === 'ArrowRight') this.stepLightbox(1);
      else if (e.key === 'ArrowLeft') this.stepLightbox(-1);
    };
    document.addEventListener('keydown', keyHandler);

    this._lightboxState = { items: normalized, index: idx, keyHandler };
    document.body.appendChild(overlay);
    this.pushModalBackHandler('global-photo-lightbox', (fromPop) => this.closeLightbox(fromPop));
    this._renderLightboxContent();
  },

  stepLightbox(delta) {
    if (!this._lightboxState || this._lightboxState.items.length <= 1) return;
    const len = this._lightboxState.items.length;
    this._lightboxState.index = (this._lightboxState.index + delta + len) % len;
    this._renderLightboxContent();
  },

  closeLightbox(fromPopstate = false) {
    const existing = document.getElementById('global-photo-lightbox');
    if (existing) existing.remove();
    if (this._lightboxState && this._lightboxState.keyHandler) {
      document.removeEventListener('keydown', this._lightboxState.keyHandler);
    }
    this._lightboxState = null;
    this.popModalBackHandler('global-photo-lightbox', fromPopstate);
  },

  _renderLightboxContent() {
    const overlay = document.getElementById('global-photo-lightbox');
    if (!overlay || !this._lightboxState) return;
    const { items, index } = this._lightboxState;
    const cur = items[index];
    const hasMulti = items.length > 1;
    const safeCap = String(cur.caption || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeUrl = String(cur.url || '').replace(/"/g, '&quot;');

    overlay.innerHTML = `
      <div class="w-full max-w-md flex items-center justify-between pt-2">
        <span class="px-3 py-1 rounded-full bg-white/15 text-white text-xs font-extrabold">
          ${hasMulti ? `${index + 1} / ${items.length}` : '實拍預覽'}
        </span>
        <button onclick="App.closeLightbox()" class="tap-scale w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-base font-bold">
          ✕
        </button>
      </div>

      <div class="relative flex-1 w-full max-w-lg flex items-center justify-center my-3" onclick="if(event.target===this) App.closeLightbox()">
        ${hasMulti ? `
          <button onclick="event.stopPropagation(); App.stepLightbox(-1)" class="tap-scale absolute left-1 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 text-white text-xl font-black flex items-center justify-center">
            ‹
          </button>
        ` : ''}

        <img src="${safeUrl}" alt="${safeCap}" class="max-w-full max-h-[72vh] rounded-2xl shadow-2xl object-contain" />

        ${hasMulti ? `
          <button onclick="event.stopPropagation(); App.stepLightbox(1)" class="tap-scale absolute right-1 z-10 w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 text-white text-xl font-black flex items-center justify-center">
            ›
          </button>
        ` : ''}
      </div>

      <div class="w-full max-w-md flex flex-col items-center space-y-2 pb-3">
        ${safeCap ? `<p class="text-white/95 text-xs font-bold text-center px-3 leading-relaxed">${safeCap}</p>` : ''}
        ${hasMulti && items.length <= 12 ? `
          <div class="flex items-center justify-center gap-1.5">
            ${items.map((_, i) => `
              <button onclick="App._lightboxState.index=${i}; App._renderLightboxContent()" class="h-1.5 rounded-full transition-all ${i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/35'}"></button>
            `).join('')}
          </div>
        ` : ''}
        ${hasMulti ? `<p class="text-[10px] text-white/45">左右滑動切換照片</p>` : ''}
        ${cur.actionLabel && typeof cur.onAction === 'function' ? `
          <button id="global-lightbox-action-btn" class="tap-scale mt-1 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold">
            ${String(cur.actionLabel).replace(/</g, '&lt;')}
          </button>
        ` : ''}
      </div>
    `;

    if (cur.actionLabel && typeof cur.onAction === 'function') {
      const btn = document.getElementById('global-lightbox-action-btn');
      if (btn) {
        btn.onclick = () => {
          const fn = cur.onAction;
          this.closeLightbox();
          fn();
        };
      }
    }
  },

  updateBadges() {
    this.renderNav();
    if (window.lucide) lucide.createIcons();
  },

  showToast(message, type = 'info') {
    const toast = document.getElementById('global-toast');
    const toastMessage = document.getElementById('toast-message');
    const toastIcon = document.getElementById('toast-icon');

    if (!toast) return;

    toastMessage.textContent = message;

    if (type === 'success') {
      toastIcon.innerHTML = '<i data-lucide="check-circle" class="w-4 h-4 text-emerald-400"></i>';
    } else if (type === 'error') {
      toastIcon.innerHTML = '<i data-lucide="alert-circle" class="w-4 h-4 text-red-400"></i>';
    } else {
      toastIcon.innerHTML = '<i data-lucide="info" class="w-4 h-4 text-indigo-400"></i>';
    }

    if (window.lucide) lucide.createIcons();

    toast.classList.remove('opacity-0', 'pointer-events-none', '-translate-y-4');
    toast.classList.add('opacity-100', 'translate-y-0');

    if (this._toastTimeout) clearTimeout(this._toastTimeout);
    this._toastTimeout = setTimeout(() => {
      toast.classList.add('opacity-0', 'pointer-events-none', '-translate-y-4');
      toast.classList.remove('opacity-100', 'translate-y-0');
    }, 2400);
  },

  confirm(options) {
    return new Promise((resolve) => {
      const opts = typeof options === 'string' ? { title: options } : (options || {});
      const title = opts.title || '確定嗎？';
      const message = opts.message || '';
      const confirmText = opts.confirmText || '確定';
      const cancelText = opts.cancelText || '取消';
      const isDestructive = opts.isDestructive !== undefined ? opts.isDestructive : true;

      const existing = document.getElementById('global-confirm-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'global-confirm-modal';
      modal.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm fade-in';
      modal.innerHTML = `
        <div class="w-full max-w-xs rounded-3xl bg-white dark:bg-slate-800 p-5 shadow-2xl border border-slate-100 dark:border-slate-700 text-center space-y-4">
          <div class="space-y-1.5 pt-1">
            <h3 class="text-base font-bold text-slate-900 dark:text-white leading-snug">${title}</h3>
            ${message ? `<p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">${message}</p>` : ''}
          </div>
          <div class="grid grid-cols-2 gap-2.5 pt-1">
            <button id="modal-cancel-btn" class="tap-scale w-full py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition">
              ${cancelText}
            </button>
            <button id="modal-confirm-btn" class="tap-scale w-full py-2.5 rounded-2xl ${
              isDestructive 
                ? 'bg-red-500 hover:bg-red-600 text-white shadow-md shadow-red-500/20' 
                : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-600/20'
            } font-bold text-xs transition">
              ${confirmText}
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(modal);

      const cleanup = () => {
        modal.classList.add('opacity-0');
        setTimeout(() => {
          if (modal.parentNode) modal.parentNode.removeChild(modal);
        }, 150);
      };

      modal.querySelector('#modal-cancel-btn').onclick = () => {
        cleanup();
        if (opts.onCancel) opts.onCancel();
        resolve(false);
      };

      modal.querySelector('#modal-confirm-btn').onclick = () => {
        cleanup();
        if (opts.onConfirm) opts.onConfirm();
        resolve(true);
      };

      modal.onclick = (e) => {
        if (e.target === modal) {
          cleanup();
          if (opts.onCancel) opts.onCancel();
          resolve(false);
        }
      };
    });
  },

  prompt(options) {
    return new Promise((resolve) => {
      const opts = typeof options === 'string' ? { title: options } : (options || {});
      const title = opts.title || '請輸入內容';
      const defaultValue = opts.defaultValue || '';
      const placeholder = opts.placeholder || '';
      const confirmText = opts.confirmText || '確定';
      const cancelText = opts.cancelText || '取消';

      const existing = document.getElementById('global-prompt-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'global-prompt-modal';
      modal.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm fade-in';
      modal.innerHTML = `
        <div class="w-full max-w-xs rounded-3xl bg-white dark:bg-slate-800 p-5 shadow-2xl border border-slate-100 dark:border-slate-700 text-center space-y-4">
          <div class="space-y-1.5 pt-1">
            <h3 class="text-base font-bold text-slate-900 dark:text-white leading-snug">${title}</h3>
          </div>
          <div>
            <input 
              type="text" 
              id="prompt-input" 
              value="${defaultValue}" 
              placeholder="${placeholder}"
              class="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition text-center font-bold"
            />
          </div>
          <div class="grid grid-cols-2 gap-2.5 pt-1">
            <button id="prompt-cancel-btn" class="tap-scale w-full py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition">
              ${cancelText}
            </button>
            <button id="prompt-confirm-btn" class="tap-scale w-full py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-600/20 font-bold text-xs transition">
              ${confirmText}
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(modal);

      const input = modal.querySelector('#prompt-input');
      setTimeout(() => {
        if (input) {
          input.focus();
          input.select();
        }
      }, 50);

      const cleanup = () => {
        modal.classList.add('opacity-0');
        setTimeout(() => {
          if (modal.parentNode) modal.parentNode.removeChild(modal);
        }, 150);
      };

      const handleConfirm = () => {
        const val = input ? input.value.trim() : '';
        cleanup();
        if (opts.onConfirm) opts.onConfirm(val);
        resolve(val);
      };

      input.onkeydown = (e) => {
        if (e.key === 'Enter') handleConfirm();
      };

      modal.querySelector('#prompt-cancel-btn').onclick = () => {
        cleanup();
        if (opts.onCancel) opts.onCancel();
        resolve(null);
      };

      modal.querySelector('#prompt-confirm-btn').onclick = handleConfirm;

      modal.onclick = (e) => {
        if (e.target === modal) {
          cleanup();
          if (opts.onCancel) opts.onCancel();
          resolve(null);
        }
      };
    });
  },

  showProgressBar(options = {}) {
    return new Promise((resolve, reject) => {
      const {
        title = '正在同步資料...',
        subtitle = '資料正安全傳輸至雲端資料庫，請稍候',
        durationMs = 5000,
        task = null
      } = options;

      const existing = document.getElementById('global-progress-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'global-progress-modal';
      modal.className = 'fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md fade-in';
      modal.innerHTML = `
        <div class="w-full max-w-xs rounded-3xl bg-white dark:bg-slate-800 p-6 shadow-2xl border border-slate-100 dark:border-slate-700 text-center space-y-4">
          <!-- Animated Spinner / Cloud Icon -->
          <div class="relative w-14 h-14 mx-auto flex items-center justify-center">
            <div class="absolute inset-0 rounded-full border-4 border-indigo-100 dark:border-indigo-950/60 animate-ping opacity-25"></div>
            <div class="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/60 dark:border-indigo-800/60 flex items-center justify-center shadow-inner">
              <i data-lucide="cloud" class="w-7 h-7 text-indigo-600 dark:text-indigo-400 animate-pulse"></i>
            </div>
          </div>

          <!-- Titles -->
          <div class="space-y-1">
            <h3 class="text-sm font-black text-slate-900 dark:text-white leading-tight">${title}</h3>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">${subtitle}</p>
          </div>

          <!-- Progress Bar & Percentage -->
          <div class="space-y-1.5 pt-1">
            <div class="w-full bg-slate-100 dark:bg-slate-700/80 rounded-full h-3 overflow-hidden p-0.5 border border-slate-200/50 dark:border-slate-600/50 shadow-inner">
              <div 
                id="global-progress-bar-fill" 
                class="bg-gradient-to-r from-indigo-500 via-teal-500 to-emerald-500 h-full rounded-full transition-all ease-linear"
                style="width: 0%;"
              ></div>
            </div>
            <div class="flex items-center justify-between text-[10px] font-bold text-slate-400 px-0.5">
              <span id="global-progress-status-text">同步處理中...</span>
              <span id="global-progress-pct" class="text-indigo-600 dark:text-indigo-400 font-extrabold">0%</span>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(modal);
      if (window.lucide) lucide.createIcons();

      const fill = modal.querySelector('#global-progress-bar-fill');
      const pctEl = modal.querySelector('#global-progress-pct');
      const statusEl = modal.querySelector('#global-progress-status-text');

      const startTime = Date.now();
      let animFrame;
      let isTaskFinished = false;
      let taskError = null;
      let taskResult = null;

      if (typeof task === 'function') {
        task().then(res => {
          taskResult = res;
          isTaskFinished = true;
        }).catch(err => {
          taskError = err;
          isTaskFinished = true;
        });
      } else {
        isTaskFinished = true;
      }

      const updateProgress = () => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(1, elapsed / durationMs);

        if (taskError) {
          modal.remove();
          reject(taskError);
          return;
        }

        const pct = Math.floor(progress * 100);
        if (fill) fill.style.width = `${pct}%`;
        if (pctEl) pctEl.textContent = `${pct}%`;

        const remainingSec = Math.max(1, Math.ceil((durationMs - elapsed) / 1000));
        if (statusEl) {
          if (progress >= 1) {
            statusEl.textContent = '完成！';
          } else {
            statusEl.textContent = `剩餘約 ${remainingSec} 秒...`;
          }
        }

        if (progress < 1) {
          animFrame = requestAnimationFrame(updateProgress);
        } else {
          const finishCheck = () => {
            if (taskError) {
              modal.remove();
              reject(taskError);
            } else if (isTaskFinished) {
              modal.classList.add('opacity-0');
              setTimeout(() => {
                if (modal.parentNode) modal.parentNode.removeChild(modal);
                resolve(taskResult);
              }, 150);
            } else {
              if (statusEl) statusEl.textContent = '最後確認中...';
              setTimeout(finishCheck, 100);
            }
          };
          finishCheck();
        }
      };

      animFrame = requestAnimationFrame(updateProgress);
    });
  }
};

window.App = App;

document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
