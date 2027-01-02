/**
 * MyApp - Shared Multiplayer Room Helper
 * Unified room deep-link sharing, offline SVG QR Code modal,
 * live MQTT connection status badge, and iOS/Android background auto-reconnect.
 */
const MpRoomHelper = {
  _connStates: {},
  _reconnectHandlers: {},
  _listenersBound: false,
  _wakeLockSentinel: null,
  _wakeLockGames: new Set(),

  init() {
    if (this._listenersBound) return;
    this._listenersBound = true;

    const triggerReconnect = () => {
      if (document.visibilityState === 'hidden') return;
      // Re-acquire Screen Wake Lock if still inside an active multiplayer room
      if (this._wakeLockGames.size > 0) {
        this._acquireWakeLock();
      }
      const activeGame = window.App ? App.activeTab : null;
      if (activeGame && typeof this._reconnectHandlers[activeGame] === 'function') {
        try {
          this._reconnectHandlers[activeGame]();
        } catch (e) {
          console.warn('[MpRoomHelper] Auto-reconnect error:', e);
        }
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        setTimeout(triggerReconnect, 250);
      }
    });

    window.addEventListener('online', () => {
      setTimeout(triggerReconnect, 300);
    });
  },

  async _acquireWakeLock() {
    if (!('wakeLock' in navigator) || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    if (document.visibilityState !== 'visible') return;
    if (this._wakeLockSentinel && !this._wakeLockSentinel.released) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      this._wakeLockSentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (this._wakeLockSentinel === sentinel) {
          this._wakeLockSentinel = null;
        }
      });
    } catch (e) {
      // Silently ignore on low-battery / unsupported browsers
    }
  },

  requestWakeLock(gameId) {
    this.init();
    if (gameId) this._wakeLockGames.add(gameId);
    this._acquireWakeLock();
  },

  async releaseWakeLock(gameId) {
    if (gameId) {
      this._wakeLockGames.delete(gameId);
    } else {
      this._wakeLockGames.clear();
    }
    if (this._wakeLockGames.size === 0 && this._wakeLockSentinel) {
      try {
        await this._wakeLockSentinel.release();
      } catch (e) {}
      this._wakeLockSentinel = null;
    }
  },

  registerAutoReconnect(gameId, fn) {
    this.init();
    this._reconnectHandlers[gameId] = fn;
  },

  unregisterAutoReconnect(gameId) {
    delete this._reconnectHandlers[gameId];
  },

  // Deterministic persistent player ID (anchored to Google ID when signed in so mid-game rejoin always matches!)
  getStablePlayerId(prefix = 'mp') {
    if (window.AuthManager && AuthManager.isGoogleLoggedIn()) {
      const u = AuthManager.getUser();
      if (u && u.googleId) {
        return `${prefix}_g_${String(u.googleId)}`;
      }
    }
    const key = `mp_pid_${prefix}`;
    let pid = window.StorageManager ? StorageManager.get(key, '') : '';
    if (!pid) {
      pid = `${prefix}_${Math.random().toString(36).substring(2, 10)}`;
      if (window.StorageManager) StorageManager.set(key, pid);
    }
    return pid;
  },

  saveActiveRoom(gameId, roomId, isHost = false) {
    if (!gameId || !roomId || !window.StorageManager) return;
    StorageManager.set(`mp_active_room_${gameId}`, {
      roomId: String(roomId).trim().toUpperCase(),
      isHost: !!isHost,
      savedAt: Date.now()
    });
  },

  clearActiveRoom(gameId) {
    if (!gameId || !window.StorageManager) return;
    StorageManager.remove(`mp_active_room_${gameId}`);
  },

  getActiveRoom(gameId) {
    if (!gameId || !window.StorageManager) return null;
    const saved = StorageManager.get(`mp_active_room_${gameId}`, null);
    if (!saved || !saved.roomId) return null;
    // Expire remembered room after 2 hours
    if (Date.now() - (saved.savedAt || 0) > 2 * 60 * 60 * 1000) {
      this.clearActiveRoom(gameId);
      return null;
    }
    return saved;
  },

  dismissRejoinBanner(gameId) {
    this.clearActiveRoom(gameId);
    const el = document.getElementById(`mp-rejoin-banner-${gameId}`);
    if (el) el.remove();
  },

  renderRejoinBanner(gameId, rejoinActionJs) {
    const saved = this.getActiveRoom(gameId);
    if (!saved || !saved.roomId) return '';
    const safeCode = String(saved.roomId).replace(/</g, '&lt;').replace(/'/g, '');
    return `
      <div id="mp-rejoin-banner-${gameId}" class="p-3.5 rounded-3xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-lg shadow-emerald-600/25 flex items-center justify-between gap-2.5 fade-in">
        <div class="min-w-0">
          <div class="text-xs font-black flex items-center gap-1.5">
            <span>🔄</span>
            <span class="truncate">偵測到進行中的房間 #${safeCode}</span>
          </div>
          <p class="text-[10px] text-emerald-100 mt-0.5 truncate">先前中途離開，點此可立即回歸原座位繼續遊戲</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            onclick="${rejoinActionJs.replace(/__CODE__/g, safeCode)}"
            class="tap-scale px-3 py-1.5 rounded-xl bg-white text-emerald-700 text-[11px] font-black shadow-sm"
          >
            回到房間
          </button>
          <button
            onclick="MpRoomHelper.dismissRejoinBanner('${gameId}')"
            class="tap-scale w-7 h-7 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs flex items-center justify-center"
            title="忽略"
          >
            ✕
          </button>
        </div>
      </div>
    `;
  },

  getJoinUrl(gameId, roomCode) {
    const cleanCode = String(roomCode || '').trim().toUpperCase();
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?openExternalBrowser=1#${encodeURIComponent(gameId)}?room=${encodeURIComponent(cleanCode)}`;
  },

  copyJoinLink(gameId, roomCode, gameName = '') {
    const url = this.getJoinUrl(gameId, roomCode);
    const label = gameName ? `${gameName} ` : '';
    const onSuccess = () => {
      if (window.App) App.showToast(`🔗 已複製 ${label}進房連結（房號 ${roomCode}）`, 'success');
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(onSuccess).catch(() => this._fallbackCopy(url, onSuccess));
    } else {
      this._fallbackCopy(url, onSuccess);
    }
  },

  _fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
    if (cb) cb();
  },

  buildQrSvg(url) {
    if (typeof window.qrcode !== 'function') {
      return '<div class="text-xs text-slate-400 py-8">QR 模組載入中...</div>';
    }
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const margin = 2;
      const size = count + margin * 2;
      let path = '';
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            path += `M${c + margin},${r + margin}h1v1h-1z`;
          }
        }
      }
      return `<svg viewBox="0 0 ${size} ${size}" class="w-48 h-48 block" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${path}" fill="#0f172a"/></svg>`;
    } catch (e) {
      console.warn('[MpRoomHelper] QR generation failed:', e);
      return '<div class="text-xs text-rose-500 py-8">QR 產生失敗</div>';
    }
  },

  closeQrModal(fromPopstate = false) {
    const existing = document.getElementById('mp-qr-modal');
    if (existing) existing.remove();
    if (window.App && typeof App.popModalBackHandler === 'function') {
      App.popModalBackHandler('mp-qr-modal', fromPopstate);
    }
  },

  openQrModal(gameId, roomCode, gameName = '多人房間') {
    this.closeQrModal(true);

    const cleanCode = String(roomCode || '').trim().toUpperCase();
    const joinUrl = this.getJoinUrl(gameId, cleanCode);
    const svg = this.buildQrSvg(joinUrl);

    const modal = document.createElement('div');
    modal.id = 'mp-qr-modal';
    modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4 fade-in';
    modal.onclick = (e) => { if (e.target === modal) this.closeQrModal(false); };

    const safeName = String(gameName).replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeCode = cleanCode.replace(/</g, '&lt;').replace(/>/g, '&gt;');

    modal.innerHTML = `
      <div class="w-full max-w-xs rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 text-center space-y-4">
        <div class="flex items-center justify-between">
          <div class="text-left">
            <div class="text-xs font-extrabold text-indigo-600 dark:text-indigo-400">${safeName}</div>
            <h3 class="text-base font-black text-slate-900 dark:text-white">掃碼快速進房</h3>
          </div>
          <button onclick="MpRoomHelper.closeQrModal(false)" class="tap-scale w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center text-sm font-bold">✕</button>
        </div>

        <div class="inline-flex items-center justify-center p-3 rounded-2xl bg-white border-2 border-slate-200 shadow-inner">
          ${svg}
        </div>

        <div class="space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-widest text-slate-400">房間代碼</div>
          <div class="text-2xl font-mono font-black tracking-[0.2em] text-indigo-600 dark:text-indigo-400">${safeCode}</div>
          <p class="text-[11px] text-slate-400">手機相機掃描即可直接自動加入房間</p>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-1">
          <button
            onclick="MpRoomHelper.copyJoinLink('${gameId}', '${safeCode}', '${safeName}')"
            class="tap-scale py-2.5 px-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-md shadow-indigo-600/25"
          >
            🔗 複製連結
          </button>
          <button
            onclick="MpRoomHelper.closeQrModal(false)"
            class="tap-scale py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold"
          >
            關閉
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    if (window.App && typeof App.pushModalBackHandler === 'function') {
      App.pushModalBackHandler('mp-qr-modal', (fromPop) => this.closeQrModal(fromPop));
    }
  },

  setConnectionState(gameId, status) {
    const prev = this._connStates[gameId];
    this._connStates[gameId] = status;
    if (status === 'connected') {
      this.requestWakeLock(gameId);
      if (prev !== 'connected' && window.App && App.sound) {
        App.sound.play('join');
      }
    } else if (status === 'offline') {
      this.releaseWakeLock(gameId);
    }
    const badge = document.getElementById(`mp-conn-badge-${gameId}`);
    if (!badge) return;
    const meta = this._getStatusMeta(status);
    badge.className = meta.cls;
    badge.innerHTML = `<span class="w-2 h-2 rounded-full ${meta.dot}"></span><span>${meta.label}</span>`;
  },

  _getStatusMeta(status) {
    if (status === 'reconnecting') {
      return {
        label: '重連中...',
        dot: 'bg-amber-400 animate-pulse',
        cls: 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-[10px] font-extrabold text-amber-700 dark:text-amber-300'
      };
    }
    if (status === 'offline') {
      return {
        label: '連線中斷',
        dot: 'bg-rose-500',
        cls: 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-[10px] font-extrabold text-rose-600 dark:text-rose-300'
      };
    }
    return {
      label: '即時連線中',
      dot: 'bg-emerald-500',
      cls: 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300'
    };
  },

  renderRoomBar(gameId, roomCode, gameName = '') {
    const cleanCode = String(roomCode || '').trim().toUpperCase();
    const status = this._connStates[gameId] || 'connected';
    const meta = this._getStatusMeta(status);
    const safeName = String(gameName).replace(/'/g, '').replace(/"/g, '');
    const safeCode = cleanCode.replace(/'/g, '').replace(/"/g, '');

    return `
      <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-xs">
        <span id="mp-conn-badge-${gameId}" class="${meta.cls}">
          <span class="w-2 h-2 rounded-full ${meta.dot}"></span>
          <span>${meta.label}</span>
        </span>
        <div class="flex items-center gap-1.5">
          <button
            onclick="MpRoomHelper.copyJoinLink('${gameId}', '${safeCode}', '${safeName}')"
            class="tap-scale px-2.5 py-1 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-[11px] font-extrabold border border-indigo-200/60 dark:border-indigo-800/60"
          >
            🔗 進房連結
          </button>
          <button
            onclick="MpRoomHelper.openQrModal('${gameId}', '${safeCode}', '${safeName}')"
            class="tap-scale px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-[11px] font-extrabold border border-slate-200/80 dark:border-slate-600/80"
          >
            📷 QR 碼
          </button>
        </div>
      </div>
    `;
  }
};

window.MpRoomHelper = MpRoomHelper;
MpRoomHelper.init();
