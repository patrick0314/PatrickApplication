/**
 * My App - Hidden Word Module (《魔鬼的計謀 3》關鍵字猜謎 / 藏詞作戰)
 * Powered by Gemini Embedding AI Semantic Similarity via Google Apps Script proxy
 * (GEMINI_API_KEY stored strictly in GAS Script Properties — never exposed to frontend).
 *
 * Modes:
 * 1. 多人開房攻防戰 (MQTT Real-time):
 *    - Players take turns as Setter (防守方) holding a private hidden noun (never leaked over MQTT)
 *    - Setter gives related hints; AI outputs 0–100% semantic similarity; >=95% redline immediately terminates hints
 *    - Attackers deduce and submit guesses anytime for tiered early-solve points
 * 2. 單人 AI 猜關鍵字 (Semantle / 猜鹽模式):
 *    - Guess any Traditional Chinese noun and follow AI similarity temperature bars to 100%
 */
const HiddenWordModule = {
  id: 'hiddenword',
  name: '關鍵字猜謎',
  icon: 'brain',

  DATA_URL: './js/data/hiddenword-data.json',
  TOPIC_PREFIX: 'patrick_app/hiddenword/v1',
  BROKERS: [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ],

  state: {
    // View: 'home' | 'solo_play' | 'mp_room' | 'mp_play' | 'mp_result'
    currentView: 'home',

    // AI Backend Status
    aiStatus: 'checking', // 'checking' | 'ready' | 'missing_key' | 'needs_deploy' | 'error'
    aiStatusMsg: '',

    // Wordbank
    dataLoaded: false,
    dataLoading: false,
    categories: [],
    wordsByCat: {},
    allWords: [],

    // Config
    selectedCategory: 'all',
    redlineThreshold: 95, // 90 | 95
    maxHints: 10,         // 8 | 10
    maxGuessesPerPlayer: 3, // 3 | 5

    // Solo Mode State
    soloSecret: '',
    soloCategory: 'all',
    soloGuesses: [],      // [{ word, score, exact, turn }]
    soloLastGuess: null,
    soloSolved: false,
    soloGaveUp: false,
    soloBusy: false,

    // Multiplayer MQTT State
    client: null,
    connected: false,
    connecting: false,
    brokerIndex: 0,
    roomId: '',
    joinInput: '',
    myPlayerId: '',
    myPlayerName: '',
    myAvatar: '',
    isHost: false,
    players: [],          // [{ id, name, avatar, isHost, totalScore, lastSeen }]

    // Multiplayer Match State
    turnOrder: [],        // playerIds
    turnIndex: 0,
    setterId: '',
    roundPhase: 'picking', // 'picking' | 'hinting' | 'final_guess' | 'round_reveal'
    setterCandidates: [],
    myPrivateSecret: '',  // ONLY stored locally on current Setter's device!
    revealedSecret: '',
    hints: [],            // [{ word, score, turn, triggeredRedline }]
    redlineTriggered: false,
    attackLog: [],        // [{ playerId, playerName, word, score, isCorrect, ptsEarned, hintCountAtGuess }]
    solvedPlayerIds: [],
    guessCounts: {},      // { [playerId]: count }
    roundSummary: null,   // { secret, setterPts, setterBonus, reason }
    mpBusy: false,
    finalCountdownEnd: 0,
    finalTimeLeft: 30
  },

  _initialized: false,
  _heartbeatTimer: null,
  _finalTimer: null,
  _recentWords: new Set(),

  // =========================================================================
  // Init & Dataset / AI Health Check
  // =========================================================================
  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.syncPlayerIdentity();
    this.loadWordbank();
    this.checkAiEngine();
  },

  syncPlayerIdentity() {
    const gUser = (window.AuthManager && AuthManager.isGoogleLoggedIn()) ? AuthManager.getUser() : null;
    if (!this.state.myPlayerId) {
      this.state.myPlayerId = gUser ? `g_${gUser.googleId}` : `hw_${Math.random().toString(36).slice(2, 10)}`;
    }
    this.state.myPlayerName = window.AuthManager
      ? AuthManager.getDisplayName()
      : (StorageManager.get('settings', {}).userName || '玩家');
    this.state.myAvatar = gUser ? (gUser.avatar || '') : '';
  },

  escapeHtml(str) {
    return window.AuthManager ? AuthManager.escapeHtml(str) : String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },

  async loadWordbank() {
    if (this.state.dataLoaded || this.state.dataLoading) return;
    this.state.dataLoading = true;
    try {
      const res = await fetch(this.DATA_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      this.state.categories = json.categories || [];
      this.state.wordsByCat = json.words || {};
      const all = [];
      const seen = new Set();
      Object.keys(this.state.wordsByCat).forEach(cat => {
        (this.state.wordsByCat[cat] || []).forEach(w => {
          if (!seen.has(w)) {
            seen.add(w);
            all.push(w);
          }
        });
      });
      this.state.allWords = all;
      this.state.dataLoaded = true;
    } catch (e) {
      console.error('[HiddenWord] Wordbank load error:', e);
    } finally {
      this.state.dataLoading = false;
      if (window.App && App.activeTab === 'hiddenword') this.renderView();
    }
  },

  async checkAiEngine(showToast = false) {
    this.state.aiStatus = 'checking';
    try {
      const res = await CloudStorage.get('hiddenword_ping');
      if (res && res.ok && res.configured) {
        this.state.aiStatus = 'ready';
        this.state.aiStatusMsg = 'Gemini AI 語意裁判已連線';
        if (showToast) App.showToast('✅ Gemini AI 語意裁判運作正常！', 'success');
      } else {
        this.state.aiStatus = 'missing_key';
        this.state.aiStatusMsg = '請於 GAS 指令碼屬性設定 GEMINI_API_KEY';
      }
    } catch (err) {
      const msg = (err && err.message) ? err.message : '';
      if (err && (err.isNeedsDeploy || msg.includes('Unknown GET action'))) {
        this.state.aiStatus = 'needs_deploy';
        this.state.aiStatusMsg = '請更新部署新版 GAS 後端以啟用 AI 裁判';
      } else if (msg.includes('GEMINI_API_KEY')) {
        this.state.aiStatus = 'missing_key';
        this.state.aiStatusMsg = '尚未在 GAS 設定 GEMINI_API_KEY';
      } else {
        this.state.aiStatus = 'error';
        this.state.aiStatusMsg = msg || '無法連線至 AI 裁判';
      }
      if (showToast) App.showToast(this.state.aiStatusMsg, 'error');
    }
    if (window.App && App.activeTab === 'hiddenword') this.renderView();
  },

  calibrateRawCosine(rawCos) {
    // Empirically calibrated for Google gemini-embedding-001 (SEMANTIC_SIMILARITY) on zh-TW nouns:
    // unrelated ~0.77-0.81 -> 4-17%, related ~0.86-0.89 -> 41-58%, strong ~0.92 -> 75%, near-synonym ~0.955+ -> 94-96%+
    const floor = 0.76;
    const ceil = 0.965;
    const t = Math.max(0, Math.min(1, (Number(rawCos) - floor) / (ceil - floor)));
    const cal = Math.round(Math.pow(t, 1.25) * 995) / 10;
    return Math.max(0.5, Math.min(99.5, cal));
  },

  async querySimilarity(secret, guess) {
    const res = await CloudStorage.post('hiddenword_similarity', { secret, guess });
    if (!res || res.ok === false) {
      throw new Error((res && res.error) ? res.error : 'AI 語意分析失敗');
    }
    const exact = !!res.exact;
    const score = exact
      ? 100
      : (typeof res.rawCos === 'number' ? this.calibrateRawCosine(res.rawCos) : Number(res.score || 0));
    return {
      exact,
      score,
      rawCos: res.rawCos
    };
  },

  pickRandomWords(catId, count = 1) {
    let pool = (catId === 'all' || !this.state.wordsByCat[catId])
      ? [...this.state.allWords]
      : [...this.state.wordsByCat[catId]];
    if (pool.length === 0) return ['太陽'];

    let fresh = pool.filter(w => !this._recentWords.has(w));
    if (fresh.length < count) {
      this._recentWords.clear();
      fresh = [...pool];
    }
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    const chosen = fresh.slice(0, count);
    chosen.forEach(w => this._recentWords.add(w));
    return chosen;
  },

  containsSecretChar(secret, hint) {
    const s = String(secret || '').trim();
    const h = String(hint || '').trim();
    if (!s || !h) return false;
    if (s.toLowerCase() === h.toLowerCase()) return true;
    // Check if any CJK character of secret appears in hint
    for (const ch of s) {
      if (/[\u4e00-\u9fff]/.test(ch) && h.includes(ch)) return true;
    }
    return false;
  },

  getHeatMeta(score, redline = 95) {
    if (score >= 100) return { label: '命中！', emoji: '🎉', bar: 'from-emerald-400 to-teal-500', text: 'text-emerald-500', badge: 'bg-emerald-500 text-white' };
    if (score >= redline) return { label: '突破紅線', emoji: '🚨', bar: 'from-rose-500 to-red-600', text: 'text-rose-500', badge: 'bg-rose-500 text-white' };
    if (score >= 80) return { label: '極度灼熱', emoji: '💥', bar: 'from-orange-500 to-rose-500', text: 'text-orange-500', badge: 'bg-orange-500 text-white' };
    if (score >= 60) return { label: '升溫接近', emoji: '🔥', bar: 'from-amber-400 to-orange-500', text: 'text-amber-500', badge: 'bg-amber-500 text-white' };
    if (score >= 40) return { label: '微溫有感', emoji: '🌤️', bar: 'from-yellow-400 to-amber-400', text: 'text-yellow-500', badge: 'bg-yellow-500/20 text-yellow-600 dark:text-yellow-400' };
    if (score >= 22) return { label: '微涼偏遠', emoji: '🧊', bar: 'from-sky-400 to-cyan-400', text: 'text-sky-500', badge: 'bg-sky-500/20 text-sky-600 dark:text-sky-400' };
    return { label: '冰冷無關', emoji: '❄️', bar: 'from-slate-400 to-blue-400', text: 'text-slate-400', badge: 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300' };
  },

  // =========================================================================
  // Solo Mode Logic
  // =========================================================================
  selectCategory(catId) {
    this.state.selectedCategory = catId;
    if (this.state.currentView === 'mp_room' && this.state.isHost) this.broadcastRoomConfig();
    this.renderView();
  },

  selectRedline(val) {
    this.state.redlineThreshold = val;
    if (this.state.currentView === 'mp_room' && this.state.isHost) this.broadcastRoomConfig();
    this.renderView();
  },

  selectMaxHints(val) {
    this.state.maxHints = val;
    if (this.state.currentView === 'mp_room' && this.state.isHost) this.broadcastRoomConfig();
    this.renderView();
  },

  selectMaxGuesses(val) {
    this.state.maxGuessesPerPlayer = val;
    if (this.state.currentView === 'mp_room' && this.state.isHost) this.broadcastRoomConfig();
    this.renderView();
  },

  startSoloGame() {
    if (!this.state.dataLoaded) {
      App.showToast('詞庫載入中，請稍候...', 'info');
      return;
    }
    const [word] = this.pickRandomWords(this.state.selectedCategory, 1);
    this.state.soloSecret = word;
    this.state.soloCategory = this.state.selectedCategory;
    this.state.soloGuesses = [];
    this.state.soloLastGuess = null;
    this.state.soloSolved = false;
    this.state.soloGaveUp = false;
    this.state.soloBusy = false;
    this.state.currentView = 'solo_play';
    this.renderView();
    if (window.App) App.scrollToTop(false);
  },

  async submitSoloGuess() {
    if (this.state.soloBusy || this.state.soloSolved || this.state.soloGaveUp) return;
    const input = document.getElementById('hw-solo-input');
    const word = (input ? input.value : '').trim();
    if (!word) {
      App.showToast('請輸入一個中文名詞', 'error');
      return;
    }
    if (word.length > 16) {
      App.showToast('請輸入簡短名詞（16 字以內）', 'error');
      return;
    }

    const dup = this.state.soloGuesses.find(g => g.word.toLowerCase() === word.toLowerCase());
    if (dup) {
      App.showToast(`「${word}」已經猜過囉（相似度 ${dup.score}%）`, 'info');
      if (input) input.value = '';
      return;
    }

    this.state.soloBusy = true;
    this.renderView();

    try {
      const res = await this.querySimilarity(this.state.soloSecret, word);
      const entry = {
        word,
        score: res.exact ? 100 : res.score,
        exact: res.exact,
        turn: this.state.soloGuesses.length + 1
      };
      this.state.soloGuesses.push(entry);
      this.state.soloLastGuess = entry;

      if (res.exact) {
        this.state.soloSolved = true;
        if ('vibrate' in navigator) navigator.vibrate([30, 30, 50]);
        if (window.App && App.sound) App.sound.play('success');
        App.showToast(`🎉 恭喜！第 ${entry.turn} 步猜中「${this.state.soloSecret}」！`, 'success');
      } else if (entry.score >= 85) {
        if ('vibrate' in navigator) navigator.vibrate(25);
        if (window.App && App.sound) App.sound.play('tap');
      }
    } catch (err) {
      App.showToast(err.message || 'AI 計算失敗，請檢查 GAS 部署與 API Key', 'error');
    } finally {
      this.state.soloBusy = false;
      this.renderView();
      setTimeout(() => {
        const el = document.getElementById('hw-solo-input');
        if (el && !this.state.soloSolved && !this.state.soloGaveUp) el.focus();
      }, 60);
    }
  },

  giveUpSolo() {
    App.confirm({
      title: '確定要放棄並揭曉謎底嗎？',
      message: '揭曉後可以馬上開新的一題挑戰。',
      confirmText: '看答案',
      cancelText: '再想一下',
      isDestructive: false,
      onConfirm: () => {
        this.state.soloGaveUp = true;
        this.renderView();
      }
    });
  },

  copySoloShare() {
    const steps = this.state.soloGuesses.length;
    const best = this.state.soloGuesses.reduce((m, g) => Math.max(m, g.score), 0);
    const cat = this.state.categories.find(c => c.id === this.state.soloCategory);
    const text = this.state.soloSolved
      ? `🧠 關鍵字猜謎（魔鬼的計謀模式）\n分類：${cat ? cat.name : '全部隨機'}\n🎉 我只花了 ${steps} 步就破譯隱藏關鍵字！\n🔥 軌跡：${this.state.soloGuesses.slice(0, 5).map(g => `${g.score}%`).join(' → ')} ... → 100%`
      : `🧠 關鍵字猜謎｜我猜了 ${steps} 步最高逼近 ${best}%，差一點就破譯了！`;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => App.showToast('📋 已複製戰績！', 'success'));
    } else {
      App.showToast('已複製戰績', 'info');
    }
  },

  // =========================================================================
  // Multiplayer Real-time MQTT Engine (Devil's Plan 3 Hidden Word Rules!)
  // =========================================================================
  createRoom() {
    if (!this.state.dataLoaded) {
      App.showToast('詞庫載入中，請稍候...', 'info');
      return;
    }
    this.syncPlayerIdentity();
    const code = String(Math.floor(1000 + Math.random() * 9000));
    this.connectToRoom(code, true);
  },

  joinRoom() {
    const input = document.getElementById('hw-join-input');
    const code = (input ? input.value : this.state.joinInput || '').replace(/\D/g, '').slice(0, 6);
    if (!code || code.length < 4) {
      App.showToast('請輸入 4 位數房號', 'error');
      return;
    }
    this.syncPlayerIdentity();
    this.connectToRoom(code, false);
  },

  autoJoinRoom(code) {
    const clean = String(code || '').replace(/\D/g, '').slice(0, 6);
    if (!clean || clean.length < 4 || this.state.roomId === clean) return;
    this.state.joinInput = clean;
    const go = () => {
      this.syncPlayerIdentity();
      this.connectToRoom(clean, false);
    };
    if (this.state.dataLoaded) {
      go();
    } else {
      const iv = setInterval(() => {
        if (this.state.dataLoaded) {
          clearInterval(iv);
          go();
        }
      }, 150);
    }
  },

  connectToRoom(roomId, isHost) {
    this.disconnectRoom(false);
    if (typeof mqtt === 'undefined') {
      App.showToast('多人連線元件未載入，請重新整理', 'error');
      return;
    }

    this.state.roomId = roomId;
    this.state.isHost = isHost;
    this.state.connecting = true;
    this.state.connected = false;
    this.state.players = [{
      id: this.state.myPlayerId,
      name: this.state.myPlayerName,
      avatar: this.state.myAvatar,
      isHost,
      totalScore: 0,
      lastSeen: Date.now()
    }];
    this.state.currentView = 'mp_room';
    this.renderView();

    const brokerUrl = this.BROKERS[this.state.brokerIndex % this.BROKERS.length];
    const clientId = `hw_${this.state.myPlayerId.slice(-8)}_${Math.random().toString(16).slice(2, 6)}`;

    try {
      const client = mqtt.connect(brokerUrl, {
        clientId,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 3000
      });
      this.state.client = client;
      const baseTopic = `${this.TOPIC_PREFIX}/${roomId}`;

      client.on('connect', () => {
        this.state.connected = true;
        this.state.connecting = false;
        if (window.MpRoomHelper) {
          MpRoomHelper.setConnectionState('hiddenword', 'connected');
          MpRoomHelper.saveActiveRoom('hiddenword', roomId, isHost);
        }
        client.subscribe(`${baseTopic}/#`, { qos: 0 });
        this.publish('presence', {
          type: 'join',
          player: {
            id: this.state.myPlayerId,
            name: this.state.myPlayerName,
            avatar: this.state.myAvatar,
            isHost: this.state.isHost
          }
        });

        if (this._heartbeatTimer) clearInterval(this._heartbeatTimer);
        this._heartbeatTimer = setInterval(() => {
          if (!this.state.connected) return;
          this.publish('presence', {
            type: 'heartbeat',
            player: {
              id: this.state.myPlayerId,
              name: this.state.myPlayerName,
              avatar: this.state.myAvatar,
              isHost: this.state.isHost
            }
          });
          if (this.state.currentView === 'mp_room') {
            const now = Date.now();
            const before = this.state.players.length;
            this.state.players = this.state.players.filter(p => p.id === this.state.myPlayerId || (now - (p.lastSeen || now)) < 25000);
            if (this.state.players.length !== before) this.renderView();
          }
        }, 5000);

        App.showToast(isHost ? `😈 已建立藏詞房間 #${roomId}` : `✅ 已加入房間 #${roomId}`, 'success');
        this.renderView();
      });

      client.on('message', (topic, message) => {
        try {
          const payload = JSON.parse(message.toString());
          const sub = topic.split('/').pop();
          this.handleMqttMessage(sub, payload);
        } catch (e) {}
      });

      client.on('reconnect', () => {
        if (window.MpRoomHelper) MpRoomHelper.setConnectionState('hiddenword', 'reconnecting');
      });

      client.on('close', () => {
        this.state.connected = false;
        if (window.MpRoomHelper) MpRoomHelper.setConnectionState('hiddenword', this.state.roomId ? 'reconnecting' : 'offline');
      });

      client.on('error', () => {
        if (window.MpRoomHelper) MpRoomHelper.setConnectionState('hiddenword', 'reconnecting');
        if (!this.state.connected && this.state.brokerIndex < this.BROKERS.length - 1) {
          this.state.brokerIndex++;
          this.connectToRoom(roomId, isHost);
        }
      });

      if (window.MpRoomHelper) {
        MpRoomHelper.registerAutoReconnect('hiddenword', () => {
          if (this.state.roomId && (!this.state.connected || !this.state.client || !this.state.client.connected)) {
            MpRoomHelper.setConnectionState('hiddenword', 'reconnecting');
            if (this.state.client && typeof this.state.client.reconnect === 'function') {
              this.state.client.reconnect();
            } else {
              this.connectToRoom(this.state.roomId, this.state.isHost);
            }
          }
        });
      }
    } catch (e) {
      this.state.connecting = false;
      App.showToast('連線失敗，請稍後重試', 'error');
      this.state.currentView = 'home';
      this.renderView();
    }
  },

  publish(channel, payload) {
    if (!this.state.client || !this.state.connected || !this.state.roomId) return;
    const topic = `${this.TOPIC_PREFIX}/${this.state.roomId}/${channel}`;
    this.state.client.publish(topic, JSON.stringify({
      ...payload,
      senderId: this.state.myPlayerId,
      ts: Date.now()
    }));
  },

  disconnectRoom(returnHome = true) {
    if (this._heartbeatTimer) { clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; }
    this.stopFinalCountdown();
    if (this.state.client) {
      try {
        if (this.state.connected) {
          this.publish('presence', { type: 'leave', playerId: this.state.myPlayerId });
        }
        this.state.client.end(true);
      } catch (e) {}
      this.state.client = null;
    }
    this.state.connected = false;
    this.state.connecting = false;
    this.state.roomId = '';
    this.state.isHost = false;
    this.state.players = [];
    this.state.myPrivateSecret = '';
    if (returnHome && window.MpRoomHelper) MpRoomHelper.clearActiveRoom('hiddenword');
    if (returnHome) {
      this.state.currentView = 'home';
      this.renderView();
    }
  },

  broadcastRoomConfig() {
    if (!this.state.isHost) return;
    this.publish('room_state', {
      category: this.state.selectedCategory,
      redlineThreshold: this.state.redlineThreshold,
      maxHints: this.state.maxHints,
      maxGuessesPerPlayer: this.state.maxGuessesPerPlayer,
      players: this.state.players
    });
  },

  copyRoomCode() {
    const code = this.state.roomId;
    if (!code) return;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(code).then(() => App.showToast(`已複製房號 ${code}！`, 'success'));
    } else {
      App.showToast(`房號：${code}`, 'info');
    }
  },

  sendReaction(emoji) {
    this.publish('reaction', { emoji, senderName: this.state.myPlayerName });
  },

  spawnFloatingReaction(emoji, name) {
    const container = document.getElementById('global-floating-reactions');
    if (!container) return;
    const el = document.createElement('div');
    const leftPct = 15 + Math.random() * 70;
    el.className = 'absolute bottom-24 flex flex-col items-center pointer-events-none transition-all duration-1000 ease-out';
    el.style.left = `${leftPct}%`;
    el.style.transform = 'translate(-50%, 0) scale(0.9)';
    el.style.opacity = '1';
    el.innerHTML = `<span class="text-2xl drop-shadow">${emoji}</span>${name ? `<span class="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-900/75 text-white mt-0.5">${this.escapeHtml(name)}</span>` : ''}`;
    container.appendChild(el);
    requestAnimationFrame(() => {
      el.style.transform = 'translate(-50%, -180px) scale(1.15)';
      el.style.opacity = '0';
    });
    setTimeout(() => el.remove(), 1100);
  },

  startMpMatch() {
    if (!this.state.isHost) return;
    if (this.state.players.length < 2) {
      App.showToast('多人攻防至少需要 2 位玩家（單人請用首頁的單人模式）', 'error');
      return;
    }
    const order = [...this.state.players].map(p => p.id);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.publish('match_start', {
      turnOrder: order,
      category: this.state.selectedCategory,
      redlineThreshold: this.state.redlineThreshold,
      maxHints: this.state.maxHints,
      maxGuessesPerPlayer: this.state.maxGuessesPerPlayer
    });
  },

  getAttackerPointsForHintCount(hintCount) {
    if (hintCount <= 2) return 6;
    if (hintCount <= 5) return 4;
    if (hintCount <= 8) return 3;
    return 2;
  },

  handleMqttMessage(channel, msg) {
    if (!msg) return;

    if (channel === 'presence') {
      if (msg.type === 'leave' && msg.playerId) {
        this.state.players = this.state.players.filter(p => p.id !== msg.playerId);
        this.renderView();
        return;
      }
      const p = msg.player;
      if (!p || !p.id) return;
      const existing = this.state.players.find(x => x.id === p.id);
      if (existing) {
        existing.name = p.name;
        existing.avatar = p.avatar || existing.avatar;
        existing.isHost = !!p.isHost;
        existing.lastSeen = Date.now();
      } else {
        this.state.players.push({
          id: p.id,
          name: p.name,
          avatar: p.avatar || '',
          isHost: !!p.isHost,
          totalScore: 0,
          lastSeen: Date.now()
        });
      }
      if (this.state.isHost && msg.type === 'join' && p.id !== this.state.myPlayerId) {
        if (this.state.currentView === 'mp_room') {
          this.broadcastRoomConfig();
        } else if (this.state.currentView === 'mp_play' || this.state.currentView === 'mp_result') {
          this.publish('rejoin_sync', {
            targetId: p.id,
            currentView: this.state.currentView,
            turnOrder: this.state.turnOrder,
            turnIndex: this.state.turnIndex,
            roundPhase: this.state.roundPhase,
            category: this.state.selectedCategory,
            redlineThreshold: this.state.redlineThreshold,
            maxHints: this.state.maxHints,
            maxGuessesPerPlayer: this.state.maxGuessesPerPlayer,
            hints: this.state.hints,
            attackLog: this.state.attackLog,
            guessCounts: this.state.guessCounts,
            solvedPlayerIds: this.state.solvedPlayerIds,
            redlineTriggered: this.state.redlineTriggered,
            finalCountdownEnd: this.state.finalCountdownEnd || 0,
            roundRevealData: this.state.roundRevealData,
            players: this.state.players
          });
        }
      }
      if (!existing) this.renderView();
      return;
    }

    if (channel === 'rejoin_sync') {
      if (msg.targetId && msg.targetId !== this.state.myPlayerId) return;
      this.state.turnOrder = msg.turnOrder || [];
      this.state.turnIndex = msg.turnIndex || 0;
      this.state.setterId = this.state.turnOrder[this.state.turnIndex] || '';
      this.state.roundPhase = msg.roundPhase || 'hinting';
      if (msg.category) this.state.selectedCategory = msg.category;
      if (msg.redlineThreshold) this.state.redlineThreshold = msg.redlineThreshold;
      if (msg.maxHints) this.state.maxHints = msg.maxHints;
      if (msg.maxGuessesPerPlayer) this.state.maxGuessesPerPlayer = msg.maxGuessesPerPlayer;
      this.state.hints = msg.hints || [];
      this.state.attackLog = msg.attackLog || [];
      this.state.guessCounts = msg.guessCounts || {};
      this.state.solvedPlayerIds = msg.solvedPlayerIds || [];
      this.state.redlineTriggered = !!msg.redlineTriggered;
      this.state.roundRevealData = msg.roundRevealData || null;
      if (Array.isArray(msg.players)) this.state.players = msg.players;
      this.state.currentView = msg.currentView || 'mp_play';
      if (this.state.roundPhase === 'final_guess' && msg.finalCountdownEnd > Date.now()) {
        this.enterFinalGuessPhase(msg.finalCountdownEnd);
      }
      App.showToast('🔄 已自動回到進行中的關鍵字猜謎！', 'success');
      this.renderView();
      return;
    }

    if (channel === 'room_state') {
      if (msg.senderId === this.state.myPlayerId) return;
      if (msg.category) this.state.selectedCategory = msg.category;
      if (msg.redlineThreshold) this.state.redlineThreshold = msg.redlineThreshold;
      if (msg.maxHints) this.state.maxHints = msg.maxHints;
      if (msg.maxGuessesPerPlayer) this.state.maxGuessesPerPlayer = msg.maxGuessesPerPlayer;
      if (Array.isArray(msg.players)) {
        msg.players.forEach(rp => {
          const loc = this.state.players.find(x => x.id === rp.id);
          if (loc) loc.isHost = !!rp.isHost;
          else this.state.players.push({ ...rp, lastSeen: Date.now() });
        });
      }
      if (this.state.currentView === 'mp_room') this.renderView();
      return;
    }

    if (channel === 'reaction' && msg.emoji) {
      this.spawnFloatingReaction(msg.emoji, msg.senderName || '');
      return;
    }

    if (channel === 'match_start') {
      this.state.turnOrder = msg.turnOrder || [];
      this.state.turnIndex = 0;
      this.state.selectedCategory = msg.category || 'all';
      this.state.redlineThreshold = msg.redlineThreshold || 95;
      this.state.maxHints = msg.maxHints || 10;
      this.state.maxGuessesPerPlayer = msg.maxGuessesPerPlayer || 3;
      this.state.players.forEach(p => { p.totalScore = 0; });
      this.setupTurnState(0);
      this.state.currentView = 'mp_play';
      this.renderView();
      if (window.App) App.scrollToTop(false);
      return;
    }

    if (channel === 'next_turn') {
      this.setupTurnState(msg.turnIndex);
      this.state.currentView = 'mp_play';
      this.renderView();
      if (window.App) App.scrollToTop(false);
      return;
    }

    if (channel === 'secret_locked') {
      if (msg.turnIndex !== this.state.turnIndex) return;
      this.state.roundPhase = 'hinting';
      this.renderView();
      return;
    }

    if (channel === 'hint_posted') {
      if (msg.turnIndex !== this.state.turnIndex) return;
      this.state.hints.push(msg.hint);
      if (msg.hint.triggeredRedline) {
        this.state.redlineTriggered = true;
        if ('vibrate' in navigator) navigator.vibrate([40, 30, 40]);
        if (window.App && App.sound) App.sound.play('alert');
        App.showToast(`🚨 突破 ${this.state.redlineThreshold}% 紅線！提示階段強制結束！`, 'error');
      } else if (window.App && App.sound) {
        App.sound.play('tap');
      }
      if (msg.enterFinalGuess) {
        this.enterFinalGuessPhase(msg.finalCountdownEnd || (Date.now() + 30000));
      }
      this.renderView();
      return;
    }

    if (channel === 'enter_final') {
      if (msg.turnIndex !== this.state.turnIndex) return;
      this.enterFinalGuessPhase(msg.finalCountdownEnd || (Date.now() + 30000));
      this.renderView();
      return;
    }

    // ONLY the current Setter privately judges guess requests so secretWord NEVER leaks over MQTT!
    if (channel === 'guess_request') {
      if (msg.turnIndex !== this.state.turnIndex) return;
      if (this.state.setterId !== this.state.myPlayerId || !this.state.myPrivateSecret) return;
      if (this.state.roundPhase !== 'hinting' && this.state.roundPhase !== 'final_guess') return;
      this.setterEvaluateGuess(msg);
      return;
    }

    if (channel === 'guess_result') {
      if (msg.turnIndex !== this.state.turnIndex) return;
      this.state.attackLog.unshift(msg.entry);
      this.state.guessCounts[msg.entry.playerId] = (this.state.guessCounts[msg.entry.playerId] || 0) + 1;
      if (msg.entry.isCorrect) {
        if (!this.state.solvedPlayerIds.includes(msg.entry.playerId)) {
          this.state.solvedPlayerIds.push(msg.entry.playerId);
        }
        const p = this.state.players.find(x => x.id === msg.entry.playerId);
        if (p) p.totalScore = (p.totalScore || 0) + (msg.entry.ptsEarned || 0);
        if (msg.entry.playerId === this.state.myPlayerId) {
          if ('vibrate' in navigator) navigator.vibrate([30, 30, 50]);
          if (window.App && App.sound) App.sound.play('success');
          App.showToast(`🎉 猜中謎底！獲得 +${msg.entry.ptsEarned} 分！`, 'success');
        } else {
          if (window.App && App.sound) App.sound.play('reveal');
          App.showToast(`💥 ${msg.entry.playerName} 破譯了謎底（+${msg.entry.ptsEarned} 分）！`, 'info');
        }
      } else if (msg.entry.playerId === this.state.myPlayerId) {
        App.showToast(`「${msg.entry.word}」相似度 ${msg.entry.score}% — 未命中`, 'info');
      }

      // Check if all attackers have either solved or exhausted guesses -> Setter auto-reveals!
      if (this.state.setterId === this.state.myPlayerId) {
        const attackers = this.state.players.filter(p => p.id !== this.state.setterId);
        const allDone = attackers.every(a =>
          this.state.solvedPlayerIds.includes(a.id) ||
          (this.state.guessCounts[a.id] || 0) >= this.state.maxGuessesPerPlayer
        );
        if (allDone && attackers.length > 0) {
          setTimeout(() => this.setterTriggerRoundReveal('全員已作答完成'), 600);
        }
      }
      this.renderView();
      return;
    }

    if (channel === 'round_reveal') {
      if (msg.turnIndex !== this.state.turnIndex) return;
      this.stopFinalCountdown();
      this.state.revealedSecret = msg.secret || '';
      this.state.roundSummary = msg.summary || null;
      if (msg.totals) {
        this.state.players.forEach(p => {
          if (msg.totals[p.id] !== undefined) p.totalScore = msg.totals[p.id];
        });
      }
      this.state.roundPhase = 'round_reveal';
      this.renderView();
      return;
    }

    if (channel === 'match_finish') {
      this.stopFinalCountdown();
      if (msg.totals) {
        this.state.players.forEach(p => {
          if (msg.totals[p.id] !== undefined) p.totalScore = msg.totals[p.id];
        });
      }
      this.state.currentView = 'mp_result';
      this.renderView();
      if (window.App) App.scrollToTop(false);
      return;
    }

    if (channel === 'back_to_lobby') {
      this.stopFinalCountdown();
      this.state.currentView = 'mp_room';
      this.renderView();
    }
  },

  setupTurnState(idx) {
    this.stopFinalCountdown();
    this.state.turnIndex = idx;
    this.state.setterId = this.state.turnOrder[idx] || '';
    this.state.roundPhase = 'picking';
    this.state.myPrivateSecret = '';
    this.state.revealedSecret = '';
    this.state.hints = [];
    this.state.redlineTriggered = false;
    this.state.attackLog = [];
    this.state.solvedPlayerIds = [];
    this.state.guessCounts = {};
    this.state.roundSummary = null;
    this.state.mpBusy = false;

    if (this.state.setterId === this.state.myPlayerId) {
      this.state.setterCandidates = this.pickRandomWords(this.state.selectedCategory, 3);
    } else {
      this.state.setterCandidates = [];
    }
  },

  setterPickCandidate(word) {
    if (this.state.setterId !== this.state.myPlayerId || this.state.roundPhase !== 'picking') return;
    const clean = String(word || '').trim();
    if (!clean) return;
    this.state.myPrivateSecret = clean;
    this.publish('secret_locked', { turnIndex: this.state.turnIndex });
  },

  setterPickCustom() {
    const input = document.getElementById('hw-custom-secret-input');
    const clean = (input ? input.value : '').trim();
    if (!clean || clean.length > 12) {
      App.showToast('請輸入 1～12 字的中文名詞', 'error');
      return;
    }
    this.setterPickCandidate(clean);
  },

  async setterSubmitHint() {
    if (this.state.mpBusy || this.state.setterId !== this.state.myPlayerId || this.state.roundPhase !== 'hinting') return;
    const input = document.getElementById('hw-setter-hint-input');
    const hintWord = (input ? input.value : '').trim();
    if (!hintWord) {
      App.showToast('請輸入提示詞', 'error');
      return;
    }
    if (this.containsSecretChar(this.state.myPrivateSecret, hintWord)) {
      App.showToast('⚠️ 提示詞不可包含謎底中的任何字！', 'error');
      return;
    }
    if (this.state.hints.some(h => h.word.toLowerCase() === hintWord.toLowerCase())) {
      App.showToast('這個提示詞已經給過囉', 'info');
      return;
    }

    this.state.mpBusy = true;
    this.renderView();

    try {
      const res = await this.querySimilarity(this.state.myPrivateSecret, hintWord);
      const score = res.exact ? 100 : res.score;
      const triggeredRedline = score >= this.state.redlineThreshold;
      const nextCount = this.state.hints.length + 1;
      const enterFinalGuess = triggeredRedline || nextCount >= this.state.maxHints;

      this.publish('hint_posted', {
        turnIndex: this.state.turnIndex,
        hint: {
          word: hintWord,
          score,
          turn: nextCount,
          triggeredRedline
        },
        enterFinalGuess,
        finalCountdownEnd: enterFinalGuess ? (Date.now() + 30000) : 0
      });
    } catch (err) {
      App.showToast(err.message || 'AI 評分失敗', 'error');
    } finally {
      this.state.mpBusy = false;
      this.renderView();
    }
  },

  setterEndHintsEarly() {
    if (this.state.setterId !== this.state.myPlayerId || this.state.roundPhase !== 'hinting') return;
    if (this.state.hints.length === 0) {
      App.showToast('請至少給出 1 個提示詞', 'error');
      return;
    }
    this.publish('enter_final', {
      turnIndex: this.state.turnIndex,
      finalCountdownEnd: Date.now() + 30000
    });
  },

  attackerSubmitGuess() {
    if (this.state.setterId === this.state.myPlayerId) return;
    if (this.state.roundPhase !== 'hinting' && this.state.roundPhase !== 'final_guess') return;
    if (this.state.solvedPlayerIds.includes(this.state.myPlayerId)) return;
    const used = this.state.guessCounts[this.state.myPlayerId] || 0;
    if (used >= this.state.maxGuessesPerPlayer) {
      App.showToast('本輪猜題次數已用完', 'error');
      return;
    }

    const input = document.getElementById('hw-attacker-guess-input');
    const guessWord = (input ? input.value : '').trim();
    if (!guessWord) {
      App.showToast('請輸入你推測的隱藏關鍵字', 'error');
      return;
    }
    if (input) input.value = '';

    this.publish('guess_request', {
      turnIndex: this.state.turnIndex,
      playerId: this.state.myPlayerId,
      playerName: this.state.myPlayerName,
      guessWord
    });
    App.showToast('📡 已送出猜測，AI 裁判判定中...', 'info');
  },

  async setterEvaluateGuess(req) {
    try {
      const res = await this.querySimilarity(this.state.myPrivateSecret, req.guessWord);
      const isCorrect = !!res.exact;
      const hintCount = this.state.hints.length;
      const ptsEarned = isCorrect ? this.getAttackerPointsForHintCount(hintCount) : 0;

      this.publish('guess_result', {
        turnIndex: this.state.turnIndex,
        entry: {
          playerId: req.playerId,
          playerName: req.playerName,
          word: req.guessWord,
          score: isCorrect ? 100 : res.score,
          isCorrect,
          ptsEarned,
          hintCountAtGuess: hintCount
        }
      });
    } catch (err) {
      console.error('[HiddenWord] Setter eval error:', err);
    }
  },

  enterFinalGuessPhase(endAt) {
    this.state.roundPhase = 'final_guess';
    this.stopFinalCountdown();
    this.state.finalCountdownEnd = endAt;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((this.state.finalCountdownEnd - Date.now()) / 1000));
      const prevRem = this.state.finalTimeLeft;
      this.state.finalTimeLeft = rem;
      if (rem !== prevRem && rem > 0 && rem <= 3 && window.App && App.sound) {
        App.sound.play('tick');
      }
      const el = document.getElementById('hw-final-timer');
      if (el) el.textContent = `${rem}s`;
      if (rem <= 0) {
        this.stopFinalCountdown();
        if (this.state.setterId === this.state.myPlayerId && this.state.roundPhase === 'final_guess') {
          this.setterTriggerRoundReveal('最後搶答時間結束');
        }
      }
    };
    tick();
    this._finalTimer = setInterval(tick, 300);
  },

  stopFinalCountdown() {
    if (this._finalTimer) {
      clearInterval(this._finalTimer);
      this._finalTimer = null;
    }
  },

  setterTriggerRoundReveal(reason = '本輪結束') {
    if (this.state.setterId !== this.state.myPlayerId || this.state.roundPhase === 'round_reveal') return;
    const attackers = this.state.players.filter(p => p.id !== this.state.setterId);
    const unsolvedCount = attackers.filter(a => !this.state.solvedPlayerIds.includes(a.id)).length;
    const bestHint = this.state.hints.reduce((m, h) => Math.max(m, h.score), 0);

    // Setter earns defense points if they provided at least one meaningful clue (>= 60%)
    let setterPts = 0;
    let setterBonus = 0;
    if (bestHint >= 60) {
      setterPts = unsolvedCount * 2;
      if (attackers.length > 0 && unsolvedCount === attackers.length) {
        setterBonus = 3;
      }
    }

    const totals = {};
    this.state.players.forEach(p => {
      totals[p.id] = (p.totalScore || 0) + (p.id === this.state.setterId ? (setterPts + setterBonus) : 0);
    });

    this.publish('round_reveal', {
      turnIndex: this.state.turnIndex,
      secret: this.state.myPrivateSecret,
      totals,
      summary: {
        reason,
        setterPts,
        setterBonus,
        bestHint,
        unsolvedCount,
        totalAttackers: attackers.length
      }
    });
  },

  hostNextTurn() {
    if (!this.state.isHost) return;
    if (this.state.turnIndex + 1 >= this.state.turnOrder.length) {
      const totals = {};
      this.state.players.forEach(p => { totals[p.id] = p.totalScore || 0; });
      this.publish('match_finish', { totals });
      return;
    }
    this.publish('next_turn', { turnIndex: this.state.turnIndex + 1 });
  },

  hostBackToLobby() {
    if (!this.state.isHost) return;
    this.publish('back_to_lobby', {});
  },

  // =========================================================================
  // Rendering: Home View
  // =========================================================================
  renderAiStatusBannerHTML() {
    const s = this.state.aiStatus;
    if (s === 'ready') {
      return `
        <div class="px-3.5 py-2 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200/70 dark:border-emerald-800/50 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
            <span>Gemini AI 語意裁判已就緒（支援任意繁中詞彙）</span>
          </div>
          <button onclick="HiddenWordModule.checkAiEngine(true)" class="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 tap-scale shrink-0">重測</button>
        </div>
      `;
    }
    if (s === 'checking') {
      return `
        <div class="px-3.5 py-2 rounded-2xl bg-slate-100 dark:bg-slate-800/80 text-[11px] font-bold text-slate-500 flex items-center gap-2">
          <i data-lucide="loader-2" class="w-3.5 h-3.5 animate-spin"></i>
          <span>正在確認 Gemini AI 語意裁判連線狀態...</span>
        </div>
      `;
    }
    return `
      <div class="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 flex items-center justify-between gap-2">
        <div class="text-[11px] font-bold text-amber-700 dark:text-amber-300 leading-snug">
          ⚠️ ${this.escapeHtml(this.state.aiStatusMsg || '需先更新部署新版 GAS 並設定 GEMINI_API_KEY')}
        </div>
        <button onclick="HiddenWordModule.checkAiEngine(true)" class="shrink-0 px-2.5 py-1 rounded-xl bg-amber-500 text-white text-[10px] font-extrabold tap-scale">
          重新偵測
        </button>
      </div>
    `;
  },

  renderHomeView() {
    return `
      <div class="space-y-4 pb-24 fade-in">
        <!-- Top Header -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <h1 class="text-base font-black text-slate-900 dark:text-white tracking-tight">關鍵字猜謎</h1>
              <span class="px-1.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200/60 dark:border-rose-800/50 text-[9px] font-extrabold">魔鬼的計謀 3</span>
            </div>
            <p class="text-[10px] font-semibold text-slate-400">
              Hidden Word 藏詞作戰 · AI 語意相似度心理戰
            </p>
          </div>
        </div>

        ${this.renderAiStatusBannerHTML()}

        ${window.MpRoomHelper ? MpRoomHelper.renderRejoinBanner('hiddenword', "HiddenWordModule.autoJoinRoom('__CODE__')") : ''}

        <!-- Multiplayer Attack/Defense PK Card -->
        <div class="p-4 rounded-3xl bg-gradient-to-br from-slate-900 via-rose-950 to-indigo-950 text-white shadow-lg shadow-rose-950/30 border border-rose-500/20 space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2 py-0.5 rounded-full bg-rose-500/30 border border-rose-400/30 text-[10px] font-extrabold text-rose-200">😈 節目原版規則</span>
              <h2 class="text-base font-black mt-1">多人開房・攻防藏詞戰</h2>
              <p class="text-[11px] text-white/75 leading-relaxed">
                輪流當出題者給提示衝 AI 相似度，小心 95% 紅線！對手從 % 走勢搶先破譯謎底！
              </p>
            </div>
            <div class="text-3xl shrink-0">😈</div>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-1">
            <button
              onclick="HiddenWordModule.createRoom()"
              class="tap-scale py-2.5 px-3 rounded-2xl bg-white text-slate-900 font-black text-xs shadow-md flex items-center justify-center gap-1.5"
            >
              <i data-lucide="plus-circle" class="w-4 h-4 text-rose-600"></i>
              <span>建立房間</span>
            </button>
            <div class="flex gap-1.5">
              <input
                type="tel"
                id="hw-join-input"
                maxlength="4"
                value="${this.escapeHtml(this.state.joinInput)}"
                oninput="HiddenWordModule.state.joinInput = this.value"
                onkeydown="if(event.key==='Enter') HiddenWordModule.joinRoom()"
                placeholder="4碼房號"
                class="w-full min-w-0 px-2.5 py-2 rounded-2xl bg-white/15 border border-white/25 text-white placeholder-white/60 text-xs font-black text-center focus:outline-none focus:bg-white/20"
              />
              <button
                onclick="HiddenWordModule.joinRoom()"
                class="tap-scale px-3 py-2 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs shrink-0"
              >
                加入
              </button>
            </div>
          </div>
        </div>

        <!-- Solo Semantle / 猜鹽 Mode Card -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3.5">
          <div>
            <h2 class="text-sm font-black text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>🎯</span>
              <span>單人 AI 猜關鍵字</span>
              <span class="text-[10px] font-bold text-slate-400">（${this.state.allWords.length} 精選詞庫）</span>
            </h2>
            <p class="text-[11px] text-slate-400 mt-0.5">輸入任意詞彙，靠 AI 相似度溫度條一步步逼近 100% 謎底</p>
          </div>

          <div class="flex flex-wrap gap-1.5">
            ${this.state.categories.map(c => `
              <button
                onclick="HiddenWordModule.selectCategory('${c.id}')"
                class="tap-scale px-3 py-1.5 rounded-xl text-[11px] font-extrabold transition border ${
                  this.state.selectedCategory === c.id
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80'
                }"
              >
                ${this.escapeHtml(c.name)}
              </button>
            `).join('')}
          </div>

          <button
            onclick="HiddenWordModule.startSoloGame()"
            class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-sm shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-2"
          >
            <i data-lucide="sparkles" class="w-4 h-4"></i>
            <span>開始單人破譯挑戰</span>
          </button>
        </div>
      </div>
    `;
  },

  // =========================================================================
  // Rendering: Solo Play View
  // =========================================================================
  renderSoloPlayView() {
    const sorted = [...this.state.soloGuesses].sort((a, b) => b.score - a.score);
    const last = this.state.soloLastGuess;
    const finished = this.state.soloSolved || this.state.soloGaveUp;
    const cat = this.state.categories.find(c => c.id === this.state.soloCategory);

    return `
      <div class="space-y-3.5 pb-24 fade-in">
        <!-- Top Bar -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center gap-2">
            <button
              onclick="HiddenWordModule.state.currentView='home'; HiddenWordModule.renderView()"
              class="w-8 h-8 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-500 tap-scale"
            >
              <i data-lucide="chevron-left" class="w-4 h-4"></i>
            </button>
            <div>
              <h1 class="text-sm font-black text-slate-900 dark:text-white">單人 AI 猜關鍵字</h1>
              <p class="text-[10px] font-bold text-slate-400">${cat ? this.escapeHtml(cat.name) : '全部隨機'} · 已猜 ${this.state.soloGuesses.length} 步</p>
            </div>
          </div>

          <div class="flex items-center gap-1.5">
            ${!finished ? `
              <button
                onclick="HiddenWordModule.giveUpSolo()"
                class="tap-scale px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[10px] font-extrabold text-slate-500 dark:text-slate-300"
              >
                放棄看答案
              </button>
            ` : ''}
            <button
              onclick="HiddenWordModule.startSoloGame()"
              class="tap-scale px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400"
            >
              🔄 換一題
            </button>
          </div>
        </div>

        ${finished ? `
          <div class="p-5 rounded-3xl ${this.state.soloSolved ? 'bg-gradient-to-br from-emerald-500 to-teal-600' : 'bg-gradient-to-br from-slate-700 to-slate-900'} text-white text-center shadow-lg space-y-2.5">
            <div class="text-3xl">${this.state.soloSolved ? '🎉' : '🔓'}</div>
            <div class="text-xs font-extrabold opacity-85">${this.state.soloSolved ? `太強了！共花了 ${this.state.soloGuesses.length} 步破譯` : '本題謎底揭曉'}</div>
            <div class="text-3xl font-black tracking-wide">${this.escapeHtml(this.state.soloSecret)}</div>
            <div class="grid grid-cols-2 gap-2 pt-2">
              <button onclick="HiddenWordModule.copySoloShare()" class="tap-scale py-2.5 rounded-2xl bg-white/20 border border-white/30 text-white text-xs font-extrabold">📋 複製戰績</button>
              <button onclick="HiddenWordModule.startSoloGame()" class="tap-scale py-2.5 rounded-2xl bg-white text-slate-900 text-xs font-black">下一題 →</button>
            </div>
          </div>
        ` : `
          <!-- Input Bar -->
          <div class="p-3.5 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2.5">
            <div class="flex gap-2">
              <input
                type="text"
                id="hw-solo-input"
                ${this.state.soloBusy ? 'disabled' : ''}
                onkeydown="if(event.key==='Enter') HiddenWordModule.submitSoloGuess()"
                placeholder="輸入任意中文名詞（如：大海、電影、咖啡...）"
                class="flex-1 min-w-0 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
              <button
                onclick="HiddenWordModule.submitSoloGuess()"
                ${this.state.soloBusy ? 'disabled' : ''}
                class="tap-scale px-4 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-black shadow-md shadow-indigo-600/25 shrink-0 disabled:opacity-50"
              >
                ${this.state.soloBusy ? '分析中...' : '送出'}
              </button>
            </div>

            ${last ? (() => {
              const hm = this.getHeatMeta(last.score, 95);
              return `
                <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1.5">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-black text-slate-900 dark:text-white">
                      最新：#${last.turn}「${this.escapeHtml(last.word)}」
                    </span>
                    <span class="text-sm font-black ${hm.text}">${hm.emoji} ${last.score}%</span>
                  </div>
                  <div class="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div class="h-full rounded-full bg-gradient-to-r ${hm.bar} transition-all duration-300" style="width: ${Math.min(100, Math.max(4, last.score))}%;"></div>
                  </div>
                </div>
              `;
            })() : `
              <p class="text-[11px] text-slate-400 text-center py-1">
                💡 隨便猜一個大方向的名詞試探，AI 會根據語意接近度給 0%～100%！
              </p>
            `}
          </div>
        `}

        <!-- Sorted Similarity Leaderboard -->
        ${sorted.length > 0 ? `
          <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">🔥 相似度排行（由高到低）</h3>
              <span class="text-[10px] text-slate-400">共 ${sorted.length} 次猜測</span>
            </div>
            <div class="space-y-1.5">
              ${sorted.map((g, idx) => {
                const hm = this.getHeatMeta(g.score, 95);
                const isLatest = last && last.turn === g.turn;
                return `
                  <div class="p-2.5 rounded-2xl ${isLatest ? 'bg-indigo-50/70 dark:bg-indigo-950/35 border border-indigo-300/70 dark:border-indigo-700/70' : 'bg-slate-50 dark:bg-slate-900/50'} space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-2 min-w-0">
                        <span class="text-[10px] font-mono font-bold text-slate-400 w-5">#${g.turn}</span>
                        <span class="text-xs font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(g.word)}</span>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <span class="px-1.5 py-0.5 rounded-md text-[9px] font-extrabold ${hm.badge}">${hm.emoji} ${hm.label}</span>
                        <span class="text-xs font-mono font-black ${hm.text} w-12 text-right">${g.score}%</span>
                      </div>
                    </div>
                    <div class="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-700/80 overflow-hidden">
                      <div class="h-full rounded-full bg-gradient-to-r ${hm.bar}" style="width: ${Math.min(100, Math.max(3, g.score))}%;"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  },

  // =========================================================================
  // Rendering: Multiplayer Waiting Room
  // =========================================================================
  renderMpRoomView() {
    const isHost = this.state.isHost;
    return `
      <div class="space-y-4 pb-24 fade-in">
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center space-x-2.5">
            <button
              onclick="HiddenWordModule.disconnectRoom(true)"
              class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale"
            >
              <i data-lucide="log-out" class="w-4 h-4"></i>
            </button>
            <div>
              <div class="flex items-center gap-1.5">
                <h1 class="text-base font-black text-slate-900 dark:text-white">藏詞房間 #${this.escapeHtml(this.state.roomId)}</h1>
                <span class="w-2 h-2 rounded-full ${this.state.connected ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'}"></span>
              </div>
              <p class="text-[10px] font-semibold text-slate-400">
                ${this.state.connected ? '即時連線中 · 邀請 2～8 位朋友加入' : '正在連線至伺服器...'}
              </p>
            </div>
          </div>
          <button onclick="HiddenWordModule.copyRoomCode()" class="tap-scale px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 text-xs font-extrabold border border-rose-200/60 dark:border-rose-800/50">
            📋 複製房號
          </button>
        </div>

        ${window.MpRoomHelper ? MpRoomHelper.renderRoomBar('hiddenword', this.state.roomId, '關鍵字猜謎') : ''}

        <!-- Players Roster -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">👥 參賽玩家（${this.state.players.length} 人）</h2>
            <div class="flex items-center gap-1">
              ${['😈', '🤯', '🔥', '🤫'].map(e => `
                <button onclick="HiddenWordModule.sendReaction('${e}')" class="tap-scale w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-700/80 text-sm flex items-center justify-center">${e}</button>
              `).join('')}
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            ${this.state.players.map(p => `
              <div class="inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-2xl ${p.id === this.state.myPlayerId ? 'bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700' : 'bg-slate-100 dark:bg-slate-700/70'} text-xs font-bold text-slate-800 dark:text-slate-100">
                ${p.avatar
                  ? `<img src="${this.escapeHtml(p.avatar)}" alt="" referrerpolicy="no-referrer" class="w-5 h-5 rounded-full object-cover" />`
                  : `<span class="w-5 h-5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">${this.escapeHtml((p.name || '?').slice(0, 1))}</span>`
                }
                <span>${this.escapeHtml(p.name)}</span>
                ${p.isHost ? `<span class="text-[10px]">👑</span>` : ''}
              </div>
            `).join('')}
          </div>
        </div>

        <!-- Host Game Rules -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <h2 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
            ${isHost ? '👑 房主規則設定' : '📜 本局規則（由房主設定）'}
          </h2>

          <div class="space-y-1.5">
            <span class="text-[10px] font-bold text-slate-400">出題候選詞分類</span>
            <div class="flex flex-wrap gap-1.5">
              ${this.state.categories.map(c => `
                <button
                  ${!isHost ? 'disabled' : `onclick="HiddenWordModule.selectCategory('${c.id}')"`}
                  class="px-2.5 py-1 rounded-xl text-[10px] font-extrabold border ${
                    this.state.selectedCategory === c.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-slate-200 dark:border-slate-700'
                  }"
                >${this.escapeHtml(c.name)}</button>
              `).join('')}
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 space-y-1">
              <span class="text-[10px] font-bold text-slate-400">🚨 紅線門檻</span>
              <div class="grid grid-cols-2 gap-1">
                ${[90, 95].map(v => `
                  <button ${!isHost ? 'disabled' : `onclick="HiddenWordModule.selectRedline(${v})"`} class="py-1 rounded-lg text-[10px] font-extrabold ${this.state.redlineThreshold === v ? 'bg-rose-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}">${v}%</button>
                `).join('')}
              </div>
            </div>
            <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 space-y-1">
              <span class="text-[10px] font-bold text-slate-400">提示上限</span>
              <div class="grid grid-cols-2 gap-1">
                ${[8, 10].map(v => `
                  <button ${!isHost ? 'disabled' : `onclick="HiddenWordModule.selectMaxHints(${v})"`} class="py-1 rounded-lg text-[10px] font-extrabold ${this.state.maxHints === v ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}">${v}次</button>
                `).join('')}
              </div>
            </div>
            <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 space-y-1">
              <span class="text-[10px] font-bold text-slate-400">每人猜次</span>
              <div class="grid grid-cols-2 gap-1">
                ${[3, 5].map(v => `
                  <button ${!isHost ? 'disabled' : `onclick="HiddenWordModule.selectMaxGuesses(${v})"`} class="py-1 rounded-lg text-[10px] font-extrabold ${this.state.maxGuessesPerPlayer === v ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}">${v}次</button>
                `).join('')}
              </div>
            </div>
          </div>
        </div>

        ${isHost ? `
          <button
            onclick="HiddenWordModule.startMpMatch()"
            ${!this.state.connected ? 'disabled' : ''}
            class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-rose-600 via-pink-600 to-indigo-600 text-white font-black text-sm shadow-lg shadow-rose-600/30 disabled:opacity-50"
          >
            😈 開始攻防賽（每人輪流當出題者）
          </button>
        ` : `
          <div class="p-4 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-800/50 text-center text-xs font-bold text-rose-600 dark:text-rose-400">
            ⏳ 等待房主開始《魔鬼的計謀》藏詞攻防戰...
          </div>
        `}
      </div>
    `;
  },

  // =========================================================================
  // Rendering: Multiplayer Active Round View
  // =========================================================================
  renderMpPlayView() {
    const isSetter = this.state.setterId === this.state.myPlayerId;
    const setter = this.state.players.find(p => p.id === this.state.setterId) || { name: '出題者' };
    const phase = this.state.roundPhase;
    const myUsed = this.state.guessCounts[this.state.myPlayerId] || 0;
    const mySolved = this.state.solvedPlayerIds.includes(this.state.myPlayerId);

    return `
      <div class="space-y-3.5 pb-24 fade-in">
        <!-- Round Header -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center gap-2">
            <button onclick="HiddenWordModule.disconnectRoom(true)" class="w-8 h-8 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-500 tap-scale">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
            <span class="px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 text-xs font-black">
              第 ${this.state.turnIndex + 1} / ${this.state.turnOrder.length} 輪
            </span>
          </div>
          <div class="flex items-center gap-1.5">
            <span class="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
              ${isSetter ? '🛡️ 你是防守出題者' : `😈 出題者：${this.escapeHtml(setter.name)}`}
            </span>
            ${phase === 'final_guess' ? `
              <span id="hw-final-timer" class="px-2.5 py-1 rounded-full bg-rose-600 text-white text-xs font-black animate-pulse">${this.state.finalTimeLeft}s</span>
            ` : ''}
          </div>
        </div>

        ${phase === 'picking' ? (isSetter ? `
          <!-- Setter Picks Secret Word -->
          <div class="p-5 rounded-3xl bg-white dark:bg-slate-800/90 border border-rose-300/70 dark:border-rose-800/60 shadow-sm space-y-4">
            <div class="text-center space-y-1">
              <div class="text-2xl">🔐</div>
              <h2 class="text-base font-black text-slate-900 dark:text-white">請選定你的「隱藏關鍵字」</h2>
              <p class="text-[11px] text-slate-400">謎底僅保存在你的手機，其他人絕對看不到！</p>
            </div>

            <div class="grid grid-cols-3 gap-2">
              ${this.state.setterCandidates.map(w => `
                <button
                  onclick="HiddenWordModule.setterPickCandidate('${this.escapeHtml(w)}')"
                  class="tap-scale py-4 px-2 rounded-2xl bg-gradient-to-br from-indigo-50 to-rose-50 dark:from-indigo-950/60 dark:to-rose-950/60 border-2 border-indigo-200 dark:border-indigo-800 text-sm font-black text-slate-900 dark:text-white shadow-sm hover:border-rose-500 transition"
                >
                  ${this.escapeHtml(w)}
                </button>
              `).join('')}
            </div>

            <div class="pt-2 border-t border-slate-100 dark:border-slate-700/60 space-y-1.5">
              <label class="text-[10px] font-bold text-slate-400">或自訂一個中文名詞作為謎底</label>
              <div class="flex gap-2">
                <input
                  type="text"
                  id="hw-custom-secret-input"
                  maxlength="12"
                  placeholder="輸入自訂謎底..."
                  class="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white"
                />
                <button onclick="HiddenWordModule.setterPickCustom()" class="tap-scale px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-extrabold">鎖定</button>
              </div>
            </div>
          </div>
        ` : `
          <div class="p-8 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-center space-y-3 shadow-sm">
            <div class="w-12 h-12 mx-auto rounded-full border-4 border-rose-500/20 border-t-rose-500 animate-spin"></div>
            <h2 class="text-sm font-black text-slate-900 dark:text-white">等待出題者「${this.escapeHtml(setter.name)}」鎖定隱藏關鍵字...</h2>
            <p class="text-[11px] text-slate-400">準備好觀察 AI 相似度軌跡搶先破譯謎底！</p>
          </div>
        `) : ''}

        ${phase === 'hinting' || phase === 'final_guess' ? `
          <!-- Private Secret Reminder (Setter ONLY) -->
          ${isSetter ? `
            <div class="p-4 rounded-3xl bg-gradient-to-r from-slate-900 to-rose-950 text-white shadow-md space-y-3 border border-rose-500/30">
              <div class="flex items-center justify-between">
                <div>
                  <span class="text-[10px] font-bold text-rose-300">🔐 你的私密謎底（僅你可見）</span>
                  <div class="text-2xl font-black tracking-wide mt-0.5">${this.escapeHtml(this.state.myPrivateSecret)}</div>
                </div>
                <div class="text-right">
                  <div class="text-[10px] text-white/70">提示進度</div>
                  <div class="text-sm font-black">${this.state.hints.length} / ${this.state.maxHints}</div>
                </div>
              </div>

              ${phase === 'hinting' ? `
                <div class="flex gap-2">
                  <input
                    type="text"
                    id="hw-setter-hint-input"
                    ${this.state.mpBusy ? 'disabled' : ''}
                    onkeydown="if(event.key==='Enter') HiddenWordModule.setterSubmitHint()"
                    placeholder="輸入關聯提示詞（不可含謎底原字）"
                    class="flex-1 min-w-0 px-3 py-2.5 rounded-2xl bg-white/15 border border-white/25 text-white placeholder-white/60 text-xs font-bold focus:outline-none"
                  />
                  <button
                    onclick="HiddenWordModule.setterSubmitHint()"
                    ${this.state.mpBusy ? 'disabled' : ''}
                    class="tap-scale px-4 py-2.5 rounded-2xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black shrink-0 disabled:opacity-50"
                  >
                    ${this.state.mpBusy ? '評分中' : '給提示'}
                  </button>
                </div>
                <div class="flex items-center justify-between text-[10px] text-white/70">
                  <span>🚨 注意：提示衝破 ${this.state.redlineThreshold}% 將立刻結束提示！</span>
                  ${this.state.hints.length > 0 ? `
                    <button onclick="HiddenWordModule.setterEndHintsEarly()" class="text-amber-300 font-extrabold underline tap-scale">結束提示</button>
                  ` : ''}
                </div>
              ` : `
                <div class="flex items-center justify-between p-2.5 rounded-2xl bg-rose-500/25 border border-rose-400/40 text-xs font-bold">
                  <span>⏳ 最後搶答階段進行中...</span>
                  <button onclick="HiddenWordModule.setterTriggerRoundReveal('出題者提前揭曉')" class="px-2.5 py-1 rounded-xl bg-white text-slate-900 text-[10px] font-black tap-scale">立即揭曉</button>
                </div>
              `}
            </div>
          ` : `
            <!-- Attacker Guess Box -->
            <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-indigo-200/80 dark:border-indigo-800/60 shadow-sm space-y-2.5">
              <div class="flex items-center justify-between">
                <span class="text-xs font-black text-slate-900 dark:text-white">
                  ${mySolved ? '🎉 你已破譯本輪謎底！' : '⚔️ 攻擊方破譯猜題'}
                </span>
                <span class="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400">
                  剩餘 ${Math.max(0, this.state.maxGuessesPerPlayer - myUsed)} / ${this.state.maxGuessesPerPlayer} 次 · 現猜中 +${this.getAttackerPointsForHintCount(this.state.hints.length)} 分
                </span>
              </div>
              ${!mySolved && myUsed < this.state.maxGuessesPerPlayer ? `
                <div class="flex gap-2">
                  <input
                    type="text"
                    id="hw-attacker-guess-input"
                    onkeydown="if(event.key==='Enter') HiddenWordModule.attackerSubmitGuess()"
                    placeholder="輸入你推測的隱藏關鍵字..."
                    class="flex-1 min-w-0 px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white"
                  />
                  <button onclick="HiddenWordModule.attackerSubmitGuess()" class="tap-scale px-4 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-black shrink-0">
                    破譯！
                  </button>
                </div>
              ` : ''}
            </div>
          `}

          <!-- Public Hints Wall -->
          <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2.5">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                📡 AI 提示線索牆（${this.state.hints.length} / ${this.state.maxHints}）
              </h3>
              <span class="text-[10px] font-bold text-rose-500">紅線 ${this.state.redlineThreshold}%</span>
            </div>

            ${this.state.hints.length === 0 ? `
              <p class="text-xs text-slate-400 text-center py-4">等待出題者給出第 1 個提示詞...</p>
            ` : `
              <div class="space-y-2">
                ${this.state.hints.map(h => {
                  const hm = this.getHeatMeta(h.score, this.state.redlineThreshold);
                  return `
                    <div class="p-2.5 rounded-2xl ${h.triggeredRedline ? 'bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700' : 'bg-slate-50 dark:bg-slate-900/60'} space-y-1">
                      <div class="flex items-center justify-between">
                        <div class="flex items-center gap-2">
                          <span class="text-[10px] font-mono font-bold text-slate-400">提示 ${h.turn}</span>
                          <span class="text-sm font-black text-slate-900 dark:text-white">${this.escapeHtml(h.word)}</span>
                        </div>
                        <span class="text-xs font-mono font-black ${hm.text}">${hm.emoji} ${h.score}%</span>
                      </div>
                      <div class="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div class="h-full rounded-full bg-gradient-to-r ${hm.bar}" style="width: ${Math.min(100, Math.max(4, h.score))}%;"></div>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            `}
          </div>

          <!-- Attack Feed -->
          ${this.state.attackLog.length > 0 ? `
            <div class="p-3.5 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-1.5">
              <h3 class="text-[11px] font-extrabold text-slate-500 dark:text-slate-400">⚔️ 攻擊方即時猜測紀錄</h3>
              ${this.state.attackLog.map(a => `
                <div class="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-700/50 last:border-0">
                  <span class="font-bold text-slate-700 dark:text-slate-200">
                    ${this.escapeHtml(a.playerName)}：${a.isCorrect ? '🎉 破譯成功！' : `「${this.escapeHtml(a.word)}」`}
                  </span>
                  <span class="font-mono font-black ${a.isCorrect ? 'text-emerald-500' : 'text-slate-400'}">
                    ${a.isCorrect ? `+${a.ptsEarned} 分` : `${a.score}%`}
                  </span>
                </div>
              `).join('')}
            </div>
          ` : ''}
        ` : ''}

        ${phase === 'round_reveal' ? `
          <div class="p-5 rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-rose-600 text-white text-center shadow-xl space-y-2">
            <div class="text-xs font-extrabold opacity-80">${this.escapeHtml(this.state.roundSummary?.reason || '本輪結算')}</div>
            <div class="text-xs font-bold">本輪隱藏關鍵字是</div>
            <div class="text-3xl font-black tracking-wider">「${this.escapeHtml(this.state.revealedSecret)}」</div>
            ${this.state.roundSummary ? `
              <p class="text-xs font-bold text-white/90 pt-1">
                🛡️ 防守方 ${this.escapeHtml(setter.name)} 獲得 +${(this.state.roundSummary.setterPts || 0) + (this.state.roundSummary.setterBonus || 0)} 分
                ${this.state.roundSummary.setterBonus ? '（含完美防守獎勵 +3！）' : ''}
              </p>
            ` : ''}
          </div>

          <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2">
            <h3 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">🏅 目前累積積分</h3>
            ${[...this.state.players].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0)).map((p, idx) => `
              <div class="flex items-center justify-between p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 text-xs font-bold">
                <span class="text-slate-800 dark:text-white">${idx + 1}. ${this.escapeHtml(p.name)}</span>
                <span class="font-black text-indigo-600 dark:text-indigo-400">${p.totalScore || 0} 分</span>
              </div>
            `).join('')}
          </div>

          ${this.state.isHost ? `
            <button onclick="HiddenWordModule.hostNextTurn()" class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-rose-600 text-white font-black text-sm shadow-lg">
              ${this.state.turnIndex + 1 >= this.state.turnOrder.length ? '🏆 揭曉最終總冠軍' : '下一位出題者 →'}
            </button>
          ` : `
            <p class="text-center text-xs font-bold text-indigo-500 py-2">⏳ 等待房主進入下一輪...</p>
          `}
        ` : ''}
      </div>
    `;
  },

  renderMpResultView() {
    const sorted = [...this.state.players].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
    const winner = sorted[0];
    return `
      <div class="space-y-4 pb-24 fade-in">
        <div class="p-6 rounded-3xl bg-gradient-to-br from-rose-600 via-purple-600 to-indigo-700 text-white text-center shadow-xl space-y-2">
          <div class="text-4xl">👑</div>
          <span class="px-3 py-0.5 rounded-full bg-black/25 text-xs font-extrabold">《魔鬼的計謀》藏詞作戰 總冠軍</span>
          <h2 class="text-2xl font-black">${winner ? this.escapeHtml(winner.name) : '—'}</h2>
          <p class="text-sm font-bold text-white/90">累積總分 ${winner ? (winner.totalScore || 0) : 0} 分</p>
        </div>

        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2">
          ${sorted.map((p, idx) => `
            <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between">
              <div class="flex items-center gap-2.5">
                <span class="text-base font-black w-6 text-center">${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}</span>
                <span class="text-sm font-black text-slate-900 dark:text-white">${this.escapeHtml(p.name)}</span>
              </div>
              <span class="text-base font-black text-indigo-600 dark:text-indigo-400">${p.totalScore || 0} 分</span>
            </div>
          `).join('')}
        </div>

        ${this.state.isHost ? `
          <button onclick="HiddenWordModule.hostBackToLobby()" class="tap-scale w-full py-3.5 rounded-2xl bg-indigo-600 text-white font-black text-sm shadow-lg">
            🔄 回到房間再戰一局
          </button>
        ` : `<p class="text-center text-xs font-bold text-indigo-500">⏳ 等待房主返回房間...</p>`}

        <button onclick="HiddenWordModule.disconnectRoom(true)" class="tap-scale w-full py-2.5 rounded-2xl text-xs font-bold text-slate-400">離開房間</button>
      </div>
    `;
  },

  // =========================================================================
  // Main Render Entry
  // =========================================================================
  render() {
    this.init();
    switch (this.state.currentView) {
      case 'solo_play':
        return this.renderSoloPlayView();
      case 'mp_room':
        return this.renderMpRoomView();
      case 'mp_play':
        return this.renderMpPlayView();
      case 'mp_result':
        return this.renderMpResultView();
      default:
        return this.renderHomeView();
    }
  },

  renderView() {
    const container = document.getElementById('module-content');
    if (!container || !window.App || App.activeTab !== 'hiddenword') return;
    const viewKey = `${this.state.currentView}|${this.state.roundPhase}|${this.state.turnIndex}`;
    const isSameView = this._lastViewKey === viewKey;
    this._lastViewKey = viewKey;
    const paint = () => {
      container.innerHTML = this.render();
      if (window.lucide) lucide.createIcons();
    };
    if (isSameView && typeof App.renderSilent === 'function') {
      App.renderSilent(paint);
    } else {
      paint();
    }
  }
};

window.HiddenWordModule = HiddenWordModule;
