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
    hasTouchedSlider: false,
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
        const recolor = q.recolor || (Array.isArray(q.r) ? {
          hue: q.r[0],
          hueTol: q.r[1],
          satMin: q.r[2],
          valMin: q.r[3]
        } : null);
        // BOTH Pokémon AND same-origin local HD Anime portraits use full pixel-level canvas_recolor!
        const mode = q.mode || (isBrand ? 'svg_brand' : (recolor ? 'canvas_recolor' : 'grayscale_img'));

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
          brandStyle: q.bs || 'app_tile',
          brandLabel: q.lb || q.n || '',
          brandSub: q.sb || '',
          fixedC1: q.c1 || '#FFFFFF',
          fixedC2: q.c2 || '#1E293B'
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
    const gHsb = this.rgbToHsb(gRgb.r, gRgb.g, gRgb.b);
    const tHsb = this.rgbToHsb(tRgb.r, tRgb.g, tRgb.b);

    // 1. Hue difference (shortest arc on 360° color wheel)
    let dh = Math.abs(gHsb.h - tHsb.h);
    if (dh > 180) dh = 360 - dh;

    // 2. Perceptual Lightness difference (blends CIELAB L* perceptual lightness with HSB Brightness)
    const dLabL = Math.abs(gLab.L - tLab.L);
    const dHsbB = Math.abs(gHsb.b - tHsb.b);
    const dL = 0.65 * dLabL + 0.35 * dHsbB;

    // 3. Saturation difference (0..100)
    const dS = Math.abs(gHsb.s - tHsb.s);

    // Intuitive Weighting: Hue 50% > Brightness 30% > Saturation 20%
    // (Gracefully shifts Hue weight to Brightness/Saturation if the target color itself is nearly gray/white)
    const chromaFactor = Math.max(0.25, Math.min(1.0, (tHsb.s - 5) / 20));
    const wH = Math.round(50 * chromaFactor);
    const rem = 100 - wH;
    const wL = Math.round(rem * 0.60);
    const wS = 100 - wH - wL;

    // Smooth accuracy curves (0..1)
    const accH = Math.exp(-Math.pow(dh / 37, 1.65));
    const accL = Math.exp(-Math.pow(dL / 26, 1.55));
    const accS = Math.exp(-Math.pow(dS / 46, 1.50));

    const pH = Math.round(wH * accH);
    const pL = Math.round(wL * accL);
    const pS = Math.round(wS * accS);
    let score = Math.max(0, Math.min(100, pH + pL + pS));

    // Prevent completely wrong color family (e.g. blue guessed for red) from scoring too high
    if (chromaFactor > 0.7 && dh > 75) {
      const wrongHueScale = Math.max(0.62, 1 - (dh - 75) / 250);
      score = Math.round(score * wrongHueScale);
    }

    const dsSigned = gHsb.s - tHsb.s;
    const dbSigned = gHsb.b - tHsb.b;

    const hNote = dh <= 6 ? '神準' : `差 ${dh}°`;
    const lNote = Math.abs(dbSigned) <= 6 ? '剛好' : (dbSigned > 0 ? `偏亮 +${dbSigned}%` : `偏暗 ${dbSigned}%`);
    const sNote = Math.abs(dsSigned) <= 8 ? '剛好' : (dsSigned > 0 ? `偏鮮豔 +${dsSigned}%` : `偏淡 ${dsSigned}%`);

    return {
      score,
      breakdown: {
        h: { pts: pH, max: wH, note: hNote },
        l: { pts: pL, max: wL, note: lNote },
        s: { pts: pS, max: wS, note: sNote }
      },
      feedback: `色相 ${pH}/${wH}（${hNote}）· 亮度 ${pL}/${wL}（${lNote}）· 飽和度 ${pS}/${wS}（${sNote}）`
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
  // Full-HD Ink-Preserving Tone-LUT Canvas Engine (Inspired by Childhood Palette)
  // - Keeps ALL non-target regions in 100% authentic full color
  // - Preserves black comic ink outlines & shadows inside the cut-out region
  // - Renders crisp diagonal purple-white stripes (#8E59F0 / #FFFFFF) before picking
  // - Uses 256-entry tone-curve LUT anchored at baseLuma for studio-grade live fill
  // =========================================================================
  mountQuestionCanvas(q, forceTargetCanvasId = null, forceOverrideHex = null) {
    if (!q || q.mode !== 'canvas_recolor') return;
    const canvasId = forceTargetCanvasId || 'colortone-canvas';
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const cached = this._canvasCache[q.id];
    if (cached && cached.ready) {
      this.paintRecoloredCanvas(canvas, q, cached, forceOverrideHex);
      return;
    }

    const img = new Image();
    if (/^https?:\/\//i.test(q.img)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      const maxDim = 768;
      const scale = Math.min(maxDim / img.naturalWidth, maxDim / img.naturalHeight, 1);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(img, 0, 0, w, h);

      let imgData;
      try {
        imgData = octx.getImageData(0, 0, w, h);
      } catch (e) {
        console.warn('[ColorTone] Canvas CORS fallback:', e);
        return;
      }

      const data = imgData.data;
      const totalPx = w * h;
      const rawMask = new Uint8Array(totalPx);
      const lumaArr = new Uint8Array(totalPx);
      const rule = q.recolor || { hue: 0, hueTol: 25, satMin: 0.2, valMin: 0.2 };
      const targetRgb = this.hexToRgb(q.hex);
      const targetHsb = this.rgbToHsb(targetRgb.r, targetRgb.g, targetRgb.b);
      const isAnime = q.theme === 'anime';

      let lumaSum = 0;
      let lumaCount = 0;

      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const a = data[i + 3];
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        lumaArr[p] = luma;
        if (a < 40) continue;

        // Protect dark comic ink outlines (keep black/charcoal linework 100% intact!)
        if (luma < 52) continue;

        const hsb = this.rgbToHsb(r, g, b);
        let dh = Math.abs(hsb.h - rule.hue);
        if (dh > 180) dh = 360 - dh;
        const sat = hsb.s / 100;
        const val = hsb.b / 100;

        if (isAnime && !(rule.hue >= 8 && rule.hue <= 38 && targetHsb.s <= 48 && targetHsb.b >= 58)) {
          if (hsb.h >= 8 && hsb.h <= 38 && sat <= 0.46 && val >= 0.60) continue;
        }

        if (dh <= (rule.hueTol + 10) && sat >= Math.max(0.09, rule.satMin - 0.04) && val >= Math.max(0.14, rule.valMin - 0.04)) {
          let edge = dh <= rule.hueTol ? 255 : Math.round(255 * (1 - (dh - rule.hueTol) / 10));
          // Feather near dark ink lines (luma 52..82) so outlines stay super sharp without halo!
          if (luma < 82) {
            edge = Math.round(edge * ((luma - 52) / 30));
          }
          rawMask[p] = Math.max(0, Math.min(255, edge));
          if (rawMask[p] > 180) {
            lumaSum += luma;
            lumaCount++;
          }
        }
      }

      // Fast 1-pass 3x3 morphological noise filter to remove stray background speckles (keeps edges crisp!)
      const mask = new Uint8Array(totalPx);
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const p = row + x;
          const m = rawMask[p];
          if (m === 0) continue;
          let neighbors = 0;
          if (rawMask[p - 1] > 80) neighbors++;
          if (rawMask[p + 1] > 80) neighbors++;
          if (rawMask[p - w] > 80) neighbors++;
          if (rawMask[p + w] > 80) neighbors++;
          if (neighbors >= 2) {
            mask[p] = m;
          }
        }
      }

      const baseLuma = lumaCount > 20 ? Math.max(55, Math.min(220, Math.round(lumaSum / lumaCount))) : 145;

      this._canvasCache[q.id] = {
        ready: true,
        w,
        h,
        origData: new Uint8ClampedArray(data),
        mask,
        lumaArr,
        baseLuma
      };

      // Paint any currently mounted canvases for this question
      if (this.getCurrentQuestion()?.id === q.id) {
        const mainC = document.getElementById('colortone-canvas');
        if (mainC) this.paintRecoloredCanvas(mainC, q, this._canvasCache[q.id], null);
        const origC = document.getElementById('colortone-reveal-orig');
        if (origC) this.paintRecoloredCanvas(origC, q, this._canvasCache[q.id], 'ORIGINAL');
        const guessC = document.getElementById('colortone-reveal-guess');
        if (guessC) {
          const gHex = guessC.dataset.guessHex || this.hsbToHex(this.state.guessH, this.state.guessS, this.state.guessB);
          this.paintRecoloredCanvas(guessC, q, this._canvasCache[q.id], gHex);
        }
      }
    };
    img.src = q.img;
  },

  buildToneLut(r, g, b, baseLuma) {
    const lut = new Uint8Array(256 * 3);
    const invDark = 1 / Math.max(1, baseLuma);
    const invLight = 1 / Math.max(1, 255 - baseLuma);
    for (let k = 0; k < 256; k++) {
      let rr, gg, bb;
      if (k <= baseLuma) {
        const f = k * invDark;
        rr = r * f;
        gg = g * f;
        bb = b * f;
      } else {
        const f = (k - baseLuma) * invLight;
        rr = r + (255 - r) * f;
        gg = g + (255 - g) * f;
        bb = b + (255 - b) * f;
      }
      lut[k * 3] = Math.max(0, Math.min(255, Math.round(rr)));
      lut[k * 3 + 1] = Math.max(0, Math.min(255, Math.round(gg)));
      lut[k * 3 + 2] = Math.max(0, Math.min(255, Math.round(bb)));
    }
    return lut;
  },

  paintRecoloredCanvas(canvas, q, cache, forceOverrideHex = null) {
    if (!canvas || !cache || !cache.ready) return;
    if (canvas.width !== cache.w) canvas.width = cache.w;
    if (canvas.height !== cache.h) canvas.height = cache.h;
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(cache.w, cache.h);
    const dst = out.data;
    const src = cache.origData;

    if (forceOverrideHex === 'ORIGINAL' || (forceOverrideHex === null && this.state.phase === 'reveal')) {
      dst.set(src);
      ctx.putImageData(out, 0, 0);
      return;
    }

    const showUserFill = forceOverrideHex
      ? true
      : (this.state.hasTouchedSlider && this.state.liveRecolorEnabled);
    const gRgb = forceOverrideHex
      ? this.hexToRgb(forceOverrideHex)
      : this.hsbToRgb(this.state.guessH, this.state.guessS, this.state.guessB);

    const w = cache.w;
    const lumaArr = cache.lumaArr;
    const baseLuma = cache.baseLuma;
    const shadeLut = showUserFill ? this.buildToneLut(gRgb.r, gRgb.g, gRgb.b, baseLuma) : null;
    // Diagonal purple-and-white stripe cut-out LUTs (preserving shadows & contour depth!)
    const stripePurpleLut = !showUserFill ? this.buildToneLut(158, 126, 245, baseLuma) : null;
    const stripeWhiteLut = !showUserFill ? this.buildToneLut(250, 248, 255, baseLuma) : null;
    const stripePeriod = Math.max(14, Math.round(w / 24));
    const stripeHalf = Math.round(stripePeriod * 0.44);

    for (let i = 0, p = 0; i < src.length; i += 4, p++) {
      const a = src[i + 3];
      dst[i + 3] = a;
      if (a < 10) continue;

      const m = cache.mask[p];
      if (m === 0) {
        dst[i] = src[i];
        dst[i + 1] = src[i + 1];
        dst[i + 2] = src[i + 2];
        continue;
      }

      const alpha = m / 255;
      const k3 = lumaArr[p] * 3;
      let tr, tg, tb;

      if (showUserFill) {
        tr = shadeLut[k3];
        tg = shadeLut[k3 + 1];
        tb = shadeLut[k3 + 2];
      } else {
        // Crisp 45-degree diagonal purple & white stripes with preserved ink shading!
        const x = p % w;
        const y = (p - x) / w;
        const isStripe = ((x + y) % stripePeriod) < stripeHalf;
        const lut = isStripe ? stripePurpleLut : stripeWhiteLut;
        tr = lut[k3];
        tg = lut[k3 + 1];
        tb = lut[k3 + 2];
      }

      if (m === 255) {
        dst[i] = tr;
        dst[i + 1] = tg;
        dst[i + 2] = tb;
      } else {
        dst[i] = src[i] * (1 - alpha) + tr * alpha;
        dst[i + 1] = src[i + 1] * (1 - alpha) + tg * alpha;
        dst[i + 2] = src[i + 2] * (1 - alpha) + tb * alpha;
      }
    }

    ctx.putImageData(out, 0, 0);
  },

  // =========================================================================
  // 2D Saturation × Brightness Square + Vertical Rainbow Hue Bar Interactions
  // =========================================================================
  _activeDragType: null,

  startPickerDrag(type, e) {
    if (this.state.hasLockedGuess || this.state.phase !== 'guessing') return;
    e.preventDefault();
    this._activeDragType = type;
    if (e.currentTarget && e.currentTarget.setPointerCapture) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
    }
    this.updatePickerFromEvent(type, e, e.currentTarget);
  },

  movePickerDrag(type, e) {
    if (this._activeDragType !== type) return;
    if (this.state.hasLockedGuess || this.state.phase !== 'guessing') return;
    e.preventDefault();
    this.updatePickerFromEvent(type, e, e.currentTarget);
  },

  endPickerDrag() {
    this._activeDragType = null;
  },

  updatePickerFromEvent(type, e, el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const cy = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

    if (type === 'sv') {
      this.state.guessS = Math.round((cx / rect.width) * 100);
      this.state.guessB = Math.round((1 - cy / rect.height) * 100);
    } else if (type === 'hue') {
      this.state.guessH = Math.min(359, Math.max(0, Math.round((cy / rect.height) * 359)));
    }

    if (!this.state.hasTouchedSlider) {
      this.state.hasTouchedSlider = true;
      this.state.liveRecolorEnabled = true;
      const btn = document.getElementById('colortone-recolor-toggle');
      if (btn) btn.textContent = '🎨 填色中（點我看斜紋）';
    }
    this.updateLiveColorUI();
  },

  handleSliderChange(channel, val) {
    if (this.state.hasLockedGuess || this.state.phase !== 'guessing') return;
    const num = Number(val);
    if (channel === 'h') this.state.guessH = num;
    else if (channel === 's') this.state.guessS = num;
    else if (channel === 'b') this.state.guessB = num;

    if (!this.state.hasTouchedSlider) {
      this.state.hasTouchedSlider = true;
      this.state.liveRecolorEnabled = true;
      const btn = document.getElementById('colortone-recolor-toggle');
      if (btn) btn.textContent = '🎨 填色中（點我看斜紋）';
    }
    this.updateLiveColorUI();
  },

  updateLiveColorUI() {
    const { guessH: h, guessS: s, guessB: b } = this.state;
    const rgb = this.hsbToRgb(h, s, b);
    const hex = this.rgbToHex(rgb.r, rgb.g, rgb.b);
    const pureHueHex = this.hsbToHex(h, 100, 100);

    const swatch = document.getElementById('colortone-live-swatch');
    if (swatch) swatch.style.backgroundColor = hex;

    const hexLabel = document.getElementById('colortone-live-hex');
    if (hexLabel) hexLabel.textContent = hex;

    const rEl = document.getElementById('colortone-rgb-r');
    const gEl = document.getElementById('colortone-rgb-g');
    const bEl = document.getElementById('colortone-rgb-b');
    if (rEl) rEl.textContent = rgb.r;
    if (gEl) gEl.textContent = rgb.g;
    if (bEl) bEl.textContent = rgb.b;

    const svBox = document.getElementById('colortone-sv-box');
    if (svBox) svBox.style.backgroundColor = pureHueHex;

    const svKnob = document.getElementById('colortone-sv-knob');
    if (svKnob) {
      svKnob.style.left = `${s}%`;
      svKnob.style.top = `${100 - b}%`;
      svKnob.style.backgroundColor = hex;
    }

    const hueKnob = document.getElementById('colortone-hue-knob');
    if (hueKnob) {
      hueKnob.style.top = `${(h / 359) * 100}%`;
      hueKnob.style.backgroundColor = pureHueHex;
    }

    const toggleBtn = document.getElementById('colortone-recolor-toggle');
    if (toggleBtn) {
      toggleBtn.textContent = (this.state.hasTouchedSlider && this.state.liveRecolorEnabled)
        ? '🎨 填色中 · 點我看斜紋'
        : '✂️ 斜紋挖空 · 拖動調色';
    }

    // Update Brand SVG cut-out target elements live
    const showUserFill = this.state.hasTouchedSlider && this.state.liveRecolorEnabled;
    document.querySelectorAll('.ct-brand-target').forEach(el => {
      const patId = el.dataset.patId || 'ct-cutout-pat-main';
      el.setAttribute('fill', showUserFill ? hex : `url(#${patId})`);
      if (showUserFill) {
        el.removeAttribute('stroke-dasharray');
        el.removeAttribute('stroke');
      } else {
        el.setAttribute('stroke', '#6d28d9');
        el.setAttribute('stroke-width', '2.2');
        el.setAttribute('stroke-dasharray', '6 4');
      }
    });

    // Update Canvas pixel recolor on next animation frame
    const q = this.getCurrentQuestion();
    if (q && q.mode === 'canvas_recolor') {
      if (this._rafRecolor) cancelAnimationFrame(this._rafRecolor);
      this._rafRecolor = requestAnimationFrame(() => {
        const canvas = document.getElementById('colortone-canvas');
        const cache = this._canvasCache[q.id];
        if (canvas && cache && cache.ready) {
          this.paintRecoloredCanvas(canvas, q, cache, null);
        }
      });
    }
  },

  toggleLiveRecolor() {
    if (!this.state.hasTouchedSlider) {
      this.state.hasTouchedSlider = true;
      this.state.liveRecolorEnabled = true;
    } else {
      this.state.liveRecolorEnabled = !this.state.liveRecolorEnabled;
    }
    const btn = document.getElementById('colortone-recolor-toggle');
    if (btn) {
      btn.textContent = (this.state.hasTouchedSlider && this.state.liveRecolorEnabled)
        ? '🎨 填色中（點我看斜紋）'
        : '✂️ 斜紋挖空（拖動調色）';
    }
    this.updateLiveColorUI();
  },

  getCurrentQuestion() {
    return this.state.roundQuestions[this.state.roundIndex] || null;
  },

  resetSliderForNewRound() {
    this.state.guessH = 262;
    this.state.guessS = 63;
    this.state.guessB = 94;
    this.state.hasTouchedSlider = false;
    this.state.liveRecolorEnabled = true;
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
    if (window.App) App.scrollToTop(false);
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
      breakdown: evalRes.breakdown,
      feedback: evalRes.feedback
    });

    if ('vibrate' in navigator) navigator.vibrate(evalRes.score >= 80 ? [20, 20, 30] : 20);
    if (window.App && App.sound) App.sound.play(evalRes.score >= 80 ? 'success' : 'reveal');
    this.renderView();
  },

  nextSoloRound() {
    if (this.state.roundIndex + 1 >= this.state.roundQuestions.length) {
      this.state.phase = 'finished';
      this.state.currentView = 'solo_result';
      this.renderView();
      if (window.App) App.scrollToTop(false);
      return;
    }
    this.state.roundIndex++;
    this.state.phase = 'guessing';
    this.resetSliderForNewRound();
    this.renderView();
    if (window.App) App.scrollToTop(false);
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
        if (window.MpRoomHelper) {
          MpRoomHelper.setConnectionState('colortone', 'connected');
          MpRoomHelper.saveActiveRoom('colortone', roomId, isHost);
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

      client.on('reconnect', () => {
        if (window.MpRoomHelper) MpRoomHelper.setConnectionState('colortone', 'reconnecting');
      });

      client.on('close', () => {
        this.state.connected = false;
        if (window.MpRoomHelper) MpRoomHelper.setConnectionState('colortone', this.state.roomId ? 'reconnecting' : 'offline');
      });

      client.on('error', () => {
        if (window.MpRoomHelper) MpRoomHelper.setConnectionState('colortone', 'reconnecting');
        if (!this.state.connected && this.state.brokerIndex < this.BROKERS.length - 1) {
          this.state.brokerIndex++;
          this.connectToRoom(roomId, isHost);
        }
      });

      if (window.MpRoomHelper) {
        MpRoomHelper.registerAutoReconnect('colortone', () => {
          if (this.state.roomId && (!this.state.connected || !this.state.client || !this.state.client.connected)) {
            MpRoomHelper.setConnectionState('colortone', 'reconnecting');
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
    if (returnHome && window.MpRoomHelper) MpRoomHelper.clearActiveRoom('colortone');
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
      }
      if (this.state.isHost && msg.type === 'join' && p.id !== this.state.myPlayerId) {
        if (this.state.currentView === 'mp_room') {
          this.broadcastRoomConfig();
        } else if (this.state.currentView === 'mp_play' || this.state.currentView === 'mp_result') {
          this.publish('rejoin_sync', {
            targetId: p.id,
            currentView: this.state.currentView,
            theme: this.state.selectedTheme,
            totalRounds: this.state.totalRounds,
            roundSeconds: this.state.roundSeconds,
            questionIds: (this.state.roundQuestions || []).map(q => q.id),
            roundIndex: this.state.roundIndex,
            phase: this.state.phase,
            roundEndAt: this.state.roundEndAt || 0,
            players: this.state.players,
            roundSubmissions: this.state.roundSubmissions,
            roundHistory: this.state.roundHistory
          });
        }
      }
      if (!existing) this.renderView();
      return;
    }

    if (channel === 'rejoin_sync') {
      if (msg.targetId && msg.targetId !== this.state.myPlayerId) return;
      if (Array.isArray(msg.questionIds)) {
        this.state.roundQuestions = msg.questionIds.map(id => this.state.questionsById[id]).filter(Boolean);
      }
      if (msg.theme) this.state.selectedTheme = msg.theme;
      if (msg.totalRounds) this.state.totalRounds = msg.totalRounds;
      if (msg.roundSeconds) this.state.roundSeconds = msg.roundSeconds;
      if (Array.isArray(msg.players)) this.state.players = msg.players;
      this.state.roundIndex = msg.roundIndex || 0;
      this.state.phase = msg.phase || 'guessing';
      this.state.roundSubmissions = msg.roundSubmissions || {};
      this.state.roundHistory = msg.roundHistory || [];
      this.state.hasLockedGuess = Boolean(this.state.roundSubmissions[this.state.myPlayerId]);
      this.state.currentView = msg.currentView || 'mp_play';
      if (this.state.currentView === 'mp_play' && this.state.phase === 'guessing' && msg.roundEndAt > Date.now()) {
        this.startRoundCountdown(msg.roundEndAt);
      }
      App.showToast('🔄 已自動回到進行中的色感挑戰！', 'success');
      this.renderView();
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
      if (window.App) App.scrollToTop(false);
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
      if (window.App) App.scrollToTop(false);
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
      if (window.App) App.scrollToTop(false);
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
      const prevRem = this.state.timeLeft;
      this.state.timeLeft = rem;
      if (rem !== prevRem && rem > 0 && rem <= 3 && window.App && App.sound) {
        App.sound.play('tick');
      }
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
      breakdown: evalRes.breakdown,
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
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <h1 class="text-base font-black text-slate-900 dark:text-white tracking-tight">動漫・寶可夢色感挑戰</h1>
            </div>
            <p class="text-[10px] font-semibold text-slate-400">
              高清原彩圖局部挖空・憑記憶還原真實色碼 · 共 ${this.state.questions.length} 題
            </p>
          </div>
        </div>

        ${window.MpRoomHelper ? MpRoomHelper.renderRejoinBanner('colortone', "ColorToneModule.autoJoinRoom('__CODE__')") : ''}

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

        ${window.MpRoomHelper ? MpRoomHelper.renderRoomBar('colortone', this.state.roomId, '色感挑戰') : ''}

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
  // =========================================================================
  // Rendering: 4K Vector Multi-Color Brand Scenes (Selective Cut-Out!)
  // Every non-target brand color stays 100% authentic; ONLY the target region
  // is cut out (checkerboard pattern) and fills live as the player drags HSB.
  // =========================================================================
  renderBrandSvgHTML(q, fillHex, isReveal = false, uid = 'main', forceHex = null) {
    const showFilled = forceHex ? true : (isReveal || (this.state.hasTouchedSlider && this.state.liveRecolorEnabled));
    const patId = `ct-cutout-pat-${uid}`;
    const tFill = forceHex ? forceHex : (isReveal ? q.hex : (showFilled ? fillHex : `url(#${patId})`));
    const tStrokeAttr = (!forceHex && !isReveal && !showFilled)
      ? `data-pat-id="${patId}" stroke="#6d28d9" stroke-width="2.2" stroke-dasharray="6 4"`
      : `data-pat-id="${patId}"`;
    const c1 = q.fixedC1 || '#FFFFFF';
    const c2 = q.fixedC2 || '#1E293B';
    const lb = this.escapeHtml(q.brandLabel || q.nameZh);
    const sb = this.escapeHtml(q.brandSub || '');
    const style = q.brandStyle || 'app_tile';

    const defs = `
      <defs>
        <pattern id="${patId}" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="14" height="14" fill="#ffffff"/>
          <rect width="6.5" height="14" fill="#9b72f5"/>
        </pattern>
      </defs>
    `;

    let body = '';
    if (style === 'seven11') {
      body = `
        <rect x="20" y="24" width="240" height="152" rx="18" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <rect x="20" y="24" width="240" height="32" rx="14" fill="${c1}"/>
        <rect x="20" y="42" width="240" height="16" fill="${c1}"/>
        <rect x="20" y="144" width="240" height="32" rx="14" fill="${c2}"/>
        <rect x="20" y="140" width="240" height="16" fill="${c2}"/>
        <rect class="ct-brand-target" x="20" y="68" width="240" height="62" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="96" y="34" width="88" height="132" rx="14" fill="#ffffff" stroke="#e2e8f0" stroke-width="2"/>
        <text class="ct-brand-target" x="140" y="128" text-anchor="middle" font-size="88" font-weight="900" font-family="Arial Black, sans-serif" fill="${tFill}" ${tStrokeAttr}>7</text>
        <rect x="94" y="88" width="92" height="24" rx="4" fill="#ffffff"/>
        <text x="140" y="106" text-anchor="middle" font-size="18" font-weight="900" letter-spacing="1.5" fill="${c1}">${sb}</text>
      `;
    } else if (style === 'famima') {
      body = `
        <rect x="20" y="26" width="240" height="148" rx="18" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <rect class="ct-brand-target" x="20" y="26" width="240" height="38" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="20" y="138" width="240" height="36" rx="14" fill="${c1}"/>
        <text x="140" y="106" text-anchor="middle" font-size="28" font-weight="900" fill="${c1}">${lb}</text>
        <text x="140" y="128" text-anchor="middle" font-size="13" font-weight="800" fill="#64748b">${sb}</text>
      `;
    } else if (style === 'ikea_blue') {
      body = `
        <rect class="ct-brand-target" x="20" y="36" width="240" height="128" rx="16" fill="${tFill}" ${tStrokeAttr}/>
        <ellipse cx="140" cy="100" rx="102" ry="46" fill="${c1}"/>
        <text x="140" y="117" text-anchor="middle" font-size="52" font-weight="900" letter-spacing="4" font-family="Arial Black, sans-serif" fill="${c2}">IKEA</text>
      `;
    } else if (style === 'ikea_yellow') {
      body = `
        <rect x="20" y="36" width="240" height="128" rx="16" fill="${c1}"/>
        <ellipse class="ct-brand-target" cx="140" cy="100" rx="102" ry="46" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="117" text-anchor="middle" font-size="52" font-weight="900" letter-spacing="4" font-family="Arial Black, sans-serif" fill="${c2}">IKEA</text>
      `;
    } else if (style === 'mcd') {
      body = `
        <rect x="30" y="24" width="220" height="152" rx="24" fill="${c1}"/>
        <path class="ct-brand-target" d="M74 148 C74 72, 102 52, 120 52 C133 52, 140 74, 140 96 C140 74, 147 52, 160 52 C178 52, 206 72, 206 148 L184 148 C184 94, 170 74, 159 74 C150 74, 146 95, 146 138 L134 138 C134 95, 130 74, 121 74 C110 74, 96 94, 96 148 Z" fill="${tFill}" ${tStrokeAttr}/>
      `;
    } else if (style === 'giftbox') {
      body = `
        <rect class="ct-brand-target" x="58" y="54" width="164" height="122" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        <rect class="ct-brand-target" x="48" y="42" width="184" height="32" rx="10" fill="${tFill}" ${tStrokeAttr}/>
        <!-- Real authentic Ribbon & Bow -->
        <rect x="128" y="42" width="24" height="134" fill="${c1}"/>
        <rect x="58" y="102" width="164" height="20" fill="${c1}"/>
        <ellipse cx="118" cy="34" rx="24" ry="12" transform="rotate(-18 118 34)" fill="none" stroke="${c1}" stroke-width="8"/>
        <ellipse cx="162" cy="34" rx="24" ry="12" transform="rotate(18 162 34)" fill="none" stroke="${c1}" stroke-width="8"/>
        <circle cx="140" cy="40" r="10" fill="${c1}"/>
        <rect x="82" y="142" width="116" height="22" rx="6" fill="rgba(255,255,255,0.88)"/>
        <text x="140" y="157" text-anchor="middle" font-size="11" font-weight="900" letter-spacing="1.2" fill="#0f172a">${lb}</text>
      `;
    } else if (style === 'coffee_cup') {
      body = `
        <path d="M92 44 L188 44 L176 178 L104 178 Z" fill="${c2}" stroke="#cbd5e1" stroke-width="3"/>
        <rect x="84" y="30" width="112" height="18" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="2.5"/>
        <rect x="92" y="18" width="96" height="14" rx="5" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="2"/>
        <!-- Real kraft cup sleeve -->
        <path d="M96 82 L184 82 L180 144 L100 144 Z" fill="${c1}"/>
        <!-- Target cut-out circular logo -->
        <circle class="ct-brand-target" cx="140" cy="113" r="28" fill="${tFill}" ${tStrokeAttr}/>
        <circle cx="140" cy="113" r="21" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.9"/>
        <text x="140" y="121" text-anchor="middle" font-size="22" fill="#ffffff">★</text>
      `;
    } else if (style === 'switch') {
      body = `
        <!-- Left Real Neon Blue Joy-Con -->
        <path d="M36 42 H74 V158 H36 C24 158 18 148 18 134 V66 C18 52 24 42 36 42 Z" fill="${c1}"/>
        <circle cx="46" cy="76" r="10" fill="#1e293b"/>
        <circle cx="46" cy="114" r="4" fill="#1e293b"/><circle cx="46" cy="130" r="4" fill="#1e293b"/>
        <circle cx="38" cy="122" r="4" fill="#1e293b"/><circle cx="54" cy="122" r="4" fill="#1e293b"/>
        <!-- Real Matte Black Screen -->
        <rect x="74" y="42" width="132" height="116" fill="${c2}"/>
        <rect x="84" y="52" width="112" height="96" rx="4" fill="#0f172a"/>
        <text x="140" y="106" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="2" fill="#ffffff">SWITCH</text>
        <!-- Right Target Cut-Out Joy-Con -->
        <path class="ct-brand-target" d="M206 42 H244 C256 42 262 52 262 66 V134 C262 148 256 158 244 158 H206 V42 Z" fill="${tFill}" ${tStrokeAttr}/>
        <circle cx="234" cy="120" r="10" fill="#1e293b"/>
        <circle cx="234" cy="72" r="4" fill="#1e293b"/><circle cx="234" cy="88" r="4" fill="#1e293b"/>
        <circle cx="226" cy="80" r="4" fill="#1e293b"/><circle cx="242" cy="80" r="4" fill="#1e293b"/>
      `;
    } else if (style === 'pepsi') {
      body = `
        <clipPath id="pepsi-clip-${uid}"><circle cx="140" cy="100" r="68"/></clipPath>
        <circle cx="140" cy="100" r="72" fill="#ffffff" stroke="#cbd5e1" stroke-width="3"/>
        <g clip-path="url(#pepsi-clip-${uid})">
          <rect x="68" y="28" width="144" height="144" fill="#ffffff"/>
          <path d="M68 28 H212 V94 C180 74 115 112 68 88 Z" fill="${c1}"/>
          <path class="ct-brand-target" d="M68 118 C115 138 175 100 212 114 V174 H68 Z" fill="${tFill}" ${tStrokeAttr}/>
        </g>
      `;
    } else if (style === 'dominos') {
      body = `
        <g transform="rotate(-45 140 100)">
          <rect x="96" y="34" width="88" height="64" rx="12" fill="${c1}"/>
          <circle cx="140" cy="66" r="10" fill="#ffffff"/>
          <rect class="ct-brand-target" x="96" y="102" width="88" height="64" rx="12" fill="${tFill}" ${tStrokeAttr}/>
          <circle cx="122" cy="122" r="9" fill="#ffffff"/>
          <circle cx="158" cy="146" r="9" fill="#ffffff"/>
        </g>
      `;
    } else if (style === 'split_word') {
      body = `
        <rect x="20" y="42" width="240" height="116" rx="22" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <text x="86" y="114" text-anchor="middle" font-size="40" font-weight="900" font-family="Arial Black, sans-serif" fill="${c1}">${lb}</text>
        <rect class="ct-brand-target" x="142" y="66" width="102" height="68" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        <text x="193" y="112" text-anchor="middle" font-size="32" font-weight="900" font-family="Arial Black, sans-serif" fill="#ffffff">${sb}</text>
      `;
    } else if (style === 'split_word_left') {
      body = `
        <rect x="20" y="42" width="240" height="116" rx="22" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <rect class="ct-brand-target" x="38" y="66" width="110" height="68" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        <text x="93" y="113" text-anchor="middle" font-size="38" font-weight="900" font-family="Arial Black, sans-serif" fill="#ffffff">${lb}</text>
        <text x="196" y="114" text-anchor="middle" font-size="44" font-weight="900" font-family="Arial Black, sans-serif" fill="${c1}">${sb}</text>
      `;
    } else if (style === 'thsr') {
      body = `
        <!-- Real sleek white bullet train nose + dark glass -->
        <rect x="18" y="152" width="244" height="10" rx="5" fill="#94a3b8"/>
        <path d="M28 148 H248 C248 118 228 74 176 58 L46 58 C34 58 28 66 28 78 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="3"/>
        <path d="M162 66 C194 74 214 90 226 108 H172 L152 66 Z" fill="${c1}"/>
        <rect x="52" y="76" width="84" height="24" rx="6" fill="${c1}"/>
        <!-- Target cut-out THSR Orange aerodynamic stripe -->
        <path class="ct-brand-target" d="M28 114 H238 L244 134 H28 Z" fill="${tFill}" ${tStrokeAttr}/>
        <text x="86" y="130" text-anchor="middle" font-size="13" font-weight="900" fill="#ffffff">${lb}</text>
      `;
    } else if (style === 'signboard') {
      body = `
        <rect class="ct-brand-target" x="26" y="30" width="228" height="140" rx="20" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="38" y="42" width="204" height="116" rx="14" fill="none" stroke="${c1}" stroke-width="5"/>
        <text x="140" y="114" text-anchor="middle" font-size="50" font-weight="900" fill="${c1}">${lb}</text>
        <text x="140" y="142" text-anchor="middle" font-size="13" font-weight="800" fill="${c1}">${sb}</text>
      `;
    } else if (style === 'artdeco') {
      body = `
        <rect class="ct-brand-target" x="26" y="28" width="228" height="144" rx="18" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="38" y="40" width="204" height="120" rx="10" fill="none" stroke="${c1}" stroke-width="4"/>
        <rect x="46" y="48" width="188" height="104" rx="6" fill="none" stroke="${c1}" stroke-width="1.5" stroke-dasharray="4 3"/>
        <text x="140" y="106" text-anchor="middle" font-size="34" font-weight="900" letter-spacing="4" fill="${c1}">${lb}</text>
        <text x="140" y="134" text-anchor="middle" font-size="13" font-weight="800" letter-spacing="2" fill="${c2}">${sb}</text>
      `;
    } else if (style === 'mrt') {
      body = `
        <rect x="20" y="26" width="240" height="148" rx="18" fill="${c1}"/>
        <rect x="20" y="26" width="240" height="44" rx="14" fill="#0f172a"/>
        <text x="140" y="54" text-anchor="middle" font-size="14" font-weight="800" letter-spacing="2" fill="#94a3b8">TAIPEI METRO 台北捷運</text>
        <!-- Target cut-out line color bar & station code badge -->
        <rect class="ct-brand-target" x="34" y="88" width="64" height="58" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        <text x="66" y="128" text-anchor="middle" font-size="30" font-weight="900" fill="#ffffff">${lb}</text>
        <text x="180" y="114" text-anchor="middle" font-size="22" font-weight="900" fill="#ffffff">${sb}</text>
        <rect class="ct-brand-target" x="114" y="130" width="132" height="16" rx="8" fill="${tFill}" ${tStrokeAttr}/>
      `;
    } else if (style === 'ferrari') {
      body = `
        <rect class="ct-brand-target" x="26" y="26" width="228" height="148" rx="24" fill="${tFill}" ${tStrokeAttr}/>
        <!-- Real Ferrari Scuderia Yellow Shield + Italian Tricolor -->
        <path d="M104 42 H176 V112 C176 138 140 156 140 156 C140 156 104 138 104 112 Z" fill="${c1}" stroke="#111827" stroke-width="3.5"/>
        <rect x="106" y="44" width="23" height="12" fill="#009246"/>
        <rect x="129" y="44" width="22" height="12" fill="#ffffff"/>
        <rect x="151" y="44" width="23" height="12" fill="#ce2b37"/>
        <text x="140" y="116" text-anchor="middle" font-size="34" font-weight="900" fill="#111827">SF</text>
      `;
    } else if (style === 'shield_gold') {
      body = `
        <path d="M140 18 L216 42 V108 C216 148 182 174 140 186 C98 174 64 148 64 108 V42 Z" fill="${c1}"/>
        <path class="ct-brand-target" d="M140 30 L204 50 V106 C204 140 175 162 140 172 C105 162 76 140 76 106 V50 Z" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="118" text-anchor="middle" font-size="42" font-weight="900" fill="${c1}">${lb}</text>
      `;
    } else if (style === 'spotify') {
      body = `
        <rect x="26" y="22" width="228" height="156" rx="24" fill="${c1}"/>
        <circle class="ct-brand-target" cx="140" cy="100" r="58" fill="${tFill}" ${tStrokeAttr}/>
        <path d="M106 84 C132 74 158 76 178 88" fill="none" stroke="${c1}" stroke-width="9" stroke-linecap="round"/>
        <path d="M112 104 C134 96 155 98 172 108" fill="none" stroke="${c1}" stroke-width="8" stroke-linecap="round"/>
        <path d="M118 122 C136 116 152 118 164 126" fill="none" stroke="${c1}" stroke-width="7" stroke-linecap="round"/>
      `;
    } else if (style === 'yt_player') {
      body = `
        <rect x="20" y="24" width="240" height="152" rx="20" fill="${c2}"/>
        <rect x="34" y="150" width="212" height="6" rx="3" fill="#334155"/>
        <rect x="34" y="150" width="90" height="6" rx="3" fill="#94a3b8"/>
        <rect class="ct-brand-target" x="78" y="48" width="124" height="84" rx="22" fill="${tFill}" ${tStrokeAttr}/>
        <polygon points="126,72 126,108 160,90" fill="#ffffff"/>
      `;
    } else if (style === 'app_bubble') {
      body = `
        <rect class="ct-brand-target" x="62" y="22" width="156" height="156" rx="36" fill="${tFill}" ${tStrokeAttr}/>
        <ellipse cx="140" cy="96" rx="54" ry="42" fill="#ffffff"/>
        <polygon points="126,134 150,134 134,152" fill="#ffffff"/>
        <text x="140" y="106" text-anchor="middle" font-size="28" font-weight="900" fill="#0f172a">${lb}</text>
      `;
    } else if (style === 'soda_can') {
      body = `
        <rect x="88" y="22" width="104" height="14" rx="6" fill="#cbd5e1"/>
        <rect x="94" y="168" width="92" height="12" rx="5" fill="#94a3b8"/>
        <rect class="ct-brand-target" x="84" y="34" width="112" height="136" rx="12" fill="${tFill}" ${tStrokeAttr}/>
        <path d="M84 114 C118 96 162 126 196 104" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round"/>
        <text x="140" y="92" text-anchor="middle" font-size="18" font-weight="900" font-style="italic" fill="#ffffff">${lb}</text>
      `;
    } else if (style === 'shop_bag') {
      body = `
        <path d="M108 58 C108 32 172 32 172 58" fill="none" stroke="#cbd5e1" stroke-width="8" stroke-linecap="round"/>
        <rect class="ct-brand-target" x="68" y="54" width="144" height="124" rx="18" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="128" text-anchor="middle" font-size="${lb.length > 2 ? '32' : '54'}" font-weight="900" fill="#ffffff">${lb}</text>
        <text x="140" y="156" text-anchor="middle" font-size="13" font-weight="800" fill="rgba(255,255,255,0.9)">${sb}</text>
      `;
    } else if (style === 'postbox') {
      body = `
        <!-- Real neighboring Red Express Postbox on right for unmistakable Taiwan context -->
        <rect x="166" y="44" width="70" height="132" rx="12" fill="${c2}"/>
        <rect x="178" y="64" width="46" height="12" rx="4" fill="#1e293b"/>
        <text x="201" y="114" text-anchor="middle" font-size="14" font-weight="900" fill="#ffffff">限時</text>
        <!-- Target cut-out Green Regular Postbox on left -->
        <rect class="ct-brand-target" x="44" y="36" width="104" height="140" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="64" y="58" width="64" height="14" rx="4" fill="#1e293b"/>
        <circle cx="96" cy="118" r="24" fill="none" stroke="#ffffff" stroke-width="3.5"/>
        <text x="96" y="127" text-anchor="middle" font-size="24" font-weight="900" fill="#ffffff">${lb}</text>
      `;
    } else if (style === 'two_stripe') {
      body = `
        <rect x="20" y="30" width="240" height="140" rx="20" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <rect class="ct-brand-target" x="20" y="30" width="240" height="92" rx="16" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="20" y="132" width="240" height="38" rx="14" fill="${c1}"/>
        <text x="140" y="90" text-anchor="middle" font-size="34" font-weight="900" fill="#ffffff">${lb}</text>
        <text x="140" y="156" text-anchor="middle" font-size="14" font-weight="900" fill="#ffffff">${sb}</text>
      `;
    } else if (style === 'costco') {
      body = `
        <rect x="20" y="34" width="240" height="132" rx="18" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <rect class="ct-brand-target" x="34" y="54" width="212" height="52" rx="10" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="92" text-anchor="middle" font-size="36" font-weight="900" font-style="italic" fill="#ffffff">${lb}</text>
        <rect x="44" y="114" width="192" height="8" rx="4" fill="${c1}"/>
        <rect x="44" y="128" width="192" height="8" rx="4" fill="${c1}"/>
        <text x="140" y="154" text-anchor="middle" font-size="13" font-weight="900" letter-spacing="3" fill="${c1}">${sb}</text>
      `;
    } else if (style === 'lego') {
      body = `
        <rect x="70" y="24" width="32" height="14" rx="4" fill="#cbd5e1"/>
        <rect x="124" y="24" width="32" height="14" rx="4" fill="#cbd5e1"/>
        <rect x="178" y="24" width="32" height="14" rx="4" fill="#cbd5e1"/>
        <rect class="ct-brand-target" x="56" y="36" width="168" height="140" rx="16" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="120" text-anchor="middle" font-size="42" font-weight="900" font-style="italic" fill="#ffffff" stroke="${c1}" stroke-width="3">LEGO</text>
      `;
    } else if (style === 'kfc') {
      body = `
        <rect x="52" y="24" width="176" height="152" rx="18" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
        <rect class="ct-brand-target" x="62" y="26" width="36" height="148" rx="6" fill="${tFill}" ${tStrokeAttr}/>
        <rect class="ct-brand-target" x="182" y="26" width="36" height="148" rx="6" fill="${tFill}" ${tStrokeAttr}/>
        <circle cx="140" cy="86" r="32" fill="#111827"/>
        <text x="140" y="96" text-anchor="middle" font-size="24" font-weight="900" fill="#ffffff">🍗</text>
        <text x="140" y="152" text-anchor="middle" font-size="30" font-weight="900" font-style="italic" fill="#111827">KFC</text>
      `;
    } else if (style === 'dark_letter') {
      body = `
        <rect x="56" y="22" width="168" height="156" rx="28" fill="${c1}"/>
        <path class="ct-brand-target" d="M100 150 V50 H122 L158 118 V50 H180 V150 H158 L122 82 V150 Z" fill="${tFill}" ${tStrokeAttr}/>
      `;
    } else if (style === 'ig_cam') {
      body = `
        <rect x="52" y="22" width="176" height="156" rx="34" fill="${c1}"/>
        <rect class="ct-brand-target" x="66" y="36" width="148" height="128" rx="28" fill="${tFill}" ${tStrokeAttr}/>
        <rect x="86" y="54" width="108" height="92" rx="24" fill="none" stroke="#ffffff" stroke-width="7"/>
        <circle cx="140" cy="100" r="24" fill="none" stroke="#ffffff" stroke-width="7"/>
        <circle cx="174" cy="70" r="6" fill="#ffffff"/>
      `;
    } else if (style === 'circle_badge') {
      body = `
        <rect x="26" y="22" width="228" height="156" rx="24" fill="${c2}"/>
        <circle class="ct-brand-target" cx="140" cy="100" r="58" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="114" text-anchor="middle" font-size="${lb.length > 2 ? '26' : '46'}" font-weight="900" fill="${c1}">${lb}</text>
      `;
    } else if (style === 'square_logo') {
      const lines = lb.split('\n');
      body = `
        <rect x="26" y="22" width="228" height="156" rx="24" fill="${c2}"/>
        <rect class="ct-brand-target" x="72" y="32" width="136" height="136" rx="14" fill="${tFill}" ${tStrokeAttr}/>
        ${lines.length > 1
          ? `<text x="140" y="92" text-anchor="middle" font-size="36" font-weight="900" letter-spacing="2" fill="${c1}">${lines[0]}</text><text x="140" y="138" text-anchor="middle" font-size="36" font-weight="900" letter-spacing="2" fill="${c1}">${lines[1]}</text>`
          : `<text x="140" y="110" text-anchor="middle" font-size="32" font-weight="900" letter-spacing="2" fill="${c1}">${lb}</text>`
        }
      `;
    } else {
      // app_tile / ribbon_badge / shield_card default crisp multi-layer frame
      body = `
        <rect x="26" y="22" width="228" height="156" rx="26" fill="${c2}"/>
        <rect class="ct-brand-target" x="62" y="36" width="156" height="128" rx="28" fill="${tFill}" ${tStrokeAttr}/>
        <text x="140" y="108" text-anchor="middle" font-size="${lb.length > 5 ? '24' : lb.length > 2 ? '32' : '46'}" font-weight="900" fill="${c1}">${lb}</text>
        ${sb ? `<text x="140" y="140" text-anchor="middle" font-size="12" font-weight="800" opacity="0.85" fill="${c1}">${sb}</text>` : ''}
      `;
    }

    return `
      <svg viewBox="0 0 280 200" class="w-full h-full max-w-[280px] max-h-[200px] drop-shadow-md">
        ${defs}
        ${body}
      </svg>
    `;
  },

  getStageSkyColor(q) {
    if (!q) return '#fde68a';
    if (q.theme === 'anime') return '#99f6e4';
    if (q.theme === 'brands') return '#ddd6fe';
    return '#fde68a';
  },

  renderPlayView() {
    const q = this.getCurrentQuestion();
    if (!q) return this.renderHomeView();

    const isMp = this.state.playMode === 'mp';
    const isReveal = this.state.phase === 'reveal';
    const liveRgb = this.hsbToRgb(this.state.guessH, this.state.guessS, this.state.guessB);
    const liveHex = this.rgbToHex(liveRgb.r, liveRgb.g, liveRgb.b);
    const pureHueHex = this.hsbToHex(this.state.guessH, 100, 100);
    const skyBg = this.getStageSkyColor(q);

    const soloLast = (!isMp && isReveal) ? this.state.soloResults[this.state.soloResults.length - 1] : null;
    const myMpSub = isMp ? this.state.roundSubmissions[this.state.myPlayerId] : null;
    const lockedCount = isMp ? Object.keys(this.state.roundSubmissions).length : 0;
    const myGuessHexForReveal = !isMp
      ? (soloLast ? soloLast.guessHex : liveHex)
      : (myMpSub ? myMpSub.hex : liveHex);

    // Mount live Canvas (or Side-by-Side Reveal Canvases) after DOM paints
    if (q.mode === 'canvas_recolor') {
      requestAnimationFrame(() => {
        if (isReveal) {
          this.mountQuestionCanvas(q, 'colortone-reveal-orig', 'ORIGINAL');
          this.mountQuestionCanvas(q, 'colortone-reveal-guess', myGuessHexForReveal);
        } else {
          this.mountQuestionCanvas(q, 'colortone-canvas', null);
        }
      });
    }

    return `
      <div class="space-y-3 pb-24 fade-in overflow-x-hidden">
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
              平均 ${this.state.soloResults.length ? Math.round(this.state.soloResults.reduce((a, b) => a + b.score, 0) / this.state.soloResults.length) : 0} 分
            </span>
          `}
        </div>

        ${!isReveal ? `
          <!-- Childhood-Palette Inspired Framed White Art Card over Comic Sunburst -->
          <div
            class="relative rounded-3xl border-[2.5px] border-[#25243b] shadow-[4px_5px_0_#25243b] p-3 overflow-hidden"
            style="background: repeating-conic-gradient(from 5deg at 50% 45%, rgba(255,255,255,0.34) 0deg 12deg, transparent 12deg 24deg), ${skyBg};"
          >
            <!-- Subtle Comic Sparkles -->
            <svg class="pointer-events-none absolute inset-0 w-full h-full opacity-90" viewBox="0 0 360 280" preserveAspectRatio="none">
              <path d="M22 46 L26 56 L36 60 L26 64 L22 74 L18 64 L8 60 L18 56 Z" fill="#fef08a" stroke="#25243b" stroke-width="2"/>
              <path d="M336 34 L340 46 L352 50 L340 54 L336 66 L332 54 L320 50 L332 46 Z" fill="#ffffff" stroke="#25243b" stroke-width="2"/>
              <path d="M26 206 L29 214 L37 217 L29 220 L26 228 L23 220 L15 217 L23 214 Z" fill="#ffffff" stroke="#25243b" stroke-width="2"/>
              <circle cx="334" cy="210" r="6" fill="#f472b6" stroke="#25243b" stroke-width="2"/>
            </svg>

            <!-- Pure White Crisp Art Frame (Zero UI Overlays on Artwork!) -->
            <div class="relative mx-auto w-full max-w-[296px] h-[238px] rounded-2xl bg-white border-[2.5px] border-[#25243b] shadow-[3px_4px_0_#25243b] flex items-center justify-center overflow-hidden p-2">
              ${q.mode === 'canvas_recolor' ? `
                <canvas id="colortone-canvas" class="max-w-full max-h-full object-contain"></canvas>
              ` : `
                ${this.renderBrandSvgHTML(q, liveHex, false, 'main')}
              `}
            </div>

            <!-- Clean Bottom Strip Outside Art Box -->
            <div class="relative mt-2.5 flex items-center justify-between gap-2 px-1">
              <span class="px-2.5 py-0.5 rounded-full bg-white/95 border-[1.5px] border-[#25243b] text-[10px] font-black text-[#25243b] shadow-[1px_2px_0_#25243b] truncate max-w-[54%]">
                ${this.escapeHtml(q.seriesZh || '')}
              </span>
              <button
                id="colortone-recolor-toggle"
                onclick="ColorToneModule.toggleLiveRecolor()"
                class="px-2.5 py-0.5 rounded-full bg-[#25243b] text-white text-[10px] font-black tap-scale shadow-[1px_2px_0_rgba(0,0,0,0.25)] shrink-0"
              >
                ${(this.state.hasTouchedSlider && this.state.liveRecolorEnabled) ? '🎨 填色中 · 點我看斜紋' : '✂️ 斜紋挖空 · 拖動調色'}
              </button>
            </div>
          </div>

          <!-- Interactive 2D SV Color Square + Rainbow Hue Bar Picker Card -->
          <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/95 border-[2.5px] border-[#25243b] dark:border-slate-600 shadow-[4px_5px_0_#25243b] dark:shadow-lg space-y-3">
            <!-- Prompt Headline (Yellow Highlighter Underline like Childhood Palette!) -->
            <div class="space-y-0.5">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-base font-black text-slate-900 dark:text-white leading-snug">
                  <span class="px-1 rounded bg-amber-300/80 dark:bg-amber-400/30 text-slate-900 dark:text-amber-200">${this.escapeHtml(q.partZh)}</span>是什麼顏色？
                </h2>
                <span class="text-[11px] font-extrabold text-slate-400 shrink-0">
                  ${this.escapeHtml(q.nameZh)}
                </span>
              </div>
              <p class="text-[11px] text-slate-400">
                ${this.state.hasLockedGuess ? '🔒 已鎖定答案，等待其他玩家完成...' : '憑記憶替斜紋區域上色，送出後揭曉原圖比對！'}
              </p>
            </div>

            <!-- 2D Saturation/Brightness Square + Vertical Hue Bar -->
            <div class="flex items-stretch gap-3 pr-1 select-none">
              <!-- 2D SV Square -->
              <div
                id="colortone-sv-box"
                onpointerdown="ColorToneModule.startPickerDrag('sv', event)"
                onpointermove="ColorToneModule.movePickerDrag('sv', event)"
                onpointerup="ColorToneModule.endPickerDrag()"
                onpointercancel="ColorToneModule.endPickerDrag()"
                class="relative flex-1 h-[168px] rounded-2xl border-2 border-[#25243b] overflow-hidden cursor-crosshair touch-none shadow-inner"
                style="background-color: ${pureHueHex}; background-image: linear-gradient(0deg, #000000, transparent), linear-gradient(90deg, #ffffff, transparent);"
              >
                <div
                  id="colortone-sv-knob"
                  class="pointer-events-none absolute w-6 h-6 -ml-3 -mt-3 rounded-full border-[3px] border-white ring-2 ring-[#25243b] shadow-md"
                  style="left: ${this.state.guessS}%; top: ${100 - this.state.guessB}%; background-color: ${liveHex};"
                ></div>
              </div>

              <!-- Vertical Hue Rainbow Bar -->
              <div
                id="colortone-hue-bar"
                onpointerdown="ColorToneModule.startPickerDrag('hue', event)"
                onpointermove="ColorToneModule.movePickerDrag('hue', event)"
                onpointerup="ColorToneModule.endPickerDrag()"
                onpointercancel="ColorToneModule.endPickerDrag()"
                class="relative w-8 h-[168px] rounded-full border-2 border-[#25243b] cursor-ns-resize touch-none shrink-0"
                style="background: linear-gradient(to bottom, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%);"
              >
                <div
                  id="colortone-hue-knob"
                  class="pointer-events-none absolute left-1/2 -translate-x-1/2 -mt-2 w-10 h-4 rounded-full border-[2.5px] border-white ring-2 ring-[#25243b] shadow-md"
                  style="top: ${(this.state.guessH / 359) * 100}%; background-color: ${pureHueHex};"
                ></div>
              </div>
            </div>

            <!-- Live Color Swatch + HEX + R / G / B Readouts -->
            <div class="flex items-center gap-2">
              <div
                id="colortone-live-swatch"
                class="w-11 h-11 rounded-xl border-2 border-[#25243b] shrink-0 shadow-xs"
                style="background-color: ${liveHex};"
              ></div>
              <div class="flex-1 grid grid-cols-5 gap-1.5 text-center">
                <div class="col-span-2 px-1.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700">
                  <div class="text-[8px] font-bold text-slate-400">HEX</div>
                  <div id="colortone-live-hex" class="text-[10px] font-mono font-black text-slate-800 dark:text-white">${liveHex}</div>
                </div>
                <div class="px-1 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700">
                  <div class="text-[8px] font-extrabold text-rose-500">R</div>
                  <div id="colortone-rgb-r" class="text-[11px] font-mono font-black text-slate-800 dark:text-white">${liveRgb.r}</div>
                </div>
                <div class="px-1 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700">
                  <div class="text-[8px] font-extrabold text-emerald-500">G</div>
                  <div id="colortone-rgb-g" class="text-[11px] font-mono font-black text-slate-800 dark:text-white">${liveRgb.g}</div>
                </div>
                <div class="px-1 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700">
                  <div class="text-[8px] font-extrabold text-blue-500">B</div>
                  <div id="colortone-rgb-b" class="text-[11px] font-mono font-black text-slate-800 dark:text-white">${liveRgb.b}</div>
                </div>
              </div>
            </div>

            <!-- Neo-Brutalist Yellow Action Button -->
            ${isMp ? `
              <button
                onclick="ColorToneModule.lockMpGuess(false)"
                ${this.state.hasLockedGuess ? 'disabled' : ''}
                class="tap-scale w-full py-3.5 rounded-2xl font-black text-sm border-2 border-[#25243b] shadow-[3px_3px_0_#25243b] transition ${
                  this.state.hasLockedGuess
                    ? 'bg-emerald-400 text-slate-900 opacity-85'
                    : 'bg-[#ffdc52] hover:bg-[#ffd22b] text-[#25243b]'
                }"
              >
                ${this.state.hasLockedGuess ? '🔒 已鎖定！等待其他人完成...' : '鎖定答案 →'}
              </button>
            ` : `
              <button
                onclick="ColorToneModule.submitSoloGuess()"
                class="tap-scale w-full py-3.5 rounded-2xl bg-[#ffdc52] hover:bg-[#ffd22b] text-[#25243b] font-black text-sm border-2 border-[#25243b] shadow-[3px_3px_0_#25243b]"
              >
                送出答案 →
              </button>
            `}
          </div>
        ` : `
          <!-- Side-by-Side Full Artwork Reveal (原圖正解 vs 你的配色!) -->
          <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/95 border-[2.5px] border-[#25243b] dark:border-slate-600 shadow-[4px_5px_0_#25243b] dark:shadow-lg space-y-3.5 fade-in">
            <div class="text-center space-y-1">
              <div class="text-xs font-extrabold text-slate-400">
                ${this.escapeHtml(q.nameZh)} · ${this.escapeHtml(q.partZh)}
              </div>
              ${!isMp && soloLast ? `
                <div class="text-4xl font-black ${soloLast.score >= 80 ? 'text-emerald-500' : soloLast.score >= 55 ? 'text-amber-500' : 'text-rose-500'}">
                  ${soloLast.score} <span class="text-sm font-bold text-slate-400">分</span>
                </div>
              ` : ''}
            </div>

            <!-- Two Crisp Side-by-Side White Framed Artworks -->
            <div class="grid grid-cols-2 gap-2.5">
              <!-- Left: Original Ground Truth -->
              <div class="space-y-1.5">
                <div class="h-[158px] rounded-2xl bg-white border-2 border-[#25243b] shadow-[2px_3px_0_#25243b] flex items-center justify-center overflow-hidden p-2 relative">
                  ${q.mode === 'canvas_recolor' ? `
                    <canvas id="colortone-reveal-orig" class="max-w-full max-h-full object-contain"></canvas>
                  ` : `
                    ${this.renderBrandSvgHTML(q, q.hex, true, 'rev-orig', q.hex)}
                  `}
                </div>
                <div class="flex items-center justify-between px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70">
                  <div class="flex items-center gap-1.5">
                    <span class="w-3.5 h-3.5 rounded-full border border-slate-400 shrink-0" style="background-color: ${q.hex};"></span>
                    <span class="text-[10px] font-black text-slate-700 dark:text-slate-200">原圖</span>
                  </div>
                  <span class="text-[10px] font-mono font-bold text-slate-500">${q.hex}</span>
                </div>
              </div>

              <!-- Right: Your Painted Artwork -->
              <div class="space-y-1.5">
                <div class="h-[158px] rounded-2xl bg-white border-2 border-[#25243b] shadow-[2px_3px_0_#25243b] flex items-center justify-center overflow-hidden p-2 relative">
                  ${q.mode === 'canvas_recolor' ? `
                    <canvas id="colortone-reveal-guess" data-guess-hex="${myGuessHexForReveal}" class="max-w-full max-h-full object-contain"></canvas>
                  ` : `
                    ${this.renderBrandSvgHTML(q, myGuessHexForReveal, false, 'rev-guess', myGuessHexForReveal)}
                  `}
                </div>
                <div class="flex items-center justify-between px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70">
                  <div class="flex items-center gap-1.5">
                    <span class="w-3.5 h-3.5 rounded-full border border-slate-400 shrink-0" style="background-color: ${myGuessHexForReveal};"></span>
                    <span class="text-[10px] font-black text-slate-700 dark:text-slate-200">你的配色</span>
                  </div>
                  <span class="text-[10px] font-mono font-bold text-slate-500">${myGuessHexForReveal}</span>
                </div>
              </div>
            </div>

            ${!isMp && soloLast ? `
              ${soloLast.breakdown ? `
                <div class="grid grid-cols-3 gap-2 text-left">
                  ${[
                    { key: 'h', label: '🎨 色相', bar: 'bg-indigo-500', data: soloLast.breakdown.h },
                    { key: 'l', label: '☀️ 亮度', bar: 'bg-amber-500', data: soloLast.breakdown.l },
                    { key: 's', label: '💧 飽和度', bar: 'bg-teal-500', data: soloLast.breakdown.s }
                  ].map(row => {
                    const pct = row.data.max > 0 ? Math.round((row.data.pts / row.data.max) * 100) : 100;
                    return `
                      <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1">
                        <div class="flex items-center justify-between text-[10px] font-extrabold text-slate-600 dark:text-slate-300">
                          <span>${row.label}</span>
                          <span class="font-mono text-slate-900 dark:text-white">${row.data.pts}/${row.data.max}</span>
                        </div>
                        <div class="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <div class="h-full rounded-full ${row.bar}" style="width: ${pct}%;"></div>
                        </div>
                        <div class="text-[9px] font-bold text-slate-400 truncate">${this.escapeHtml(row.data.note)}</div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}

              <button
                onclick="ColorToneModule.nextSoloRound()"
                class="tap-scale w-full py-3.5 rounded-2xl bg-[#ffdc52] hover:bg-[#ffd22b] text-[#25243b] font-black text-sm border-2 border-[#25243b] shadow-[3px_3px_0_#25243b]"
              >
                ${this.state.roundIndex + 1 >= this.state.roundQuestions.length ? '🏆 查看最終成績單' : '下一題 →'}
              </button>
            ` : `
              <div class="space-y-2">
                ${this.renderMpRoundRankingsHTML(q)}
              </div>

              ${this.state.isHost ? `
                <button
                  onclick="ColorToneModule.hostNextMpRound()"
                  class="tap-scale w-full py-3.5 rounded-2xl bg-[#ffdc52] hover:bg-[#ffd22b] text-[#25243b] font-black text-sm border-2 border-[#25243b] shadow-[3px_3px_0_#25243b]"
                >
                  ${this.state.roundIndex + 1 >= this.state.roundQuestions.length ? '🏆 揭曉總冠軍頒獎台' : '下一題 →'}
                </button>
              ` : `
                <p class="text-center text-xs font-bold text-indigo-500 py-2">⏳ 等待房主進入下一題...</p>
              `}
            `}
          </div>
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
    const viewKey = `${this.state.currentView}|${this.state.phase}|${this.state.roundIndex}`;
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

window.ColorToneModule = ColorToneModule;
