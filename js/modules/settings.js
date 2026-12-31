/**
 * My App - Settings Module
 * Nickname management (no avatar), Theme selection, Mobile installation guide, Reset button
 */
const SettingsModule = {
  id: 'settings',
  name: '設定',
  icon: 'settings',

  render() {
    const settings = StorageManager.get('settings', { theme: 'system', userName: 'default' });
    const currentName = (window.App && App.getDisplayName) ? App.getDisplayName() : (settings.userName || 'default');
    const isGoogle = window.AuthManager && AuthManager.isGoogleLoggedIn();
    const gUser = isGoogle ? AuthManager.getUser() : null;
    const members = window.AuthManager ? AuthManager.getMembers() : [];

    // Mount official Google Sign-In button after DOM paints if currently in Guest mode
    if (!isGoogle && window.AuthManager) {
      requestAnimationFrame(() => AuthManager.mountGoogleButton('settings-google-signin-btn'));
    }

    return `
      <div class="space-y-5 fade-in pb-20">
        <!-- Header -->
        <div class="pt-2">
          <h1 class="text-2xl font-black tracking-tight text-slate-900 dark:text-white">系統設定</h1>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">帳號身分、個人偏好與手機安裝</p>
        </div>

        <!-- Account Identity Card: Google Account -->
        <div class="rounded-3xl bg-white dark:bg-slate-800/90 p-5 border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-2">
              <i data-lucide="user-check" class="w-4 h-4 text-indigo-500"></i>
              <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Google 帳號與暱稱</h2>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              ${isGoogle ? '🔵 Google 已登入' : '請先登入 Google'}
            </span>
          </div>

          ${isGoogle ? `
            <div class="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50 flex items-center justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                ${gUser.avatar
                  ? `<img src="${AuthManager.escapeHtml(gUser.avatar)}" alt="" referrerpolicy="no-referrer" class="w-11 h-11 rounded-full ring-2 ring-emerald-500/60 shrink-0" />`
                  : `<div class="w-11 h-11 rounded-full bg-emerald-500 text-white font-black flex items-center justify-center shrink-0">${AuthManager.escapeHtml((gUser.nickname || 'G').slice(0, 1))}</div>`
                }
                <div class="min-w-0">
                  <div class="text-xs font-black text-slate-900 dark:text-white truncate">${AuthManager.escapeHtml(gUser.nickname || gUser.name)}</div>
                  <div class="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">打卡時可被旅伴 @ 標記</div>
                </div>
              </div>
              <button
                onclick="AuthManager.signOut()"
                class="shrink-0 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-red-500 tap-scale"
              >
                登出
              </button>
            </div>
          ` : `
            <div class="p-3.5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/60 dark:border-indigo-800/40 space-y-2.5 text-center">
              <p class="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                請使用 <strong>Google 帳號登入</strong> 以啟用雲端同步與 @ 標記旅伴功能
              </p>
              <div id="settings-google-signin-btn" class="flex justify-center min-h-[42px]"></div>
            </div>
          `}

          <div>
            <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              對外顯示與被 @ 的自訂暱稱
            </label>
            <div class="flex space-x-2">
              <input 
                type="text" 
                id="nickname-input" 
                value="${window.AuthManager ? AuthManager.escapeHtml(currentName) : currentName}" 
                placeholder="輸入您的自訂名稱..."
                onblur="SettingsModule.saveUserName(true)"
                onkeydown="if(event.key==='Enter') { SettingsModule.saveUserName(false); this.blur(); }"
                class="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition"
              />
              <button 
                onclick="SettingsModule.saveUserName(false)" 
                class="tap-scale px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md shadow-indigo-600/25 shrink-0"
              >
                儲存
              </button>
            </div>
          </div>

          <!-- Registered Google Members Preview -->
          <div class="pt-2 border-t border-slate-100 dark:border-slate-700/60 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                已登入的 Google 成員（可被 @ 標記：${members.length} 人）
              </span>
              <button
                onclick="AuthManager.fetchMembers(true).then(() => App.render())"
                class="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 tap-scale"
              >
                重新整理
              </button>
            </div>
            ${members.length === 0 ? `
              <p class="text-[10px] text-slate-400">尚未有成員登入 Google，登入後會自動加入此清單。</p>
            ` : `
              <div class="flex flex-wrap gap-1.5">
                ${members.map(m => `
                  <span class="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-700/80 text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    ${m.avatar
                      ? `<img src="${AuthManager.escapeHtml(m.avatar)}" alt="" referrerpolicy="no-referrer" class="w-5 h-5 rounded-full object-cover" />`
                      : `<span class="w-5 h-5 rounded-full bg-indigo-500 text-white text-[9px] flex items-center justify-center">${AuthManager.escapeHtml((m.nickname || m.name || '?').slice(0, 1))}</span>`
                    }
                    <span>@${AuthManager.escapeHtml(m.nickname || m.name)}</span>
                  </span>
                `).join('')}
              </div>
            `}
          </div>
        </div>

        <!-- Appearance & Sound Effects Section -->
        <div class="rounded-3xl bg-white dark:bg-slate-800/90 p-5 border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
          <div class="space-y-3">
            <div class="flex items-center space-x-2">
              <i data-lucide="moon" class="w-4 h-4 text-indigo-500"></i>
              <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">外觀主題</h2>
            </div>

            <div class="grid grid-cols-3 gap-2 pt-1">
              <button onclick="SettingsModule.setTheme('system')" class="tap-scale flex flex-col items-center p-3 rounded-2xl border text-xs font-medium transition ${
                settings.theme === 'system' 
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 font-bold' 
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }">
                <i data-lucide="smartphone" class="w-5 h-5 mb-1.5"></i>
                跟隨系統
              </button>
              <button onclick="SettingsModule.setTheme('light')" class="tap-scale flex flex-col items-center p-3 rounded-2xl border text-xs font-medium transition ${
                settings.theme === 'light' 
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 font-bold' 
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }">
                <i data-lucide="sun" class="w-5 h-5 mb-1.5"></i>
                明亮模式
              </button>
              <button onclick="SettingsModule.setTheme('dark')" class="tap-scale flex flex-col items-center p-3 rounded-2xl border text-xs font-medium transition ${
                settings.theme === 'dark' 
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 font-bold' 
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }">
                <i data-lucide="moon-star" class="w-5 h-5 mb-1.5"></i>
                深色模式
              </button>
            </div>
          </div>

          <!-- Game Sound Feedback Toggle -->
          <div class="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <span>🔊</span>
                <span>遊戲音效回饋</span>
              </div>
              <p class="text-[10px] text-slate-400 mt-0.5">進房、倒數、答對與紅線警告提示音（零外部音檔）</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button
                onclick="App.sound && App.sound.play('success', true)"
                class="tap-scale px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-700 text-[10px] font-extrabold text-slate-600 dark:text-slate-200"
              >
                試聽
              </button>
              <button
                onclick="SettingsModule.toggleSound()"
                class="tap-scale w-11 h-6 rounded-full p-0.5 transition-colors ${settings.soundEnabled !== false ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'}"
                aria-label="切換遊戲音效"
              >
                <div class="w-5 h-5 rounded-full bg-white shadow transition-transform ${settings.soundEnabled !== false ? 'translate-x-5' : 'translate-x-0'}"></div>
              </button>
            </div>
          </div>
        </div>

        <!-- PWA Installation Guide & Version Check -->
        <div class="rounded-3xl bg-white dark:bg-slate-800/90 p-5 border border-slate-100 dark:border-slate-800 shadow-sm space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center space-x-2">
              <i data-lucide="smartphone-nfc" class="w-4 h-4 text-violet-500"></i>
              <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">MyApp 安裝與版本</h2>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
              (window.App && App.isPwaStandalone && App.isPwaStandalone())
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
            }">
              ${(window.App && App.isPwaStandalone && App.isPwaStandalone()) ? '✅ 桌面 APP 模式' : '🌐 瀏覽器模式'} · ${window.App ? App.APP_VERSION : 'v77'}
            </span>
          </div>

          <div class="grid ${(window.App && App.isPwaStandalone && App.isPwaStandalone()) ? 'grid-cols-1' : 'grid-cols-2'} gap-2">
            ${!(window.App && App.isPwaStandalone && App.isPwaStandalone()) ? `
              <button
                onclick="App.triggerPwaInstall()"
                class="tap-scale py-2.5 px-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-md shadow-indigo-600/20 flex items-center justify-center gap-1.5"
              >
                <span>📲</span>
                <span>${(window.App && App.pwa && App.pwa.deferredPrompt) ? '一鍵安裝 MyApp' : '安裝到桌面'}</span>
              </button>
            ` : ''}
            <button
              onclick="App.checkForPwaUpdate()"
              class="tap-scale py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <span>🔄</span>
              <span>檢查最新版本</span>
            </button>
          </div>

          <div class="space-y-2.5 text-xs">
            <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 space-y-1.5">
              <div class="flex items-center space-x-2 font-bold text-slate-900 dark:text-white">
                <span class="text-base">🍎</span>
                <span>iPhone (iOS Safari) 安裝方式：</span>
              </div>
              <p class="text-slate-500 dark:text-slate-400 leading-relaxed text-[11px] pl-6">
                1. 使用 Safari 開啟線上網址<br>
                2. 點擊瀏覽器底部正中間的「分享」按鈕（📤）<br>
                3. 滑動選單並點選「加入主畫面」<br>
                4. 點擊右上角「新增」，桌面即可常駐 <strong>MyApp</strong> 圖示！
              </p>
            </div>

            <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 space-y-1.5">
              <div class="flex items-center space-x-2 font-bold text-slate-900 dark:text-white">
                <span class="text-base">🤖</span>
                <span>Android (安卓 Chrome) 安裝方式：</span>
              </div>
              <p class="text-slate-500 dark:text-slate-400 leading-relaxed text-[11px] pl-6">
                1. 使用 Chrome 開啟線上網址（可直接點上方「一鍵安裝」）<br>
                2. 或點擊右上角「三個點選單 (⋮)」<br>
                3. 點選「安裝應用程式」或「加到主畫面」<br>
                4. 確認後即可在桌面全螢幕開啟 <strong>MyApp</strong>！
              </p>
            </div>
          </div>
        </div>

        <!-- Reset Button Section at the Very Bottom -->
        <div class="pt-2">
          <button 
            onclick="SettingsModule.confirmReset()" 
            class="tap-scale w-full py-3.5 px-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 font-bold text-xs flex items-center justify-center space-x-2 hover:bg-red-100/60 dark:hover:bg-red-950/50 transition shadow-sm"
          >
            <i data-lucide="rotate-ccw" class="w-4 h-4"></i>
            <span>重置</span>
          </button>
          <p class="text-[11px] text-slate-400 dark:text-slate-500 text-center mt-2 leading-relaxed">
            重置將會清除本機所有相關檔案與自訂內容，回到最原始的狀態。
          </p>
        </div>
      </div>
    `;
  },

  async saveUserName(silent = false) {
    const input = document.getElementById('nickname-input');
    if (!input) return;
    const newName = input.value.trim();
    if (!newName) {
      if (!silent) App.showToast('名稱不能為空', 'error');
      return;
    }
    if (window.AuthManager) {
      await AuthManager.updateNickname(newName);
    } else {
      const settings = StorageManager.get('settings', {});
      settings.userName = newName;
      StorageManager.set('settings', settings);
      App.updateHeader();
    }
    if (!silent) App.showToast('名稱已更新並同步！', 'success');
  },

  toggleSound() {
    const settings = StorageManager.get('settings', {});
    const next = settings.soundEnabled === false;
    settings.soundEnabled = next;
    StorageManager.set('settings', settings);
    if (next && window.App && App.sound) App.sound.play('tap', true);
    App.render();
    App.showToast(next ? '🔊 已開啟遊戲音效' : '🔇 已靜音遊戲音效', 'info');
  },

  setTheme(theme) {
    const settings = StorageManager.get('settings', {});
    settings.theme = theme;
    StorageManager.set('settings', settings);
    App.applyTheme();
    App.render();
    App.showToast(`已切換主題：${theme === 'system' ? '跟隨系統' : theme === 'dark' ? '深色模式' : '明亮模式'}`, 'info');
  },

  confirmReset() {
    App.confirm({
      title: '確定要重置嗎？',
      message: '這將會刪除本機相關所有檔案與自訂設定，回到最原始的狀態！',
      confirmText: '確定重置',
      cancelText: '取消',
      isDestructive: true,
      onConfirm: () => {
        StorageManager.clearAll();
        App.showToast('已重置為原始狀態', 'info');
        setTimeout(() => location.reload(), 400);
      }
    });
  }
};

window.SettingsModule = SettingsModule;
