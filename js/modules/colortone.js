/**
 * My App - Color Tone Challenge Module (動漫・寶可夢・品牌色感挑戰)
 * Supports:
 * - Solo Challenge (choose theme & round count, shareable score summary)
 * - Multiplayer Real-time PK Room via MQTT WSS (Host picks theme, rounds & timer; synchronized countdown, live lock-in status, side-by-side color reveal & cumulative podium)
 * - Live HTML5 Canvas pixel-level region recoloring for CORS-enabled official Pokémon artworks
 * - Perceptual CIELAB Delta-E color accuracy scoring (0–100)
 */
const ColorToneModule = {
  id: 'colortone',
  name: '色感挑戰',
  icon: 'palette',

  DATA_URL: './js/data/colortone-data.json',
  TOPIC_PREFIX: 'patrick_app/colortone/v1',
  BROKERS: [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8084/mqtt'
  ],

  state: {
    // View: 'home' | 'solo_play' | 'solo_result' | 'mp_room' | 'mp_play' | 'mp_result'
    currentView: 'home',

    // Dataset
    dataLoaded: false,
    dataLoading: false,
    dataError: null,
    themes: [],
    questions: [],
    questionsById: {},

    // Settings (shared for Solo & MP Host)
    selectedTheme: 'all',
    totalRounds: 5,
    roundSeconds: 30,

    // Active Game / Round State
    playMode: 'solo',         // 'solo' | 'mp'
    phase: 'guessing',        // 'guessing' | 'reveal' | 'finished'
    roundIndex: 0,
    roundQuestions: [],       // array of question objects
    liveRecolorEnabled: true,

    // Player current HSB guess
    guessH: 180,
    guessS: 50,
    guessB: 60,
    hasLockedGuess: false,

    // Solo history
    soloResults: [],          // [{ question, guessHex, targetHex, score, deltaE, detail }]

    // Multiplayer MQTT state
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
    players: [],              // [{ id, name, avatar, isHost, totalScore, lastSeen }]
    roundSubmissions: {},     // { [playerId]: { hex, score, deltaE, h, s, b } }
    roundHistory: [],         // [{ questionId, targetHex, submissions }]
    roundEndAt: 0,
    timeLeft: 30
  },

  _initialized: false,
  _heartbeatTimer: null,
  _countdownTimer: null,
  _canvasCache: {},           // { [questionId]: { img, w, h, origData, mask } }
  _rafRecolor: null,
  _recentQuestionIds: new Set(),

  // =========================================================================
  // Initialization & Dataset
  // =========================================================================
  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.syncPlayerIdentity();
    this.loadDataset();
  },

  syncPlayerIdentity() {
    const gUser = (window.AuthManager && AuthManager.isGoogleLoggedIn()) ? AuthManager.getUser() : null;
    if (!this.state.myPlayerId) {
      this.state.myPlayerId = gUser ? `g_${gUser.googleId}` : `p_${Math.random().toString(36).slice(2, 10)}`;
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

  async loadDataset() {
    if (this.state.dataLoaded || this.state.dataLoading) return;
    this.state.dataLoading = true;
    this.state.dataError = null;
    try {
      const res = await fetch(this.DATA_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const pokeBase = json.pokeArtBase || 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/';
      const rawThemes = json.themes || [];
      const rawQs = json.questions || [];

      // Hydrate compact question format (supports both compact & full schemas)
      const questions = rawQs.map(q => {
        const theme = q.t || q.theme;
        const isPoke = typeof q.d === 'number' || (theme && theme.startsWith('pk_'));
        const isBrand = theme === 'brands' || q.mode === 'svg_brand';
        const mode = q.mode || (isPoke ? 'canvas_recolor' : isBrand ? 'svg_brand' : 'grayscale_img');
        const recolor = q.recolor || (Array.isArray(q.r) ? {
          hue: q.r[0],
          hueTol: q.r[1],
          satMin: q.r[2],
          valMin: q.r[3]
        } : null);

        return {
          id: q.id,
          theme,
          mode,
          nameZh: q.n || q.nameZh || '',
          seriesZh: q.s || q.seriesZh || '',
          partZh: q.p || q.partZh || '代表配色',
          hintZh: q.hintZh || '',
          img: q.img || (isPoke && q.d ? `${pokeBase}${q.d}.png` : ''),
          hex: q.h || q.hex || '#808080',
          recolor,
          glyph: q.g || q.glyph || '★',
          shape: q.sh || q.shape || 'rounded'
        };
      });

      // Add a convenient "All Pokémon (1,003)" combined theme right after "全主題大亂鬥"
      const pokeTotal = questions.filter(q => q.theme && q.theme.startsWith('pk_')).length;
      const themes = [];
      rawThemes.forEach((th, idx) => {
        themes.push(th);
        if (idx === 0 && pokeTotal > 0) {
          themes.push({
            id: 'pk_all',
            nameZh: '寶可夢・全世代大綜合',
            icon: '🔴',
            desc: '第 1～9 世代全圖鑑隨機出題・即時區域上色',
            count: pokeTotal
          });
        }
      });

      this.state.themes = themes;
      this.state.questions = questions;
      const map = {};
      questions.forEach(q => { map[q.id] = q; });
      this.state.questionsById = map;
      this.state.dataLoaded = true;
    } catch (err) {
      console.error('[ColorTone] Failed to load dataset:', err);
      this.state.dataError = '無法載入色感題庫，請檢查網路後重試';
    } finally {
      this.state.dataLoading = false;
      if (window.App && App.activeTab === 'colortone') {
        this.renderView();
      }
    }
  },

  // =========================================================================
  // Color Science: HSB <-> RGB <-> Hex & CIELAB Perceptual Delta-E
  // =========================================================================
  hsbToRgb(h, s, b) {
    const H = ((h % 360) + 360) % 360;
    const S = Math.max(0, Math.min(100, s)) / 100;
    const V = Math.max(0, Math.min(100, b)) / 100;
    const c = V * S;
    const x = c * (1 - Math.abs(((H / 60) % 2) - 1));
    const m = V - c;
    let r = 0, g = 0, bl = 0;
    if (H < 60) { r = c; g = x; bl = 0; }
    else if (H < 120) { r = x; g = c; bl = 0; }
    else if (H < 180) { r = 0; g = c; bl = x; }
    else if (H < 240) { r = 0; g = x; bl = c; }
    else if (H < 300) { r = x; g = 0; bl = c; }
    else { r = c; g = 0; bl = x; }
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((bl + m) * 255)
    };
  },

  rgbToHex(r, g, b) {
    const to2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase();
    return `#${to2(r)}${to2(g)}${to2(b)}`;
  },

  hexToRgb(hex) {
    const clean = String(hex || '#808080').replace('#', '').trim();
    const full = clean.length === 3
      ? clean.split('').map(c => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
    const num = parseInt(full, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  },

  rgbToHsb(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = 60 * (((gn - bn) / d) % 6);
      else if (max === gn) h = 60 * ((bn - rn) / d + 2);
      else h = 60 * ((rn - gn) / d + 4);
    }
    if (h < 0) h += 360;
    const s = max === 0 ? 0 : (d / max) * 100;
    const v = max * 100;
    return { h: Math.round(h), s: Math.round(s), b: Math.round(v) };
  },

  hsbToHex(h, s, b) {
    const { r, g, b: bl } = this.hsbToRgb(h, s, b);
    return this.rgbToHex(r, g, bl);
  },

  rgbToLab(r, g, b) {
    let sr = r / 255, sg = g / 255, sb = b / 255;
    sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
    sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
    sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

    const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
    const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

    const f = t => t > 0.008856 ? Math.cbrt(t) : (7.787 * t) + 16 / 116;
    const fx = f(x), fy = f(y), fz = f(z);
    return {
      L: (116 * fy) - 16,
      a: 500 * (fx - fy),
      b: 200 * (fy - fz)
    };
  },

  scoreColorGuess(guessHex, targetHex) {
    const gRgb = this.hexToRgb(guessHex);
    const tRgb = this.hexToRgb(targetHex);
    const gLab = this.rgbToLab(gRgb.r, gRgb.g, gRgb.b);
    const tLab = this.rgbToLab(tRgb.r, tRgb.g, tRgb.b);

    const deltaE = Math.sqrt(
      Math.pow(gLab.L - tLab.L, 2) +
      Math.pow(gLab.a - tLab.a, 2) +
      Math.pow(gLab.b - tLab.b, 2)
    );

    const score = Math.round(Math.max(0, Math.min(100, 100 * Math.exp(-Math.pow(deltaE / 38, 1.32)))));

    // Friendly HSB comparison feedback
    const gHsb = this.rgbToHsb(gRgb.r, gRgb.g, gRgb.b);
    const tHsb = this.rgbToHsb(tRgb.r, tRgb.g, tRgb.b);
    let dh = Math.abs(gHsb.h - tHsb.h);
    if (dh > 180) dh = 360 - dh;
    const ds = gHsb.s - tHsb.s;
    const db = gHsb.b - tHsb.b;

    const notes = [];
    if (dh <= 8) notes.push('色相神準');
    else if (dh <= 22) notes.push(`色相差 ${dh}°`);
    else notes.push(`色相偏了 ${dh}°`);

    if (Math.abs(ds) <= 8) notes.push('飽和度剛好');
    else notes.push(ds > 0 ? `偏鮮豔 +${ds}%` : `偏淡 ${ds}%`);

    if (Math.abs(db) <= 8) notes.push('亮度剛好');
    else notes.push(db > 0 ? `偏亮 +${db}%` : `偏暗 ${db}%`);

    return {
      score,
      deltaE: Number(deltaE.toFixed(1)),
      feedback: notes.join(' · ')
    };
  },

  getRankMeta(avgScore) {
    if (avgScore >= 92) return { grade: 'S+', title: '絕對色感之神', emoji: '👑', color: 'from-amber-400 to-yellow-500' };
    if (avgScore >= 82) return { grade: 'S', title: '精準配色大師', emoji: '🎨', color: 'from-emerald-400 to-teal-500' };
    if (avgScore >= 70) return { grade: 'A', title: '敏銳動漫迷', emoji: '✨', color: 'from-indigo-500 to-violet-500' };
    if (avgScore >= 55) return { grade: 'B', title: '憑印象調色家', emoji: '🖌️', color: 'from-sky-500 to-blue-500' };
    if (avgScore >= 40) return { grade: 'C', title: '微偏色藝術家', emoji: '😅', color: 'from-orange-400 to-amber-500' };
    return { grade: 'D', title: '大型色彩翻車現場', emoji: '💀', color: 'from-rose-500 to-pink-600' };
  },

  getThemeInfo(themeId) {
    return this.state.themes.find(t => t.id === themeId) || { id: 'all', nameZh: '全主題大亂鬥', icon: '🎲' };
  },

  pickQuestionsForTheme(themeId, count) {
    let pool;
    if (themeId === 'all') {
      pool = [...this.state.questions];
    } else if (themeId === 'pk_all') {
      pool = this.state.questions.filter(q => q.theme && q.theme.startsWith('pk_'));
    } else {
      pool = this.state.questions.filter(q => q.theme === themeId);
    }
    if (pool.length === 0) pool = [...this.state.questions];

    // Prefer unseen questions first to avoid repeats across back-to-back games
    let fresh = pool.filter(q => !this._recentQuestionIds.has(q.id));
    if (fresh.length < count) {
      this._recentQuestionIds.clear();
      fresh = [...pool];
    }

    // Fisher-Yates shuffle
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    const picked = fresh.slice(0, Math.min(count, fresh.length));
    picked.forEach(q => this._recentQuestionIds.add(q.id));
    return picked;
  },

  // =========================================================================
  // Live HTML5 Canvas Pixel Recoloring (Pokémon CORS Artwork)
  // =========================================================================
  mountQuestionCanvas(q) {
    if (!q || q.mode !== 'canvas_recolor') return;
    const canvas = document.getElementById('colortone-canvas');
    if (!canvas) return;

    const cached = this._canvasCache[q.id];
    if (cached && cached.ready) {
      this.paintRecoloredCanvas(canvas, q, cached);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxDim = 260;
      const scale = Math.min(maxDim / img.width, maxDim / img.height, 1);
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(img, 0, 0, w, h);

      let imgData;
      try {
        imgData = octx.getImageData(0, 0, w, h);
      } catch (e) {
        console.warn('[ColorTone] Canvas CORS fallback:', e);
        return;
      }

      const data = imgData.data;
      const mask = new Uint8Array(w * h);
      const lum = new Float32Array(w * h);
      const rule = q.recolor || { hue: 0, hueTol: 25, satMin: 0.2, valMin: 0.2 };
      const targetRgb = this.hexToRgb(q.hex);
      const targetHsb = this.rgbToHsb(targetRgb.r, targetRgb.g, targetRgb.b);
      const targetVal = Math.max(0.15, targetHsb.b / 100);

      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const a = data[i + 3];
        if (a < 40) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        lum[p] = gray;

        const hsb = this.rgbToHsb(r, g, b);
        let dh = Math.abs(hsb.h - rule.hue);
        if (dh > 180) dh = 360 - dh;
        const sat = hsb.s / 100;
        const val = hsb.b / 100;

        if (dh <= (rule.hueTol + 8) && sat >= Math.max(0.08, rule.satMin - 0.05) && val >= Math.max(0.12, rule.valMin - 0.05)) {
          // Smooth feathering near hue edge
          const edge = dh <= rule.hueTol ? 255 : Math.round(255 * (1 - (dh - rule.hueTol) / 8));
          mask[p] = Math.max(0, Math.min(255, edge));
        }
      }

      this._canvasCache[q.id] = {
        ready: true,
        w,
        h,
        origData: new Uint8ClampedArray(data),
        mask,
        lum,
        targetVal
      };

      const liveCanvas = document.getElementById('colortone-canvas');
      if (liveCanvas && this.getCurrentQuestion()?.id === q.id) {
        this.paintRecoloredCanvas(liveCanvas, q, this._canvasCache[q.id]);
      }
    };
    img.src = q.img;
  },

  paintRecoloredCanvas(canvas, q, cache) {
    if (!canvas || !cache || !cache.ready) return;
    canvas.width = cache.w;
    canvas.height = cache.h;
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(cache.w, cache.h);
    const dst = out.data;
    const src = cache.origData;

    // Reveal phase: render 100% full original artwork!
    if (this.state.phase === 'reveal') {
      dst.set(src);
      ctx.putImageData(out, 0, 0);
      return;
    }

    const doTint = this.state.liveRecolorEnabled;
    const gRgb = this.hsbToRgb(this.state.guessH, this.state.guessS, this.state.guessB);
    const gV = Math.max(0.05, this.state.guessB / 100);

    for (let i = 0, p = 0; i < src.length; i += 4, p++) {
      const a = src[i + 3];
      dst[i + 3] = a;
      if (a < 10) continue;

      const gray = cache.lum[p];
      const m = cache.mask[p];

      if (doTint && m > 0) {
        // Preserve original lighting & shadows relative to target value!
        const origMax = Math.max(src[i], src[i + 1], src[i + 2]) / 255;
        const shadeRatio = Math.max(0.35, Math.min(1.28, origMax / cache.targetVal));
        const tr = Math.min(255, gRgb.r * shadeRatio);
        const tg = Math.min(255, gRgb.g * shadeRatio);
        const tb = Math.min(255, gRgb.b * shadeRatio);

        if (m === 255) {
          dst[i] = tr;
          dst[i + 1] = tg;
          dst[i + 2] = tb;
        } else {
          const alpha = m / 255;
          dst[i] = gray * (1 - alpha) + tr * alpha;
          dst[i + 1] = gray * (1 - alpha) + tg * alpha;
          dst[i + 2] = gray * (1 - alpha) + tb * alpha;
        }
      } else {
        dst[i] = gray;
        dst[i + 1] = gray;
        dst[i + 2] = gray;
      }
    }

    ctx.putImageData(out, 0, 0);
  },

  // =========================================================================
  // Live Slider Interactions (Zero Full-DOM Re-render -> 60 FPS Smooth!)
  // =========================================================================
  handleSliderChange(channel, val) {
    if (this.state.hasLockedGuess || this.state.phase !== 'guessing') return;
    const num = Number(val);
    if (channel === 'h') this.state.guessH = num;
    else if (channel === 's') this.state.guessS = num;
    else if (channel === 'b') this.state.guessB = num;

    this.updateLiveColorUI();
  },

  updateLiveColorUI() {
    const { guessH: h, guessS: s, guessB: b } = this.state;
    const hex = this.hsbToHex(h, s, b);

    const swatch = document.getElementById('colortone-live-swatch');
    if (swatch) swatch.style.backgroundColor = hex;

    const hexLabel = document.getElementById('colortone-live-hex');
    if (hexLabel) hexLabel.textContent = hex;

    const hVal = document.getElementById('colortone-val-h');
    const sVal = document.getElementById('colortone-val-s');
    const bVal = document.getElementById('colortone-val-b');
    if (hVal) hVal.textContent = `${h}°`;
    if (sVal) sVal.textContent = `${s}%`;
    if (bVal) bVal.textContent = `${b}%`;

    // Update Saturation & Brightness dynamic track backgrounds
    const sTrack = document.getElementById('colortone-slider-s');
    if (sTrack) {
      const s0 = this.hsbToHex(h, 0, b);
      const s100 = this.hsbToHex(h, 100, b);
      sTrack.style.background = `linear-gradient(to right, ${s0}, ${s100})`;
    }
    const bTrack = document.getElementById('colortone-slider-b');
    if (bTrack) {
      const b100 = this.hsbToHex(h, s, 100);
      bTrack.style.background = `linear-gradient(to right, #000000, ${b100})`;
    }

    // Update Brand SVG live fill if applicable
    const brandFill = document.getElementById('colortone-brand-fill');
    if (brandFill) brandFill.setAttribute('fill', hex);

    // Update Canvas pixel recolor on next animation frame
    const q = this.getCurrentQuestion();
    if (q && q.mode === 'canvas_recolor') {
      if (this._rafRecolor) cancelAnimationFrame(this._rafRecolor);
      this._rafRecolor = requestAnimationFrame(() => {
        const canvas = document.getElementById('colortone-canvas');
        const cache = this._canvasCache[q.id];
        if (canvas && cache && cache.ready) {
          this.paintRecoloredCanvas(canvas, q, cache);
        }
      });
    }
  },

  toggleLiveRecolor() {
    this.state.liveRecolorEnabled = !this.state.liveRecolorEnabled;
    const btn = document.getElementById('colortone-recolor-toggle');
    if (btn) {
      btn.textContent = this.state.liveRecolorEnabled ? '🎨 區域即時上色：開' : '⬛ 純黑白盲調：開';
    }
    this.updateLiveColorUI();
  },

  getCurrentQuestion() {
    return this.state.roundQuestions[this.state.roundIndex] || null;
  },

  resetSliderForNewRound() {
    this.state.guessH = 180;
    this.state.guessS = 50;
    this.state.guessB = 60;
    this.state.hasLockedGuess = false;
  },

  // =========================================================================
  // Solo Challenge Flow
  // =========================================================================
  selectTheme(themeId) {
    this.state.selectedTheme = themeId;
    if (this.state.currentView === 'mp_room' && this.state.isHost) {
      this.broadcastRoomConfig();
    }
    this.renderView();
  },

  selectTotalRounds(n) {
    this.state.totalRounds = n;
    if (this.state.currentView === 'mp_room' && this.state.isHost) {
      this.broadcastRoomConfig();
    }
    this.renderView();
  },

  selectRoundSeconds(sec) {
    this.state.roundSeconds = sec;
    if (this.state.currentView === 'mp_room' && this.state.isHost) {
      this.broadcastRoomConfig();
    }
    this.renderView();
  },

  startSoloGame() {
    if (!this.state.dataLoaded || this.state.questions.length === 0) {
      App.showToast('題庫載入中，請稍候...', 'info');
      return;
    }
    this.state.playMode = 'solo';
    this.state.roundQuestions = this.pickQuestionsForTheme(this.state.selectedTheme, this.state.totalRounds);
    this.state.roundIndex = 0;
    this.state.soloResults = [];
    this.state.phase = 'guessing';
    this.state.currentView = 'solo_play';
    this.resetSliderForNewRound();
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  submitSoloGuess() {
    if (this.state.phase !== 'guessing') return;
    const q = this.getCurrentQuestion();
    if (!q) return;

    const guessHex = this.hsbToHex(this.state.guessH, this.state.guessS, this.state.guessB);
    const evalRes = this.scoreColorGuess(guessHex, q.hex);

    this.state.hasLockedGuess = true;
    this.state.phase = 'reveal';
    this.state.soloResults.push({
      question: q,
      guessHex,
      targetHex: q.hex,
      score: evalRes.score,
      deltaE: evalRes.deltaE,
      feedback: evalRes.feedback
    });

    if ('vibrate' in navigator) navigator.vibrate(evalRes.score >= 80 ? [20, 20, 30] : 20);
    this.renderView();
  },

  nextSoloRound() {
    if (this.state.roundIndex + 1 >= this.state.roundQuestions.length) {
      this.state.phase = 'finished';
      this.state.currentView = 'solo_result';
      this.renderView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    this.state.roundIndex++;
    this.state.phase = 'guessing';
    this.resetSliderForNewRound();
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  copySoloShareText() {
    const results = this.state.soloResults || [];
    if (results.length === 0) return;
    const total = results.reduce((acc, r) => acc + r.score, 0);
    const avg = Math.round(total / results.length);
    const rank = this.getRankMeta(avg);
    const theme = this.getThemeInfo(this.state.selectedTheme);

    const lines = [
      `🎨 色感挑戰｜${theme.icon} ${theme.nameZh}`,
      `${rank.emoji} 評級 ${rank.grade}（${rank.title}）· 平均 ${avg} 分`,
      ...results.map((r, i) => {
        const bar = r.score >= 85 ? '🟩' : r.score >= 65 ? '🟨' : r.score >= 45 ? '🟧' : '🟥';
        return `${i + 1}. ${r.question.nameZh}（${r.question.partZh}）${bar} ${r.score}分`;
      })
    ];
    const text = lines.join('\n');

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => App.showToast('📋 已複製色感戰績，可直接貼上分享！', 'success'));
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      App.showToast('📋 已複製色感戰績！', 'success');
    }
  },

  // =========================================================================
  // Multiplayer Real-time MQTT PK Engine
  // =========================================================================
  generateRoomCode() {
    return String(Math.floor(1000 + Math.random() * 9000));
  },

  createRoom() {
    if (!this.state.dataLoaded) {
      App.showToast('題庫載入中，請稍候...', 'info');
      return;
    }
    this.syncPlayerIdentity();
    const code = this.generateRoomCode();
    this.connectToRoom(code, true);
  },

  joinRoom() {
    const input = document.getElementById('colortone-join-input');
    const code = (input ? input.value : this.state.joinInput || '').replace(/\D/g, '').slice(0, 6);
    if (!code || code.length < 4) {
      App.showToast('請輸入 4 位數房間代碼', 'error');
      return;
    }
    this.syncPlayerIdentity();
    this.connectToRoom(code, false);
  },

  connectToRoom(roomId, isHost) {
    this.disconnectRoom(false);
    if (typeof mqtt === 'undefined') {
      App.showToast('多人連線模組未載入，請重新整理頁面', 'error');
      return;
    }

    this.state.roomId = roomId;
    this.state.isHost = isHost;
    this.state.playMode = 'mp';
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
    this.state.roundSubmissions = {};
    this.state.roundHistory = [];
    this.state.currentView = 'mp_room';
    this.renderView();

    const brokerUrl = this.BROKERS[this.state.brokerIndex % this.BROKERS.length];
    const clientId = `ct_${this.state.myPlayerId.slice(-8)}_${Math.random().toString(16).slice(2, 6)}`;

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
          // Prune stale players (> 25s silent) when in lobby
          if (this.state.currentView === 'mp_room') {
            const now = Date.now();
            const before = this.state.players.length;
            this.state.players = this.state.players.filter(p => p.id === this.state.myPlayerId || (now - (p.lastSeen || now)) < 25000);
            if (this.state.players.length !== before) this.renderView();
          }
        }, 5000);

        App.showToast(isHost ? `🎨 已建立房間 #${roomId}` : `✅ 已加入房間 #${roomId}`, 'success');
        this.renderView();
      });

      client.on('message', (topic, message) => {
        try {
          const payload = JSON.parse(message.toString());
          const sub = topic.split('/').pop();
          this.handleMqttMessage(sub, payload);
        } catch (e) {}
      });

      client.on('error', () => {
        if (!this.state.connected && this.state.brokerIndex < this.BROKERS.length - 1) {
          this.state.brokerIndex++;
          this.connectToRoom(roomId, isHost);
        }
      });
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
    if (this._countdownTimer) { clearInterval(this._countdownTimer); this._countdownTimer = null; }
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
    this.state.roundSubmissions = {};
    if (returnHome) {
      this.state.currentView = 'home';
      this.renderView();
    }
  },

  broadcastRoomConfig() {
    if (!this.state.isHost) return;
    this.publish('room_state', {
      theme: this.state.selectedTheme,
      totalRounds: this.state.totalRounds,
      roundSeconds: this.state.roundSeconds,
      players: this.state.players
    });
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
        if (this.state.isHost && this.state.currentView === 'mp_room') {
          this.broadcastRoomConfig();
        }
        this.renderView();
      }
      return;
    }

    if (channel === 'room_state') {
      if (msg.senderId === this.state.myPlayerId) return;
      if (msg.theme) this.state.selectedTheme = msg.theme;
      if (msg.totalRounds) this.state.totalRounds = msg.totalRounds;
      if (msg.roundSeconds) this.state.roundSeconds = msg.roundSeconds;
      if (Array.isArray(msg.players)) {
        msg.players.forEach(rp => {
          const loc = this.state.players.find(x => x.id === rp.id);
          if (loc) {
            loc.isHost = !!rp.isHost;
            loc.totalScore = rp.totalScore || loc.totalScore || 0;
          } else {
            this.state.players.push({ ...rp, lastSeen: Date.now() });
          }
        });
      }
      if (this.state.currentView === 'mp_room') this.renderView();
      return;
    }

    if (channel === 'reaction' && msg.emoji) {
      this.spawnFloatingReaction(msg.emoji, msg.senderName || '');
      return;
    }

    if (channel === 'game_start') {
      const qIds = msg.questionIds || [];
      this.state.selectedTheme = msg.theme || this.state.selectedTheme;
      this.state.totalRounds = qIds.length || this.state.totalRounds;
      this.state.roundSeconds = msg.roundSeconds || 30;
      this.state.roundQuestions = qIds.map(id => this.state.questionsById[id]).filter(Boolean);
      this.state.roundIndex = 0;
      this.state.roundHistory = [];
      this.state.roundSubmissions = {};
      this.state.players.forEach(p => { p.totalScore = 0; });
      this.state.phase = 'guessing';
      this.state.currentView = 'mp_play';
      this.resetSliderForNewRound();
      this.startRoundCountdown(msg.roundEndAt || (Date.now() + this.state.roundSeconds * 1000));
      this.renderView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (channel === 'round_next') {
      this.state.roundIndex = msg.roundIndex;
      this.state.roundSubmissions = {};
      this.state.phase = 'guessing';
      this.state.currentView = 'mp_play';
      this.resetSliderForNewRound();
      this.startRoundCountdown(msg.roundEndAt || (Date.now() + this.state.roundSeconds * 1000));
      this.renderView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (channel === 'guess_lock') {
      if (msg.roundIndex !== this.state.roundIndex) return;
      this.state.roundSubmissions[msg.playerId] = {
        playerId: msg.playerId,
        playerName: msg.playerName,
        hex: msg.hex,
        score: msg.score,
        deltaE: msg.deltaE,
        feedback: msg.feedback
      };

      // Update locked badge without blowing away slider drag if still guessing
      if (this.state.phase === 'guessing') {
        this.updateMpLockCounterDOM();
        // Host checks if all room players have locked in
        if (this.state.isHost) {
          const allLocked = this.state.players.every(p => !!this.state.roundSubmissions[p.id]);
          if (allLocked && this.state.players.length > 0) {
            this.hostTriggerReveal();
          }
        }
      }
      return;
    }

    if (channel === 'round_reveal') {
      if (msg.roundIndex !== this.state.roundIndex) return;
      this.stopRoundCountdown();
      this.state.roundSubmissions = msg.submissions || this.state.roundSubmissions;
      // Update cumulative totals from authoritative host snapshot
      if (msg.totals) {
        this.state.players.forEach(p => {
          if (msg.totals[p.id] !== undefined) p.totalScore = msg.totals[p.id];
        });
      }
      this.state.roundHistory[this.state.roundIndex] = {
        question: this.getCurrentQuestion(),
        submissions: { ...this.state.roundSubmissions }
      };
      this.state.phase = 'reveal';
      this.state.hasLockedGuess = true;
      if ('vibrate' in navigator) navigator.vibrate([25, 25, 25]);
      this.renderView();
      return;
    }

    if (channel === 'game_finish') {
      this.stopRoundCountdown();
      if (msg.totals) {
        this.state.players.forEach(p => {
          if (msg.totals[p.id] !== undefined) p.totalScore = msg.totals[p.id];
        });
      }
      this.state.phase = 'finished';
      this.state.currentView = 'mp_result';
      this.renderView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (channel === 'back_to_lobby') {
      this.stopRoundCountdown();
      this.state.phase = 'guessing';
      this.state.roundSubmissions = {};
      this.state.currentView = 'mp_room';
      this.renderView();
    }
  },

  startMpGame() {
    if (!this.state.isHost) return;
    const picked = this.pickQuestionsForTheme(this.state.selectedTheme, this.state.totalRounds);
    const roundEndAt = Date.now() + this.state.roundSeconds * 1000;
    this.publish('game_start', {
      theme: this.state.selectedTheme,
      roundSeconds: this.state.roundSeconds,
      questionIds: picked.map(q => q.id),
      roundEndAt
    });
  },

  startRoundCountdown(endAt) {
    this.stopRoundCountdown();
    this.state.roundEndAt = endAt;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((this.state.roundEndAt - Date.now()) / 1000));
      this.state.timeLeft = rem;
      const el = document.getElementById('colortone-mp-timer');
      if (el) {
        el.textContent = `${rem}s`;
        if (rem <= 5) el.classList.add('text-rose-500', 'animate-pulse');
        else el.classList.remove('text-rose-500', 'animate-pulse');
      }
      if (rem <= 0) {
        this.stopRoundCountdown();
        if (!this.state.hasLockedGuess && this.state.phase === 'guessing') {
          this.lockMpGuess(true);
        }
        if (this.state.isHost && this.state.phase === 'guessing') {
          // Give 700ms grace for other phones' auto-submit packets
          setTimeout(() => {
            if (this.state.phase === 'guessing') this.hostTriggerReveal();
          }, 700);
        }
      }
    };
    tick();
    this._countdownTimer = setInterval(tick, 300);
  },

  stopRoundCountdown() {
    if (this._countdownTimer) {
      clearInterval(this._countdownTimer);
      this._countdownTimer = null;
    }
  },

  lockMpGuess(isAuto = false) {
    if (this.state.hasLockedGuess || this.state.phase !== 'guessing') return;
    const q = this.getCurrentQuestion();
    if (!q) return;

    const hex = this.hsbToHex(this.state.guessH, this.state.guessS, this.state.guessB);
    const evalRes = this.scoreColorGuess(hex, q.hex);
    this.state.hasLockedGuess = true;

    this.publish('guess_lock', {
      roundIndex: this.state.roundIndex,
      playerId: this.state.myPlayerId,
      playerName: this.state.myPlayerName,
      hex,
      score: evalRes.score,
      deltaE: evalRes.deltaE,
      feedback: evalRes.feedback
    });

    if (!isAuto) {
      if ('vibrate' in navigator) navigator.vibrate(20);
      App.showToast('🔒 已鎖定你的顏色，等待其他玩家！', 'success');
    }
    this.renderView();
  },

  hostTriggerReveal() {
    if (!this.state.isHost || this.state.phase !== 'guessing') return;
    const totals = {};
    this.state.players.forEach(p => {
      const sub = this.state.roundSubmissions[p.id];
      const added = sub ? (sub.score || 0) : 0;
      totals[p.id] = (p.totalScore || 0) + added;
    });

    this.publish('round_reveal', {
      roundIndex: this.state.roundIndex,
      submissions: this.state.roundSubmissions,
      totals
    });
  },

  hostNextMpRound() {
    if (!this.state.isHost) return;
    if (this.state.roundIndex + 1 >= this.state.roundQuestions.length) {
      const totals = {};
      this.state.players.forEach(p => { totals[p.id] = p.totalScore || 0; });
      this.publish('game_finish', { totals });
      return;
    }
    const nextIdx = this.state.roundIndex + 1;
    this.publish('round_next', {
      roundIndex: nextIdx,
      roundEndAt: Date.now() + this.state.roundSeconds * 1000
    });
  },

  hostBackToLobby() {
    if (!this.state.isHost) return;
    this.publish('back_to_lobby', {});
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

  updateMpLockCounterDOM() {
    const el = document.getElementById('colortone-mp-lock-status');
    if (!el) return;
    const lockedCount = Object.keys(this.state.roundSubmissions).length;
    el.textContent = `已鎖定 ${lockedCount} / ${this.state.players.length} 人`;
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

  // =========================================================================
  // Rendering: Home / Theme Selector
  // =========================================================================
  renderThemeSelectorHTML(disabled = false) {
    return `
      <div class="grid grid-cols-1 gap-2">
        ${this.state.themes.map(t => {
          const active = this.state.selectedTheme === t.id;
          return `
            <button
              ${disabled ? 'disabled' : `onclick="ColorToneModule.selectTheme('${t.id}')"`}
              class="tap-scale p-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition ${
                active
                  ? 'bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-500 ring-1 ring-indigo-500/40'
                  : 'bg-white dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700/80'
              } ${disabled ? 'opacity-75 cursor-default' : ''}"
            >
              <div class="flex items-center gap-3 min-w-0">
                <span class="text-xl shrink-0">${t.icon}</span>
                <div class="min-w-0">
                  <div class="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                    <span>${this.escapeHtml(t.nameZh)}</span>
                    <span class="text-[10px] font-bold text-slate-400">(${t.count} 題)</span>
                  </div>
                  <p class="text-[10px] text-slate-500 dark:text-slate-400 truncate">${this.escapeHtml(t.desc)}</p>
                </div>
              </div>
              <span class="w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px] font-black ${
                active ? 'bg-indigo-600 text-white' : 'border border-slate-300 dark:border-slate-600 text-transparent'
              }">✓</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  },

  renderHomeView() {
    return `
      <div class="space-y-4 pb-24 fade-in">
        <!-- Top Bar -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center space-x-2.5 min-w-0">
            <button
              onclick="ColorToneModule.disconnectRoom(false); App.switchTab('dashboard')"
              class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale shrink-0"
            >
              <i data-lucide="chevron-left" class="w-5 h-5"></i>
            </button>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <h1 class="text-base font-black text-slate-900 dark:text-white tracking-tight">動漫・寶可夢色感挑戰</h1>
              </div>
              <p class="text-[10px] font-semibold text-slate-400">
                看黑白圖憑記憶調出真實色碼 · 共 ${this.state.questions.length} 道精選題
              </p>
            </div>
          </div>
        </div>

        <!-- Multiplayer Room Card -->
        <div class="p-4 rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white shadow-lg shadow-indigo-600/25 space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold">⚔️ 即時多人對戰</span>
              <h2 class="text-base font-black mt-1">多人開房同題 PK</h2>
              <p class="text-[11px] text-white/80">房主挑主題，大家同時調色、倒數翻牌看誰翻車！</p>
            </div>
            <div class="text-3xl">🎨</div>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-1">
            <button
              onclick="ColorToneModule.createRoom()"
              class="tap-scale py-2.5 px-3 rounded-2xl bg-white text-indigo-700 font-black text-xs shadow-md flex items-center justify-center gap-1.5"
            >
              <i data-lucide="plus-circle" class="w-4 h-4"></i>
              <span>建立房間</span>
            </button>
            <div class="flex gap-1.5">
              <input
                type="tel"
                id="colortone-join-input"
                maxlength="4"
                value="${this.escapeHtml(this.state.joinInput)}"
                oninput="ColorToneModule.state.joinInput = this.value"
                onkeydown="if(event.key==='Enter') ColorToneModule.joinRoom()"
                placeholder="4碼房號"
                class="w-full min-w-0 px-2.5 py-2 rounded-2xl bg-white/20 border border-white/30 text-white placeholder-white/70 text-xs font-black text-center focus:outline-none focus:bg-white/25"
              />
              <button
                onclick="ColorToneModule.joinRoom()"
                class="tap-scale px-3 py-2 rounded-2xl bg-slate-900/40 hover:bg-slate-900/60 border border-white/25 text-white font-black text-xs shrink-0"
              >
                加入
              </button>
            </div>
          </div>
        </div>

        <!-- Solo Challenge Card -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3.5">
          <div class="flex items-center justify-between">
            <div>
              <h2 class="text-sm font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>🎯</span>
                <span>單人色感挑戰</span>
              </h2>
              <p class="text-[11px] text-slate-400">選擇主題與題數，測測你的真實色彩記憶</p>
            </div>
            <div class="flex items-center gap-1 p-0.5 rounded-xl bg-slate-100 dark:bg-slate-900">
              ${[5, 10].map(n => `
                <button
                  onclick="ColorToneModule.selectTotalRounds(${n})"
                  class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold ${this.state.totalRounds === n ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs' : 'text-slate-400'}"
                >
                  ${n} 題
                </button>
              `).join('')}
            </div>
          </div>

          ${this.renderThemeSelectorHTML(false)}

          <button
            onclick="ColorToneModule.startSoloGame()"
            class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-sm shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-2"
          >
            <i data-lucide="play" class="w-4 h-4 fill-current"></i>
            <span>開始單人挑戰（${this.state.totalRounds} 題）</span>
          </button>
        </div>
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
        <!-- Header -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center space-x-2.5">
            <button
              onclick="ColorToneModule.disconnectRoom(true)"
              class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale"
            >
              <i data-lucide="log-out" class="w-4 h-4"></i>
            </button>
            <div>
              <div class="flex items-center gap-1.5">
                <h1 class="text-base font-black text-slate-900 dark:text-white">PK 房間 #${this.escapeHtml(this.state.roomId)}</h1>
                <span class="w-2 h-2 rounded-full ${this.state.connected ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'}"></span>
              </div>
              <p class="text-[10px] font-semibold text-slate-400">
                ${this.state.connected ? '即時連線中 · 邀請好友輸入 4 碼加入' : '正在連線至遊戲伺服器...'}
              </p>
            </div>
          </div>

          <button
            onclick="ColorToneModule.copyRoomCode()"
            class="tap-scale px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-xs font-extrabold border border-indigo-200/60 dark:border-indigo-800/50"
          >
            📋 複製房號
          </button>
        </div>

        <!-- Players List -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
              👥 房內玩家（${this.state.players.length} 人）
            </h2>
            <div class="flex items-center gap-1">
              ${['🎨', '🔥', '😂', '👏'].map(e => `
                <button onclick="ColorToneModule.sendReaction('${e}')" class="tap-scale w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-700/80 text-sm flex items-center justify-center">${e}</button>
              `).join('')}
            </div>
          </div>

          <div class="flex flex-wrap gap-2">
            ${this.state.players.map(p => `
              <div class="inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-2xl ${p.id === this.state.myPlayerId ? 'bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-300 dark:border-indigo-700' : 'bg-slate-100 dark:bg-slate-700/70'} text-xs font-bold text-slate-800 dark:text-slate-100">
                ${p.avatar
                  ? `<img src="${this.escapeHtml(p.avatar)}" alt="" referrerpolicy="no-referrer" class="w-5 h-5 rounded-full object-cover" />`
                  : `<span class="w-5 h-5 rounded-full bg-indigo-500 text-white text-[10px] font-black flex items-center justify-center">${this.escapeHtml((p.name || '?').slice(0, 1))}</span>`
                }
                <span>${this.escapeHtml(p.name)}</span>
                ${p.isHost ? `<span class="text-[10px]">👑</span>` : ''}
              </div>
            `).join('')}
          </div>
        </div>

        <!-- Theme & Rules (Host Editable, Guests Read-Only) -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
              ${isHost ? '👑 房主設定：選擇對戰主題' : '🎯 本局對戰設定（由房主決定）'}
            </h2>
          </div>

          ${this.renderThemeSelectorHTML(!isHost)}

          <div class="grid grid-cols-2 gap-2.5 pt-1">
            <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 space-y-1.5">
              <span class="text-[10px] font-bold text-slate-400">題數</span>
              <div class="grid grid-cols-3 gap-1">
                ${[5, 8, 10].map(n => `
                  <button
                    ${!isHost ? 'disabled' : `onclick="ColorToneModule.selectTotalRounds(${n})"`}
                    class="py-1 rounded-lg text-[11px] font-extrabold ${this.state.totalRounds === n ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}"
                  >${n}題</button>
                `).join('')}
              </div>
            </div>
            <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 space-y-1.5">
              <span class="text-[10px] font-bold text-slate-400">每題限時</span>
              <div class="grid grid-cols-3 gap-1">
                ${[20, 30, 45].map(s => `
                  <button
                    ${!isHost ? 'disabled' : `onclick="ColorToneModule.selectRoundSeconds(${s})"`}
                    class="py-1 rounded-lg text-[11px] font-extrabold ${this.state.roundSeconds === s ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}"
                  >${s}s</button>
                `).join('')}
              </div>
            </div>
          </div>
        </div>

        ${isHost ? `
          <button
            onclick="ColorToneModule.startMpGame()"
            ${!this.state.connected ? 'disabled' : ''}
            class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 text-white font-black text-sm shadow-lg shadow-indigo-600/30 disabled:opacity-50"
          >
            🚀 開始多人 PK（${this.state.players.length} 人參戰）
          </button>
        ` : `
          <div class="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/60 dark:border-indigo-800/50 text-center text-xs font-bold text-indigo-600 dark:text-indigo-400">
            ⏳ 等待房主選擇主題並開始遊戲...
          </div>
        `}
      </div>
    `;
  },

  // =========================================================================
  // Rendering: Active Play Stage (Shared for Solo & Multiplayer PK)
  // =========================================================================
  renderBrandSvgHTML(q, fillHex) {
    const shape = q.shape || 'rounded';
    let shapeEl = `<rect x="20" y="20" width="120" height="120" rx="28" id="colortone-brand-fill" fill="${fillHex}" stroke="rgba(255,255,255,0.25)" stroke-width="4" />`;
    if (shape === 'circle') {
      shapeEl = `<circle cx="80" cy="80" r="62" id="colortone-brand-fill" fill="${fillHex}" stroke="rgba(255,255,255,0.25)" stroke-width="4" />`;
    } else if (shape === 'pill') {
      shapeEl = `<rect x="14" y="34" width="132" height="92" rx="26" id="colortone-brand-fill" fill="${fillHex}" stroke="rgba(255,255,255,0.25)" stroke-width="4" />`;
    } else if (shape === 'shield') {
      shapeEl = `<path d="M80 14 L136 34 V82 C136 116 110 138 80 148 C50 138 24 116 24 82 V34 Z" id="colortone-brand-fill" fill="${fillHex}" stroke="rgba(255,255,255,0.25)" stroke-width="4" />`;
    }
    return `
      <svg viewBox="0 0 160 160" class="w-40 h-40 drop-shadow-xl">
        ${shapeEl}
        <text x="80" y="92" text-anchor="middle" font-size="44" font-weight="900" fill="#ffffff" style="filter: drop-shadow(0 2px 4px rgba(0,0,0,0.3));">${this.escapeHtml(q.glyph || '★')}</text>
      </svg>
    `;
  },

  renderPlayView() {
    const q = this.getCurrentQuestion();
    if (!q) return this.renderHomeView();

    const isMp = this.state.playMode === 'mp';
    const isReveal = this.state.phase === 'reveal';
    const liveHex = this.hsbToHex(this.state.guessH, this.state.guessS, this.state.guessB);
    const s0 = this.hsbToHex(this.state.guessH, 0, this.state.guessB);
    const s100 = this.hsbToHex(this.state.guessH, 100, this.state.guessB);
    const b100 = this.hsbToHex(this.state.guessH, this.state.guessS, 100);

    // Mount live Canvas after DOM paints
    if (q.mode === 'canvas_recolor') {
      requestAnimationFrame(() => this.mountQuestionCanvas(q));
    }

    const soloLast = (!isMp && isReveal) ? this.state.soloResults[this.state.soloResults.length - 1] : null;
    const myMpSub = isMp ? this.state.roundSubmissions[this.state.myPlayerId] : null;
    const lockedCount = isMp ? Object.keys(this.state.roundSubmissions).length : 0;

    return `
      <div class="space-y-3.5 pb-24 fade-in">
        <!-- Top Round Status Bar -->
        <div class="flex items-center justify-between pt-0.5">
          <div class="flex items-center gap-2">
            <button
              onclick="${isMp ? 'ColorToneModule.disconnectRoom(true)' : 'ColorToneModule.state.currentView=\'home\'; ColorToneModule.renderView()'}"
              class="w-8 h-8 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-500 tap-scale"
              title="離開"
            >
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
            <span class="px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-xs font-black">
              第 ${this.state.roundIndex + 1} / ${this.state.roundQuestions.length} 題
            </span>
          </div>

          ${isMp ? `
            <div class="flex items-center gap-2">
              <span id="colortone-mp-lock-status" class="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                已鎖定 ${lockedCount} / ${this.state.players.length} 人
              </span>
              ${!isReveal ? `
                <span id="colortone-mp-timer" class="px-2.5 py-1 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-black min-w-[44px] text-center">
                  ${this.state.timeLeft}s
                </span>
              ` : ''}
            </div>
          ` : `
            <span class="text-xs font-extrabold text-slate-500 dark:text-slate-400">
              累積 ${this.state.soloResults.reduce((a, b) => a + b.score, 0)} 分
            </span>
          `}
        </div>

        <!-- Question Stage Card -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <!-- Prompt Header -->
          <div class="text-center space-y-1">
            <span class="inline-block px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700/80 text-[10px] font-extrabold text-slate-500 dark:text-slate-300">
              ${this.escapeHtml(q.seriesZh || '')}
            </span>
            <h2 class="text-lg font-black text-slate-900 dark:text-white leading-tight">
              ${this.escapeHtml(q.nameZh)}
            </h2>
            <p class="text-xs font-extrabold text-indigo-600 dark:text-indigo-400">
              🎯 請調出「${this.escapeHtml(q.partZh)}」的顏色
            </p>
            ${q.hintZh ? `<p class="text-[11px] text-slate-400">${this.escapeHtml(q.hintZh)}</p>` : ''}
          </div>

          <!-- Visual Display Box -->
          <div class="relative mx-auto w-full max-w-[260px] h-[210px] rounded-2xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-center overflow-hidden">
            ${q.mode === 'canvas_recolor' ? `
              <canvas id="colortone-canvas" class="max-w-[92%] max-h-[92%] object-contain"></canvas>
              ${!isReveal ? `
                <button
                  id="colortone-recolor-toggle"
                  onclick="ColorToneModule.toggleLiveRecolor()"
                  class="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-slate-900/75 text-white text-[9px] font-bold backdrop-blur-sm tap-scale"
                >
                  ${this.state.liveRecolorEnabled ? '🎨 區域即時上色：開' : '⬛ 純黑白盲調：開'}
                </button>
              ` : ''}
            ` : q.mode === 'grayscale_img' ? `
              <img
                src="${this.escapeHtml(q.img)}"
                alt="${this.escapeHtml(q.nameZh)}"
                referrerpolicy="no-referrer"
                class="w-full h-full object-contain transition-all duration-700 ${isReveal ? '' : 'grayscale contrast-110'}"
              />
            ` : `
              ${this.renderBrandSvgHTML(q, isReveal ? q.hex : liveHex)}
            `}

            ${isReveal ? `
              <span class="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black shadow">
                ✨ 原圖正解
              </span>
            ` : ''}
          </div>
        </div>

        ${!isReveal ? `
          <!-- HSB Color Mixer Controls -->
          <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3.5">
            <!-- Live Color Preview Bar -->
            <div class="flex items-center gap-3">
              <div
                id="colortone-live-swatch"
                class="w-16 h-12 rounded-2xl border-2 border-white dark:border-slate-700 shadow-md shrink-0 transition-colors duration-75"
                style="background-color: ${liveHex};"
              ></div>
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between">
                  <span class="text-[11px] font-bold text-slate-400">你調出的顏色</span>
                  <span id="colortone-live-hex" class="text-xs font-mono font-black text-slate-800 dark:text-white">${liveHex}</span>
                </div>
                <p class="text-[10px] text-slate-400 mt-0.5">
                  ${this.state.hasLockedGuess ? '🔒 已鎖定答案，等待其他玩家完成...' : '拖動下方 HSB 滑桿微調色相、飽和度與亮度'}
                </p>
              </div>
            </div>

            <!-- H Slider -->
            <div class="space-y-1">
              <div class="flex justify-between text-[11px] font-bold">
                <span class="text-slate-600 dark:text-slate-300">色相 (Hue)</span>
                <span id="colortone-val-h" class="font-mono text-indigo-600 dark:text-indigo-400">${this.state.guessH}°</span>
              </div>
              <input
                type="range" min="0" max="359" value="${this.state.guessH}"
                ${this.state.hasLockedGuess ? 'disabled' : ''}
                oninput="ColorToneModule.handleSliderChange('h', this.value)"
                class="w-full h-4 rounded-full appearance-none cursor-pointer accent-white border border-slate-300/60 dark:border-slate-600"
                style="background: linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000);"
              />
            </div>

            <!-- S Slider -->
            <div class="space-y-1">
              <div class="flex justify-between text-[11px] font-bold">
                <span class="text-slate-600 dark:text-slate-300">飽和度 (Saturation)</span>
                <span id="colortone-val-s" class="font-mono text-indigo-600 dark:text-indigo-400">${this.state.guessS}%</span>
              </div>
              <input
                id="colortone-slider-s"
                type="range" min="0" max="100" value="${this.state.guessS}"
                ${this.state.hasLockedGuess ? 'disabled' : ''}
                oninput="ColorToneModule.handleSliderChange('s', this.value)"
                class="w-full h-4 rounded-full appearance-none cursor-pointer accent-white border border-slate-300/60 dark:border-slate-600"
                style="background: linear-gradient(to right, ${s0}, ${s100});"
              />
            </div>

            <!-- B Slider -->
            <div class="space-y-1">
              <div class="flex justify-between text-[11px] font-bold">
                <span class="text-slate-600 dark:text-slate-300">亮度 (Brightness)</span>
                <span id="colortone-val-b" class="font-mono text-indigo-600 dark:text-indigo-400">${this.state.guessB}%</span>
              </div>
              <input
                id="colortone-slider-b"
                type="range" min="0" max="100" value="${this.state.guessB}"
                ${this.state.hasLockedGuess ? 'disabled' : ''}
                oninput="ColorToneModule.handleSliderChange('b', this.value)"
                class="w-full h-4 rounded-full appearance-none cursor-pointer accent-white border border-slate-300/60 dark:border-slate-600"
                style="background: linear-gradient(to right, #000000, ${b100});"
              />
            </div>

            <!-- Lock / Submit Button -->
            ${isMp ? `
              <button
                onclick="ColorToneModule.lockMpGuess(false)"
                ${this.state.hasLockedGuess ? 'disabled' : ''}
                class="tap-scale w-full py-3.5 rounded-2xl font-black text-sm transition ${
                  this.state.hasLockedGuess
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40'
                    : 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25'
                }"
              >
                ${this.state.hasLockedGuess ? '🔒 已鎖定！等待其他人完成...' : '🔒 鎖定我的顏色'}
              </button>
            ` : `
              <button
                onclick="ColorToneModule.submitSoloGuess()"
                class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-sm shadow-lg shadow-indigo-600/25"
              >
                ✨ 揭曉答案！
              </button>
            `}
          </div>
        ` : `
          <!-- Reveal Comparison Panel -->
          ${!isMp && soloLast ? `
            <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3.5 fade-in">
              <!-- Side-by-side Split Swatch -->
              <div class="grid grid-cols-2 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 h-20 shadow-inner">
                <div class="flex flex-col items-center justify-center p-2 text-center" style="background-color: ${soloLast.guessHex};">
                  <span class="px-2 py-0.5 rounded-full bg-black/45 text-white text-[10px] font-extrabold backdrop-blur-xs">你的調色</span>
                  <span class="text-[11px] font-mono font-black text-white drop-shadow mt-1">${soloLast.guessHex}</span>
                </div>
                <div class="flex flex-col items-center justify-center p-2 text-center" style="background-color: ${soloLast.targetHex};">
                  <span class="px-2 py-0.5 rounded-full bg-black/45 text-white text-[10px] font-extrabold backdrop-blur-xs">原圖正解</span>
                  <span class="text-[11px] font-mono font-black text-white drop-shadow mt-1">${soloLast.targetHex}</span>
                </div>
              </div>

              <div class="text-center space-y-1">
                <div class="text-3xl font-black ${soloLast.score >= 80 ? 'text-emerald-500' : soloLast.score >= 55 ? 'text-amber-500' : 'text-rose-500'}">
                  ${soloLast.score} <span class="text-sm font-bold text-slate-400">/ 100 分</span>
                </div>
                <p class="text-[11px] font-bold text-slate-500 dark:text-slate-300">
                  ${this.escapeHtml(soloLast.feedback)}（ΔE ${soloLast.deltaE}）
                </p>
              </div>

              <button
                onclick="ColorToneModule.nextSoloRound()"
                class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-sm shadow-lg shadow-indigo-600/25"
              >
                ${this.state.roundIndex + 1 >= this.state.roundQuestions.length ? '🏆 查看最終成績單' : '下一題 →'}
              </button>
            </div>
          ` : `
            <!-- Multiplayer Side-by-Side Reveal Board -->
            <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3 fade-in">
              <div class="flex items-center justify-between p-3 rounded-2xl border border-slate-200 dark:border-slate-700" style="background-color: ${q.hex};">
                <span class="px-2.5 py-1 rounded-full bg-black/50 text-white text-xs font-black">🎯 正解色碼</span>
                <span class="px-2.5 py-1 rounded-full bg-black/50 text-white text-xs font-mono font-black">${q.hex}</span>
              </div>

              <div class="space-y-2">
                ${this.renderMpRoundRankingsHTML(q)}
              </div>

              ${this.state.isHost ? `
                <button
                  onclick="ColorToneModule.hostNextMpRound()"
                  class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-sm shadow-lg shadow-indigo-600/25"
                >
                  ${this.state.roundIndex + 1 >= this.state.roundQuestions.length ? '🏆 揭曉總冠軍頒獎台' : '下一題 →'}
                </button>
              ` : `
                <p class="text-center text-xs font-bold text-indigo-500 py-2">⏳ 等待房主進入下一題...</p>
              `}
            </div>
          `}
        `}
      </div>
    `;
  },

  renderMpRoundRankingsHTML(q) {
    const rows = this.state.players.map(p => {
      const sub = this.state.roundSubmissions[p.id];
      return {
        player: p,
        hex: sub ? sub.hex : '#808080',
        score: sub ? (sub.score || 0) : 0,
        feedback: sub ? (sub.feedback || '') : '未作答'
      };
    }).sort((a, b) => b.score - a.score);

    return rows.map((r, idx) => `
      <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="text-xs font-black w-5 text-center">${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}</span>
          <div class="flex rounded-xl overflow-hidden border border-slate-300 dark:border-slate-600 shrink-0 shadow-xs">
            <div class="w-8 h-8" style="background-color: ${r.hex};" title="玩家調色"></div>
            <div class="w-4 h-8" style="background-color: ${q.hex};" title="正解"></div>
          </div>
          <div class="min-w-0">
            <div class="text-xs font-black text-slate-900 dark:text-white truncate">
              ${this.escapeHtml(r.player.name)}
              ${r.player.id === this.state.myPlayerId ? '<span class="text-[9px] text-indigo-500 ml-1">(你)</span>' : ''}
            </div>
            <div class="text-[10px] text-slate-400 truncate">${r.hex} · ${this.escapeHtml(r.feedback)}</div>
          </div>
        </div>
        <div class="text-right shrink-0">
          <div class="text-sm font-black ${r.score >= 80 ? 'text-emerald-500' : r.score >= 55 ? 'text-amber-500' : 'text-rose-500'}">+${r.score}</div>
          <div class="text-[9px] font-bold text-slate-400">總分 ${r.player.totalScore || 0}</div>
        </div>
      </div>
    `).join('');
  },

  // =========================================================================
  // Rendering: Final Results (Solo & Multiplayer Podium)
  // =========================================================================
  renderSoloResultView() {
    const results = this.state.soloResults || [];
    const total = results.reduce((acc, r) => acc + r.score, 0);
    const avg = results.length ? Math.round(total / results.length) : 0;
    const rank = this.getRankMeta(avg);
    const theme = this.getThemeInfo(this.state.selectedTheme);

    return `
      <div class="space-y-4 pb-24 fade-in">
        <!-- Hero Score Card -->
        <div class="p-6 rounded-3xl bg-gradient-to-br ${rank.color} text-white text-center shadow-xl space-y-2">
          <div class="text-4xl">${rank.emoji}</div>
          <div class="inline-block px-3 py-0.5 rounded-full bg-black/20 text-xs font-extrabold">
            ${theme.icon} ${this.escapeHtml(theme.nameZh)}
          </div>
          <div class="text-4xl font-black tracking-tight">
            ${rank.grade} · ${avg} 分
          </div>
          <p class="text-sm font-bold text-white/90">${rank.title}（總分 ${total} / ${results.length * 100}）</p>
        </div>

        <!-- Round Breakdown -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2.5">
          <h3 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">🎨 本局調色對比回顧</h3>
          ${results.map((r, i) => `
            <div class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-2.5">
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="flex rounded-xl overflow-hidden border border-slate-300 dark:border-slate-600 shrink-0">
                  <div class="w-7 h-9" style="background-color: ${r.guessHex};"></div>
                  <div class="w-7 h-9" style="background-color: ${r.targetHex};"></div>
                </div>
                <div class="min-w-0">
                  <div class="text-xs font-black text-slate-900 dark:text-white truncate">${i + 1}. ${this.escapeHtml(r.question.nameZh)}</div>
                  <div class="text-[10px] text-slate-400 truncate">${this.escapeHtml(r.question.partZh)}</div>
                </div>
              </div>
              <span class="text-sm font-black shrink-0 ${r.score >= 80 ? 'text-emerald-500' : r.score >= 55 ? 'text-amber-500' : 'text-rose-500'}">
                ${r.score} 分
              </span>
            </div>
          `).join('')}
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <button
            onclick="ColorToneModule.copySoloShareText()"
            class="tap-scale py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-extrabold text-xs border border-slate-200 dark:border-slate-700"
          >
            📋 複製戰績分享
          </button>
          <button
            onclick="ColorToneModule.startSoloGame()"
            class="tap-scale py-3 rounded-2xl bg-indigo-600 text-white font-extrabold text-xs shadow-md shadow-indigo-600/25"
          >
            🔄 再挑戰一局
          </button>
        </div>

        <button
          onclick="ColorToneModule.state.currentView='home'; ColorToneModule.renderView()"
          class="tap-scale w-full py-2.5 rounded-2xl text-xs font-bold text-slate-400 hover:text-slate-600"
        >
          返回主題選擇
        </button>
      </div>
    `;
  },

  renderMpResultView() {
    const sorted = [...this.state.players].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
    const winner = sorted[0];
    const maxPossible = this.state.roundQuestions.length * 100;

    return `
      <div class="space-y-4 pb-24 fade-in">
        <div class="p-6 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-500 to-rose-500 text-white text-center shadow-xl space-y-2">
          <div class="text-4xl">🏆</div>
          <span class="px-3 py-0.5 rounded-full bg-black/20 text-xs font-extrabold">多人色感 PK 總冠軍</span>
          <h2 class="text-2xl font-black">${winner ? this.escapeHtml(winner.name) : '—'}</h2>
          <p class="text-sm font-bold text-white/90">
            總分 ${winner ? (winner.totalScore || 0) : 0} / ${maxPossible}（平均 ${winner && this.state.roundQuestions.length ? Math.round((winner.totalScore || 0) / this.state.roundQuestions.length) : 0} 分）
          </p>
        </div>

        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2.5">
          <h3 class="text-xs font-extrabold text-slate-700 dark:text-slate-200">🏅 完整排行榜</h3>
          ${sorted.map((p, idx) => {
            const avg = this.state.roundQuestions.length ? Math.round((p.totalScore || 0) / this.state.roundQuestions.length) : 0;
            const rank = this.getRankMeta(avg);
            return `
              <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between">
                <div class="flex items-center gap-2.5">
                  <span class="text-base font-black w-6 text-center">${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}</span>
                  <div>
                    <div class="text-sm font-black text-slate-900 dark:text-white">${this.escapeHtml(p.name)}</div>
                    <div class="text-[10px] font-bold text-slate-400">平均 ${avg} 分 · ${rank.grade} ${rank.title}</div>
                  </div>
                </div>
                <span class="text-base font-black text-indigo-600 dark:text-indigo-400">${p.totalScore || 0}</span>
              </div>
            `;
          }).join('')}
        </div>

        ${this.state.isHost ? `
          <button
            onclick="ColorToneModule.hostBackToLobby()"
            class="tap-scale w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black text-sm shadow-lg shadow-indigo-600/25"
          >
            🔄 回到房間再玩一局（可換主題）
          </button>
        ` : `
          <p class="text-center text-xs font-bold text-indigo-500">⏳ 等待房主返回房間再開一局...</p>
        `}

        <button
          onclick="ColorToneModule.disconnectRoom(true)"
          class="tap-scale w-full py-2.5 rounded-2xl text-xs font-bold text-slate-400"
        >
          離開房間
        </button>
      </div>
    `;
  },

  // =========================================================================
  // Main Render Entry
  // =========================================================================
  render() {
    this.init();

    if (this.state.dataLoading && !this.state.dataLoaded) {
      return `
        <div class="pb-24 pt-14 flex flex-col items-center justify-center space-y-3 text-slate-400 fade-in">
          <div class="w-11 h-11 rounded-full border-4 border-indigo-500/20 border-t-indigo-500 animate-spin"></div>
          <p class="text-xs font-bold">正在載入色感挑戰題庫...</p>
        </div>
      `;
    }

    if (this.state.dataError && !this.state.dataLoaded) {
      return `
        <div class="pb-24 pt-10 fade-in">
          <div class="p-6 rounded-3xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center space-y-3">
            <div class="text-3xl">⚠️</div>
            <p class="text-sm font-bold text-slate-800 dark:text-white">${this.escapeHtml(this.state.dataError)}</p>
            <button onclick="ColorToneModule.loadDataset()" class="px-5 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-bold tap-scale">重新載入</button>
          </div>
        </div>
      `;
    }

    switch (this.state.currentView) {
      case 'solo_play':
      case 'mp_play':
        return this.renderPlayView();
      case 'solo_result':
        return this.renderSoloResultView();
      case 'mp_room':
        return this.renderMpRoomView();
      case 'mp_result':
        return this.renderMpResultView();
      default:
        return this.renderHomeView();
    }
  },

  renderView() {
    const container = document.getElementById('module-content');
    if (!container || !window.App || App.activeTab !== 'colortone') return;
    container.innerHTML = this.render();
    if (window.lucide) lucide.createIcons();
  }
};

window.ColorToneModule = ColorToneModule;
