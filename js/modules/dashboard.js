/**
 * My App - Dashboard Module (Home Screen)
 * Clean Minimalist Home Screen with Favorites & Feature List
 * Aligns Favorites and Feature List display identically
 * Long-press on Feature List to add; long-press on Favorites to remove
 */
const DashboardModule = {
  id: 'dashboard',
  name: '首頁',
  icon: 'layout-grid',

  // Available features registry
  features: [
    {
      id: 'werewolf',
      name: '一夜狼人殺',
      category: '多人連線',
      emoji: '🐺',
      desc: '跨手機即時房間連線 · 支援 3~10 人',
      gradient: 'from-indigo-950 via-indigo-900 to-violet-900',
      shadow: 'shadow-indigo-900/30',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/50 dark:border-indigo-900/30',
      action: () => App.switchTab('werewolf')
    },
    {
      id: 'codenames',
      name: '機密代號',
      category: '多人連線',
      emoji: '🕵️',
      desc: '紅藍陣營特務對決 · 支援 2~8+ 人',
      gradient: 'from-slate-900 via-rose-950 to-blue-950',
      shadow: 'shadow-blue-950/30',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/50 dark:border-indigo-900/30',
      action: () => App.switchTab('codenames')
    },
    {
      id: 'arthur',
      name: '亞瑟傳奇',
      category: '多人連線',
      emoji: '👑',
      desc: '阿瓦隆聖杯任務 · 支援 5~10 人',
      gradient: 'from-amber-950 via-slate-900 to-indigo-950',
      shadow: 'shadow-amber-950/30',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/50 dark:border-indigo-900/30',
      action: () => App.switchTab('arthur')
    },
    {
      id: 'colortone',
      name: '色感挑戰',
      category: '多人連線',
      emoji: '🎨',
      image: 'icons/colortone_icon.svg',
      imageSquare: true,
      desc: '1,320 題庫 · 單人＆開房 PK 動漫／寶可夢調色',
      gradient: 'from-indigo-900 via-purple-900 to-rose-900',
      shadow: 'shadow-purple-900/30',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/50 dark:border-indigo-900/30',
      action: () => App.switchTab('colortone')
    },
    {
      id: 'hiddenword',
      name: '關鍵字猜謎',
      category: '多人連線',
      emoji: '😈',
      image: 'icons/hiddenword_icon.svg',
      imageSquare: true,
      desc: '魔鬼的計謀 3 藏詞作戰 · AI 語意相似度 PK',
      gradient: 'from-slate-900 via-rose-950 to-indigo-950',
      shadow: 'shadow-rose-950/30',
      badgeClass: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/50 dark:border-indigo-900/30',
      action: () => App.switchTab('hiddenword')
    },
    {
      id: 'larp',
      name: '劇本殺紀錄',
      category: '生活紀錄',
      emoji: '📜',
      desc: '劇本探案庫 · 評價排雷與好友打卡',
      gradient: 'from-emerald-950 via-slate-900 to-teal-950',
      shadow: 'shadow-teal-950/30',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200/50 dark:border-emerald-900/30',
      action: () => App.switchTab('larp')
    },
    {
      id: 'pokelids',
      name: '寶可夢井蓋',
      category: '生活紀錄',
      emoji: '🗺️',
      image: 'icons/pikachu_lid.png',
      desc: '全日本 496 處地圖探索 · 導航與實拍打卡',
      gradient: 'from-amber-400 via-yellow-400 to-amber-500',
      shadow: 'shadow-amber-500/25',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200/50 dark:border-emerald-900/30',
      action: () => App.switchTab('pokelids')
    },
    {
      id: 'pokecenters',
      name: '寶可夢中心',
      category: '生活紀錄',
      emoji: '🏥',
      image: 'icons/pokecenter_icon.svg',
      imageSquare: true,
      desc: '全世界 29 處官方門市 · 導航與實拍打卡',
      gradient: 'from-rose-500 via-red-500 to-rose-600',
      shadow: 'shadow-rose-500/25',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200/50 dark:border-emerald-900/30',
      action: () => App.switchTab('pokecenters')
    },
    {
      id: 'pokopia',
      name: 'Pokopia 家具',
      category: '遊戲攻略',
      emoji: '🪑',
      image: 'icons/pokopia_icon.svg',
      imageSquare: true,
      desc: '43 屬性交集查詢 · 391 寶可夢喜好推薦（含最新 DLC）',
      gradient: 'from-emerald-500 via-teal-500 to-cyan-600',
      shadow: 'shadow-teal-500/25',
      badgeClass: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200/50 dark:border-amber-900/30',
      action: () => App.switchTab('pokopia')
    },
    {
      id: 'whitelist',
      name: '白名單',
      category: '管理者權限',
      emoji: '🛡️',
      desc: '管理所有功能的 Google 帳號存取權限',
      gradient: 'from-violet-700 via-purple-700 to-fuchsia-700',
      shadow: 'shadow-purple-600/30',
      badgeClass: 'bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200/50 dark:border-purple-900/30',
      action: () => App.switchTab('whitelist')
    }
  ],

  // Active category filter pill state
  activeCategory: '全部',

  setCategory(cat) {
    this.activeCategory = cat;
    if ('vibrate' in navigator) navigator.vibrate(8);
    App.render();
  },

  // Long-press detection state
  _pressTimer: null,
  _isLongPressTriggered: false,
  _startX: 0,
  _startY: 0,
  _activeCardId: null,

  getFavorites() {
    return StorageManager.get('favorites', []);
  },

  addToFavorite(featureId) {
    let favs = this.getFavorites();
    if (!favs.includes(featureId)) {
      favs.push(featureId);
      StorageManager.set('favorites', favs);
    }

    if ('vibrate' in navigator) {
      navigator.vibrate([40, 30, 40]);
    }

    const feat = this.features.find(f => f.id === featureId);
    const featName = feat ? feat.name : '功能';
    App.showToast(`已將「${featName}」加入我的最愛 ⭐`, 'success');

    App.render();
  },

  removeFromFavorite(featureId) {
    let favs = this.getFavorites();
    favs = favs.filter(id => id !== featureId);
    StorageManager.set('favorites', favs);

    if ('vibrate' in navigator) {
      navigator.vibrate(30);
    }

    const feat = this.features.find(f => f.id === featureId);
    const featName = feat ? feat.name : '功能';
    App.showToast(`已將「${featName}」從我的最愛移除`, 'info');

    App.render();
  },

  getAccessibleFeatures() {
    if (!window.AuthManager) return this.features.filter(f => f.id !== 'whitelist');
    return this.features.filter(f => AuthManager.canAccessFeature(f.id));
  },

  openFeature(featureId) {
    if (window.AuthManager && !AuthManager.canAccessFeature(featureId)) {
      App.showToast('此功能尚未開通權限，請聯繫管理員 Patrick', 'error');
      return;
    }
    const feat = this.features.find(f => f.id === featureId);
    if (feat && feat.action) {
      feat.action();
    } else {
      App.switchTab(featureId);
    }
  },

  handlePointerDown(e, featureId, source) {
    // Only primary touch or left mouse button
    if (e.button !== undefined && e.button !== 0) return;

    this._isLongPressTriggered = false;
    this._startX = e.clientX;
    this._startY = e.clientY;
    this._activeCardId = `${source}-${featureId}`;

    if (this._pressTimer) clearTimeout(this._pressTimer);

    const el = document.getElementById(`feature-card-${source}-${featureId}`);
    if (el) {
      el.classList.add('scale-[0.98]', 'opacity-90');
    }

    this._pressTimer = setTimeout(() => {
      this._isLongPressTriggered = true;
      this.cancelPressVisuals();
      if (source === 'favorite') {
        this.removeFromFavorite(featureId);
      } else {
        this.addToFavorite(featureId);
      }
    }, 500);
  },

  handlePointerMove(e) {
    if (!this._pressTimer) return;
    const dx = Math.abs(e.clientX - this._startX);
    const dy = Math.abs(e.clientY - this._startY);
    // If finger moves more than 10px (e.g. scroll gesture), cancel long-press
    if (dx > 10 || dy > 10) {
      this.cancelPress();
    }
  },

  handlePointerUp(e, featureId) {
    this.cancelPress();
  },

  handlePointerCancel() {
    this.cancelPress();
  },

  handleClick(e, featureId) {
    if (this._isLongPressTriggered) {
      // Suppress normal click navigation after a successful long-press
      e.preventDefault();
      e.stopPropagation();
      this._isLongPressTriggered = false;
      return;
    }
    this.openFeature(featureId);
  },

  cancelPressVisuals() {
    if (this._activeCardId) {
      const el = document.getElementById(`feature-card-${this._activeCardId}`);
      if (el) {
        el.classList.remove('scale-[0.98]', 'opacity-90');
      }
    }
  },

  cancelPress() {
    if (this._pressTimer) {
      clearTimeout(this._pressTimer);
      this._pressTimer = null;
    }
    this.cancelPressVisuals();
    this._activeCardId = null;
  },

  renderFeatureCard(feat, source) {
    return `
      <div 
        id="feature-card-${source}-${feat.id}"
        onpointerdown="DashboardModule.handlePointerDown(event, '${feat.id}', '${source}')"
        onpointermove="DashboardModule.handlePointerMove(event)"
        onpointerup="DashboardModule.handlePointerUp(event, '${feat.id}')"
        onpointercancel="DashboardModule.handlePointerCancel()"
        onclick="DashboardModule.handleClick(event, '${feat.id}')"
        oncontextmenu="event.preventDefault(); return false;"
        class="tap-scale group relative flex items-center justify-between p-3.5 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-100 dark:border-slate-800 shadow-sm hover:shadow-md transition-all cursor-pointer select-none"
      >
        <div class="flex items-center space-x-3.5">
          ${feat.image ? `
            <div class="h-12 w-12 rounded-2xl ${feat.imageSquare ? '' : 'bg-slate-100 dark:bg-slate-700/80 p-0.5'} flex items-center justify-center shadow-md ${feat.shadow} overflow-hidden shrink-0">
              <img src="${feat.image}" alt="${feat.name}" class="w-full h-full ${feat.imageSquare ? 'rounded-2xl' : 'rounded-full'} object-cover" />
            </div>
          ` : `
            <div class="h-12 w-12 rounded-2xl bg-gradient-to-tr ${feat.gradient} text-white flex items-center justify-center text-2xl shadow-md ${feat.shadow} shrink-0">
              ${feat.emoji}
            </div>
          `}
          <div>
            <div class="flex items-center space-x-2">
              <h3 class="text-sm font-black text-slate-900 dark:text-white">${feat.name}</h3>
              <span class="text-[9px] ${feat.badgeClass} font-bold px-1.5 py-0.5 rounded-full">
                ${feat.category}
              </span>
            </div>
            <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              ${feat.desc}
            </p>
          </div>
        </div>

        <div class="p-2 rounded-xl text-slate-400 group-hover:text-indigo-600 group-hover:bg-indigo-50 dark:group-hover:bg-slate-700/50 transition">
          <i data-lucide="chevron-right" class="w-5 h-5"></i>
        </div>
      </div>
    `;
  },

  render() {
    const accessibleFeatures = this.getAccessibleFeatures();
    const favorites = this.getFavorites();
    const favoriteFeatures = accessibleFeatures.filter(f => favorites.includes(f.id));
    const showInstallBanner = window.App && App.shouldShowInstallBanner && App.shouldShowInstallBanner();
    const hasNativePrompt = !!(window.App && App.pwa && App.pwa.deferredPrompt);
    const isInApp = !!(window.App && App.isInAppBrowser && App.isInAppBrowser());

    // Build dynamic category pills based on the user's accessible features
    const categoryOrder = ['多人連線', '生活紀錄', '遊戲攻略', '管理者權限'];
    const presentCategories = categoryOrder.filter(cat => accessibleFeatures.some(f => f.category === cat));
    const categories = ['全部', ...presentCategories];
    if (!categories.includes(this.activeCategory)) {
      this.activeCategory = '全部';
    }
    const filteredFeatures = this.activeCategory === '全部'
      ? accessibleFeatures
      : accessibleFeatures.filter(f => f.category === this.activeCategory);

    const catEmoji = {
      '全部': '✨',
      '多人連線': '🎮',
      '生活紀錄': '📍',
      '遊戲攻略': '📖',
      '管理者權限': '🛡️'
    };

    return `
      <div class="space-y-5 fade-in pb-20">
        ${showInstallBanner ? `
          <!-- Free iOS / Android PWA Install Banner (Auto-hides once installed) -->
          <div id="dashboard-pwa-banner" class="mt-2 p-3.5 rounded-3xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/20 flex items-center justify-between gap-2.5">
            <div class="flex items-center gap-3 min-w-0">
              <img src="icons/icon-192.png" alt="MyApp" class="w-10 h-10 rounded-2xl bg-white/15 p-0.5 shrink-0 shadow-sm" />
              <div class="min-w-0">
                <div class="text-xs font-black truncate">安裝 MyApp 到手機桌面</div>
                <div class="text-[10px] text-indigo-100 truncate mt-0.5">
                  ${isInApp ? '請改用 Safari / Chrome 開啟即可安裝' : '全螢幕體驗 · 免下載商店 · iOS / Android 免費'}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                onclick="App.triggerPwaInstall()"
                class="tap-scale px-3 py-1.5 rounded-xl bg-white text-indigo-700 text-[11px] font-black shadow-sm"
              >
                ${hasNativePrompt ? '立即安裝' : '安裝教學'}
              </button>
              <button
                onclick="App.dismissInstallBanner()"
                class="tap-scale w-7 h-7 rounded-xl bg-white/15 hover:bg-white/25 text-white/90 text-xs flex items-center justify-center"
                title="暫時隱藏"
              >
                ✕
              </button>
            </div>
          </div>
        ` : ''}

        <!-- 1. 我的最愛 (Favorites Section — Compact 1-line hint when empty!) -->
        ${favoriteFeatures.length > 0 ? `
          <div class="pt-1 space-y-2.5">
            <div class="flex items-center justify-between">
              <div class="flex items-center space-x-2">
                <i data-lucide="star" class="w-4 h-4 text-amber-500"></i>
                <h2 class="text-sm font-bold tracking-tight text-slate-800 dark:text-slate-200">我的最愛</h2>
              </div>
              <span class="text-[10px] text-slate-400 dark:text-slate-500">
                長按卡片取消最愛
              </span>
            </div>
            <div class="space-y-2.5">
              ${favoriteFeatures.map(feat => this.renderFeatureCard(feat, 'favorite')).join('')}
            </div>
          </div>
        ` : `
          <div class="pt-1 flex items-center justify-between px-3.5 py-2 rounded-2xl bg-slate-100/70 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            <span class="flex items-center gap-1.5 font-semibold">
              <span>⭐</span>
              <span>長按任意功能卡片，即可釘選至「我的最愛」</span>
            </span>
          </div>
        `}

        <!-- 2. 功能列表 (Category Filter Pills + Feature Cards) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-2">
              <i data-lucide="layout-grid" class="w-4 h-4 text-indigo-600 dark:text-indigo-400"></i>
              <h2 class="text-sm font-bold tracking-tight text-slate-800 dark:text-slate-200">功能列表</h2>
            </div>
            <span class="text-[10px] text-slate-400 dark:text-slate-500">
              共 ${filteredFeatures.length} 項
            </span>
          </div>

          <!-- Category Filter Pills (Horizontal scrollable) -->
          ${categories.length > 2 ? `
            <div class="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1">
              ${categories.map(cat => {
                const count = cat === '全部'
                  ? accessibleFeatures.length
                  : accessibleFeatures.filter(f => f.category === cat).length;
                const active = this.activeCategory === cat;
                return `
                  <button
                    onclick="DashboardModule.setCategory('${cat}')"
                    class="tap-scale shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold transition border ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-md shadow-indigo-600/25'
                        : 'bg-white dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80 hover:border-indigo-300 dark:hover:border-indigo-600'
                    }"
                  >
                    <span>${catEmoji[cat] || '📁'}</span>
                    <span>${cat}</span>
                    <span class="text-[10px] px-1.5 py-0.5 rounded-full ${active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'}">${count}</span>
                  </button>
                `;
              }).join('')}
            </div>
          ` : ''}

          <!-- Feature Cards Container -->
          <div id="feature-list" class="space-y-2.5">
            ${filteredFeatures.map(feat => this.renderFeatureCard(feat, 'list')).join('')}
          </div>
        </div>
      </div>
    `;
  },

  init() {}
};

window.DashboardModule = DashboardModule;
