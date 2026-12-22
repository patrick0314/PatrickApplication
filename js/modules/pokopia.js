/**
 * My App - Pokémon Pokopia Furniture & Likes Guide Module (Pokopia 家具屬性圖鑑)
 * Includes Base + Bubbly Basin DLC + Dazzling Decorations DLC + Event content.
 * Features:
 * 1. 依屬性查家具：單選／多屬性交集（AND）或聯集（OR）篩選 + 家具／全道具切換
 * 2. 依家具查屬性：搜尋家具／道具，查看全部屬性、配方、取得方式與喜歡這些屬性的寶可夢
 * 3. 依寶可夢反查：搜尋全 391 隻寶可夢（含 DLC），顯示喜好屬性並自動排序命中最多喜好的高 CP 值家具
 */
const PokopiaModule = {
  id: 'pokopia',
  name: 'Pokopia 家具',
  icon: 'armchair',

  DATA_URL: './js/data/pokopia-data.json',

  FUNC_ZH: {
    Decoration: '裝飾擺設',
    Relaxation: '休憩使用',
    Toy: '互動玩具',
    Light: '照明燈具',
    Road: '道路鋪面',
    Food: '飲食相關',
    Warmth: '保暖加溫',
    Cooling: '降溫清涼',
    Storage: '收納整理',
    Music: '音樂播放'
  },

  DLC_META: {
    base: { label: '本篇', badge: 'bg-slate-100 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300' },
    dlc_basin: { label: '🌊 海底 DLC', badge: 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 border border-cyan-200/70 dark:border-cyan-800/50' },
    dlc_dazzling: { label: '✨ 璀璨 DLC', badge: 'bg-pink-50 dark:bg-pink-950/60 text-pink-600 dark:text-pink-400 border border-pink-200/70 dark:border-pink-800/50' },
    event: { label: '🎉 活動', badge: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200/70 dark:border-amber-800/50' }
  },

  state: {
    activeSubTab: 'by_attr', // 'by_attr' | 'by_item' | 'by_pokemon'

    // Dataset
    dataLoaded: false,
    dataLoading: false,
    dataError: null,
    updatedAt: '',
    attributes: [],
    items: [],
    pokemon: [],
    attrById: {},
    itemById: {},
    pokemonById: {},

    // Tab 1: By Attribute
    selectedAttrs: [],        // array of attribute IDs
    attrMatchMode: 'and',     // 'and' | 'or'
    attrSearch: '',
    attrScope: 'furniture',   // 'furniture' | 'all' | 'dlc'
    attrShowAllTags: false,
    attrItemLimit: 36,
    attrShowLikedPokes: false,

    // Tab 2: By Item
    itemSearch: '',
    itemScope: 'furniture',   // 'furniture' | 'all' | 'dlc'
    itemCatFilter: 'all',
    itemSortBy: 'attrs_desc', // 'attrs_desc' | 'name'
    itemLimit: 36,

    // Tab 3: By Pokémon
    pokeSearch: '',
    pokeDlcFilter: 'all',     // 'all' | 'base' | 'dlc_basin' | 'dlc_dazzling' | 'event'
    pokeLimit: 48,
    selectedPokemonId: null,
    pokeRecScope: 'furniture', // 'furniture' | 'all'
    pokeRecLimit: 30
  },

  _initialized: false,

  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.loadDataset();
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

      const attributes = json.attributes || [];
      const attrById = {};
      attributes.forEach(a => { attrById[a.id] = a; });

      const items = (json.items || []).map(it => {
        const attrNames = (it.attrs || []).map(aid => attrById[aid] ? `${attrById[aid].nameZh} ${attrById[aid].nameEn}` : aid).join(' ');
        return {
          ...it,
          _search: `${it.nameZh} ${it.nameEn} ${it.id} ${it.catZh || ''} ${it.func || ''} ${attrNames}`.toLowerCase()
        };
      });
      const itemById = {};
      items.forEach(it => { itemById[it.id] = it; });

      const pokemon = (json.pokemon || []).map(pk => {
        const attrNames = (pk.attrs || []).map(aid => attrById[aid] ? `${attrById[aid].nameZh} ${attrById[aid].nameEn}` : aid).join(' ');
        return {
          ...pk,
          _search: `${pk.dex || ''} ${pk.nameZh} ${pk.nameEn} ${pk.id} ${attrNames}`.toLowerCase()
        };
      });
      const pokemonById = {};
      pokemon.forEach(pk => { pokemonById[pk.id] = pk; });

      this.state.attributes = attributes;
      this.state.items = items;
      this.state.pokemon = pokemon;
      this.state.attrById = attrById;
      this.state.itemById = itemById;
      this.state.pokemonById = pokemonById;
      this.state.updatedAt = json.updatedAt || '';
      this.state.dataLoaded = true;
    } catch (err) {
      console.error('[Pokopia] Failed to load dataset:', err);
      this.state.dataError = '無法載入 Pokopia 家具資料庫，請確認網路連線後重試';
    } finally {
      this.state.dataLoading = false;
      if (window.App && App.activeTab === 'pokopia') {
        this.renderView();
      }
    }
  },

  // =========================================================================
  // Navigation & State Actions
  // =========================================================================
  switchSubTab(tab) {
    this.state.activeSubTab = tab;
    if (tab !== 'by_pokemon') {
      this.state.selectedPokemonId = null;
    }
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  toggleAttribute(attrId) {
    const idx = this.state.selectedAttrs.indexOf(attrId);
    if (idx >= 0) {
      this.state.selectedAttrs.splice(idx, 1);
    } else {
      this.state.selectedAttrs.push(attrId);
    }
    this.state.attrItemLimit = 36;
    this.state.attrShowLikedPokes = false;
    if ('vibrate' in navigator) navigator.vibrate(10);
    this.renderView();
  },

  jumpToAttribute(attrId) {
    this.closeItemModal();
    this.state.activeSubTab = 'by_attr';
    this.state.selectedAttrs = [attrId];
    this.state.attrSearch = '';
    this.state.attrItemLimit = 36;
    this.state.attrShowLikedPokes = false;
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  clearSelectedAttrs() {
    this.state.selectedAttrs = [];
    this.state.attrItemLimit = 36;
    this.renderView();
  },

  setAttrMatchMode(mode) {
    this.state.attrMatchMode = mode;
    this.state.attrItemLimit = 36;
    this.renderView();
  },

  setAttrScope(scope) {
    this.state.attrScope = scope;
    this.state.attrItemLimit = 36;
    this.renderView();
  },

  toggleShowAllAttrs() {
    this.state.attrShowAllTags = !this.state.attrShowAllTags;
    this.renderView();
  },

  toggleAttrLikedPokes() {
    this.state.attrShowLikedPokes = !this.state.attrShowLikedPokes;
    this.renderView();
  },

  handleAttrSearch(val) {
    this.state.attrSearch = val || '';
    const el = document.getElementById('pokopia-attr-grid');
    if (el) {
      el.innerHTML = this.renderAttributePickerGridHTML();
    } else {
      this.renderView();
    }
  },

  loadMoreAttrItems() {
    this.state.attrItemLimit += 36;
    this.renderView();
  },

  // Tab 2: By Item actions
  handleItemSearch(val) {
    this.state.itemSearch = val || '';
    this.state.itemLimit = 36;
    const wrap = document.getElementById('pokopia-item-results');
    if (wrap) {
      wrap.innerHTML = this.renderItemResultsHTML();
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  clearItemSearch() {
    this.state.itemSearch = '';
    this.state.itemLimit = 36;
    this.renderView();
  },

  setItemScope(scope) {
    this.state.itemScope = scope;
    this.state.itemCatFilter = 'all';
    this.state.itemLimit = 36;
    this.renderView();
  },

  setItemCatFilter(cat) {
    this.state.itemCatFilter = cat;
    this.state.itemLimit = 36;
    this.renderView();
  },

  setItemSortBy(sort) {
    this.state.itemSortBy = sort;
    this.renderView();
  },

  loadMoreItems() {
    this.state.itemLimit += 36;
    this.renderView();
  },

  // Tab 3: By Pokémon actions
  handlePokeSearch(val) {
    this.state.pokeSearch = val || '';
    this.state.pokeLimit = 48;
    const wrap = document.getElementById('pokopia-poke-grid');
    if (wrap) {
      wrap.innerHTML = this.renderPokemonGridHTML();
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  clearPokeSearch() {
    this.state.pokeSearch = '';
    this.state.pokeLimit = 48;
    this.renderView();
  },

  setPokeDlcFilter(dlc) {
    this.state.pokeDlcFilter = dlc;
    this.state.pokeLimit = 48;
    this.renderView();
  },

  loadMorePokemon() {
    this.state.pokeLimit += 48;
    this.renderView();
  },

  openPokemonDetail(pokeId) {
    this.closeItemModal();
    this.state.activeSubTab = 'by_pokemon';
    this.state.selectedPokemonId = pokeId;
    this.state.pokeRecLimit = 30;
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  closePokemonDetail() {
    this.state.selectedPokemonId = null;
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  setPokeRecScope(scope) {
    this.state.pokeRecScope = scope;
    this.state.pokeRecLimit = 30;
    this.renderView();
  },

  loadMorePokeRecs() {
    this.state.pokeRecLimit += 30;
    this.renderView();
  },

  // =========================================================================
  // Query Helpers
  // =========================================================================
  getFilteredAttrItems() {
    const sel = this.state.selectedAttrs;
    if (sel.length === 0) return [];
    const scope = this.state.attrScope;
    const mode = this.state.attrMatchMode;

    const matched = this.state.items.filter(it => {
      if (scope === 'furniture' && !it.isFurniture) return false;
      if (scope === 'dlc' && !it.isNew) return false;
      const attrs = it.attrs || [];
      if (mode === 'and') {
        return sel.every(a => attrs.includes(a));
      }
      return sel.some(a => attrs.includes(a));
    });

    if (mode === 'or' && sel.length > 1) {
      matched.sort((a, b) => {
        const aHits = sel.filter(s => a.attrs.includes(s)).length;
        const bHits = sel.filter(s => b.attrs.includes(s)).length;
        if (bHits !== aHits) return bHits - aHits;
        if (a.isFurniture !== b.isFurniture) return a.isFurniture ? -1 : 1;
        return b.attrs.length - a.attrs.length;
      });
    }
    return matched;
  },

  getPokemonMatchingSelectedAttrs() {
    const sel = this.state.selectedAttrs;
    if (sel.length === 0) return [];
    const mode = this.state.attrMatchMode;

    const list = this.state.pokemon.filter(pk => {
      const attrs = pk.attrs || [];
      if (mode === 'and') return sel.every(a => attrs.includes(a));
      return sel.some(a => attrs.includes(a));
    });
    return list;
  },

  getFilteredItemsForTab2() {
    const q = (this.state.itemSearch || '').trim().toLowerCase();
    const scope = this.state.itemScope;
    const cat = this.state.itemCatFilter;

    let list = this.state.items.filter(it => {
      if (scope === 'furniture' && !it.isFurniture) return false;
      if (scope === 'dlc' && !it.isNew) return false;
      if (cat !== 'all' && it.cat !== cat) return false;
      if (q && !it._search.includes(q)) return false;
      return true;
    });

    if (this.state.itemSortBy === 'name') {
      list = [...list].sort((a, b) => a.nameZh.localeCompare(b.nameZh, 'zh-Hant'));
    } else {
      list = [...list].sort((a, b) => {
        if (b.attrs.length !== a.attrs.length) return b.attrs.length - a.attrs.length;
        return a.nameZh.localeCompare(b.nameZh, 'zh-Hant');
      });
    }
    return list;
  },

  getFilteredPokemonForTab3() {
    const q = (this.state.pokeSearch || '').trim().toLowerCase();
    const dlc = this.state.pokeDlcFilter;

    return this.state.pokemon.filter(pk => {
      if (dlc !== 'all' && pk.dlc !== dlc) return false;
      if (q && !pk._search.includes(q)) return false;
      return true;
    });
  },

  getRecommendedItemsForPokemon(pk) {
    if (!pk || !Array.isArray(pk.attrs) || pk.attrs.length === 0) return [];
    const likeSet = new Set(pk.attrs);
    const scope = this.state.pokeRecScope;

    const scored = [];
    for (const it of this.state.items) {
      if (scope === 'furniture' && !it.isFurniture) continue;
      const hits = [];
      for (const a of it.attrs) {
        if (likeSet.has(a)) hits.push(a);
      }
      if (hits.length > 0) {
        scored.push({ item: it, hits });
      }
    }

    scored.sort((a, b) => {
      if (b.hits.length !== a.hits.length) return b.hits.length - a.hits.length;
      if (a.item.isFurniture !== b.item.isFurniture) return a.item.isFurniture ? -1 : 1;
      if (b.item.attrs.length !== a.item.attrs.length) return b.item.attrs.length - a.item.attrs.length;
      return a.item.nameZh.localeCompare(b.item.nameZh, 'zh-Hant');
    });

    return scored;
  },

  // =========================================================================
  // Item Detail Bottom Sheet Modal
  // =========================================================================
  openItemModal(itemId) {
    const it = this.state.itemById[itemId];
    if (!it) return;

    const existing = document.getElementById('pokopia-item-modal');
    if (existing) existing.remove();

    // Find Pokémon that like the MOST attributes of this item (top 12)
    const itemAttrSet = new Set(it.attrs || []);
    const matchedPokes = [];
    for (const pk of this.state.pokemon) {
      const shared = (pk.attrs || []).filter(a => itemAttrSet.has(a));
      if (shared.length > 0) {
        matchedPokes.push({ pk, count: shared.length });
      }
    }
    matchedPokes.sort((a, b) => b.count - a.count);
    const topPokes = matchedPokes.slice(0, 12);

    const funcLabel = it.func ? (this.FUNC_ZH[it.func] || it.func) : '';

    const modal = document.createElement('div');
    modal.id = 'pokopia-item-modal';
    modal.className = 'fixed inset-0 z-[65] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm fade-in p-0 sm:p-4';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 shadow-2xl overflow-hidden max-h-[86vh] flex flex-col">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-center p-1.5 shrink-0">
              <img src="${this.escapeHtml(it.img)}" alt="${this.escapeHtml(it.nameZh)}" class="w-full h-full object-contain" onerror="this.style.display='none'" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <h3 class="text-base font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(it.nameZh)}</h3>
                ${it.isNew ? `<span class="px-1.5 py-0.5 rounded-md bg-pink-50 dark:bg-pink-950/60 text-pink-600 dark:text-pink-400 text-[9px] font-extrabold">DLC / 新品</span>` : ''}
              </div>
              <p class="text-[11px] font-semibold text-slate-400 truncate">${this.escapeHtml(it.nameEn)}</p>
              <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                <span class="px-2 py-0.5 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[10px] font-bold">
                  ${this.escapeHtml(it.catZh || it.cat)}
                </span>
                ${funcLabel ? `
                  <span class="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                    ✨ ${this.escapeHtml(funcLabel)}
                  </span>
                ` : ''}
              </div>
            </div>
          </div>
          <button onclick="PokopiaModule.closeItemModal()" class="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 tap-scale shrink-0">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <!-- Body -->
        <div class="p-5 space-y-4 overflow-y-auto">
          <!-- Attributes -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                🏷️ 擁有屬性（共 ${it.attrs.length} 種）
              </span>
              <span class="text-[10px] text-slate-400">點選屬性可查同類家具</span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${it.attrs.map(aid => {
                const a = this.state.attrById[aid];
                if (!a) return '';
                return `
                  <button
                    onclick="PokopiaModule.jumpToAttribute('${aid}')"
                    class="tap-scale inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200/80 dark:border-teal-800/60 text-[11px] font-extrabold text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/60 transition"
                  >
                    <span>${a.icon}</span>
                    <span>${this.escapeHtml(a.nameZh)}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          ${it.desc ? `
            <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              ${this.escapeHtml(it.desc)}
            </div>
          ` : ''}

          ${(it.recipe && it.recipe.length > 0) || (it.obtain && it.obtain.length > 0) ? `
            <div class="space-y-2">
              <span class="text-xs font-extrabold text-slate-700 dark:text-slate-200">📦 取得方式與配方</span>
              <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-700/60 space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
                ${(it.recipe && it.recipe.length > 0) ? `
                  <div>
                    <span class="font-extrabold text-amber-600 dark:text-amber-400">配方：</span>
                    <span>${it.recipe.map(r => this.escapeHtml(r)).join(' ／ ')}</span>
                  </div>
                ` : ''}
                ${(it.obtain && it.obtain.length > 0) ? `
                  <div>
                    <span class="font-extrabold text-teal-600 dark:text-teal-400">取得：</span>
                    <span>${it.obtain.map(o => this.escapeHtml(o)).join(' ／ ')}</span>
                  </div>
                ` : ''}
              </div>
            </div>
          ` : ''}

          <!-- Top Matching Pokémon -->
          ${topPokes.length > 0 ? `
            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                  🐾 最喜歡這件道具的寶可夢（共 ${matchedPokes.length} 隻有交集）
                </span>
              </div>
              <div class="grid grid-cols-3 gap-2">
                ${topPokes.map(({ pk, count }) => `
                  <button
                    onclick="PokopiaModule.openPokemonDetail('${pk.id}')"
                    class="tap-scale p-2 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 flex flex-col items-center text-center gap-1 hover:border-teal-400 transition"
                  >
                    <img src="${this.escapeHtml(pk.img)}" alt="${this.escapeHtml(pk.nameZh)}" loading="lazy" class="w-10 h-10 object-contain" />
                    <span class="text-[11px] font-bold text-slate-800 dark:text-slate-100 truncate w-full">${this.escapeHtml(pk.nameZh)}</span>
                    <span class="px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 text-[9px] font-extrabold">
                      命中 ${count} 項
                    </span>
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    modal.onclick = (e) => {
      if (e.target === modal) this.closeItemModal();
    };
    document.body.appendChild(modal);
    if (window.lucide) lucide.createIcons();
  },

  closeItemModal() {
    const modal = document.getElementById('pokopia-item-modal');
    if (modal) modal.remove();
  },

  // =========================================================================
  // Shared Card Renderers
  // =========================================================================
  renderItemCardHTML(it, highlightAttrIds = [], extraBadgeHtml = '') {
    const hlSet = new Set(highlightAttrIds);
    const sortedAttrs = [...(it.attrs || [])].sort((a, b) => (hlSet.has(b) ? 1 : 0) - (hlSet.has(a) ? 1 : 0));

    return `
      <div
        onclick="PokopiaModule.openItemModal('${it.id}')"
        class="tap-scale p-3 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm hover:border-teal-400/70 transition cursor-pointer flex items-start gap-3"
      >
        <div class="w-14 h-14 rounded-2xl bg-slate-100/90 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-center p-1.5 shrink-0 relative">
          <img
            src="${this.escapeHtml(it.img)}"
            alt="${this.escapeHtml(it.nameZh)}"
            loading="lazy"
            class="w-full h-full object-contain"
            onerror="this.style.opacity='0.2'"
          />
          ${it.isNew ? `<span class="absolute -top-1 -right-1 px-1 py-0.2 rounded bg-pink-500 text-white text-[8px] font-black">DLC</span>` : ''}
        </div>

        <div class="flex-1 min-w-0 space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <h4 class="text-xs font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(it.nameZh)}</h4>
                <span class="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/80 text-slate-500 dark:text-slate-300 text-[9px] font-bold shrink-0">
                  ${this.escapeHtml(it.catZh || it.cat)}
                </span>
              </div>
              ${it.nameZh !== it.nameEn ? `<p class="text-[10px] text-slate-400 truncate">${this.escapeHtml(it.nameEn)}</p>` : ''}
            </div>
            ${extraBadgeHtml}
          </div>

          <div class="flex flex-wrap gap-1">
            ${sortedAttrs.map(aid => {
              const a = this.state.attrById[aid];
              if (!a) return '';
              const isHl = hlSet.has(aid);
              return `
                <button
                  onclick="event.stopPropagation(); PokopiaModule.jumpToAttribute('${aid}')"
                  class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg text-[10px] font-bold transition ${
                    isHl
                      ? 'bg-emerald-500 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 hover:bg-teal-50 dark:hover:bg-teal-950/60'
                  }"
                >
                  <span>${a.icon}</span>
                  <span>${this.escapeHtml(a.nameZh)}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  },

  // =========================================================================
  // Tab 1: 依屬性查家具
  // =========================================================================
  renderAttributePickerGridHTML() {
    const q = (this.state.attrSearch || '').trim().toLowerCase();
    const selSet = new Set(this.state.selectedAttrs);

    let list = this.state.attributes.filter(a => {
      if (!q) return true;
      return `${a.nameZh} ${a.nameEn} ${a.id}`.toLowerCase().includes(q);
    });

    const limit = (q || this.state.attrShowAllTags) ? list.length : 18;
    const visible = list.slice(0, limit);
    const hasMore = list.length > limit;

    return `
      <div class="flex flex-wrap gap-1.5">
        ${visible.map(a => {
          const active = selSet.has(a.id);
          return `
            <button
              onclick="PokopiaModule.toggleAttribute('${a.id}')"
              class="tap-scale inline-flex items-center gap-1 px-2.5 py-1.5 rounded-2xl text-[11px] font-bold transition border ${
                active
                  ? 'bg-teal-600 text-white border-teal-600 shadow-sm shadow-teal-600/25'
                  : 'bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700/80 hover:border-teal-400'
              }"
            >
              <span>${a.icon}</span>
              <span>${this.escapeHtml(a.nameZh)}</span>
              <span class="text-[9px] ${active ? 'text-teal-100' : 'text-slate-400'}">${a.itemCount}</span>
            </button>
          `;
        }).join('')}
      </div>

      ${!q ? `
        <button
          onclick="PokopiaModule.toggleShowAllAttrs()"
          class="mt-2.5 w-full py-2 rounded-2xl bg-slate-100/90 dark:bg-slate-800/70 text-[11px] font-extrabold text-teal-600 dark:text-teal-400 tap-scale"
        >
          ${this.state.attrShowAllTags ? '▲ 收合部分屬性' : `▼ 展開全部 ${this.state.attributes.length} 種屬性`}
        </button>
      ` : ''}
    `;
  },

  renderByAttrView() {
    const sel = this.state.selectedAttrs;
    const matchedItems = this.getFilteredAttrItems();
    const visibleItems = matchedItems.slice(0, this.state.attrItemLimit);
    const matchedPokes = sel.length > 0 ? this.getPokemonMatchingSelectedAttrs() : [];

    return `
      <div class="space-y-3.5">
        <!-- Attribute Picker Panel -->
        <div class="p-3.5 rounded-3xl bg-white/95 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-slate-800 dark:text-white">
              🏷️ 選擇家具屬性 <span class="font-normal text-slate-400">(可複選交集)</span>
            </span>
            ${sel.length > 0 ? `
              <button
                onclick="PokopiaModule.clearSelectedAttrs()"
                class="text-[11px] font-extrabold text-rose-500 hover:underline tap-scale"
              >
                清除 (${sel.length})
              </button>
            ` : ''}
          </div>

          <div class="relative">
            <i data-lucide="search" class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="text"
              value="${this.escapeHtml(this.state.attrSearch)}"
              oninput="PokopiaModule.handleAttrSearch(this.value)"
              placeholder="快速篩選屬性（如：可愛、木製、豪華、玻璃...）"
              class="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/25"
            />
          </div>

          <div id="pokopia-attr-grid">
            ${this.renderAttributePickerGridHTML()}
          </div>
        </div>

        ${sel.length === 0 ? `
          <div class="p-7 rounded-3xl bg-white dark:bg-slate-800/80 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
            <div class="text-3xl">🪑</div>
            <p class="text-xs font-extrabold text-slate-700 dark:text-slate-200">請點選上方 1 個或多個屬性</p>
            <p class="text-[11px] text-slate-400 leading-relaxed">
              例如同時點選「🎀 可愛的」＋「🧶 布製的」<br>就能直接找到同時滿足兩種喜好的家具！
            </p>
          </div>
        ` : `
          <!-- Active Selection & Scope Controls -->
          <div class="space-y-2">
            <!-- Selected Tags Bar -->
            <div class="flex items-center gap-1.5 flex-wrap">
              ${sel.map(aid => {
                const a = this.state.attrById[aid];
                if (!a) return '';
                return `
                  <button
                    onclick="PokopiaModule.toggleAttribute('${aid}')"
                    class="tap-scale inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-600 text-white text-[11px] font-extrabold shadow-xs"
                  >
                    <span>${a.icon} ${this.escapeHtml(a.nameZh)}</span>
                    <span class="opacity-80 ml-0.5">✕</span>
                  </button>
                `;
              }).join('')}
            </div>

            <!-- Scope & Match Mode Bar -->
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-1.5">
                ${[
                  { id: 'furniture', label: '🪑 僅看家具' },
                  { id: 'all', label: '📦 全部道具' },
                  { id: 'dlc', label: '✨ DLC/新品' }
                ].map(sc => `
                  <button
                    onclick="PokopiaModule.setAttrScope('${sc.id}')"
                    class="tap-scale px-2.5 py-1 rounded-xl text-[10px] font-extrabold transition ${
                      this.state.attrScope === sc.id
                        ? 'bg-slate-800 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700/70'
                    }"
                  >
                    ${sc.label}
                  </button>
                `).join('')}
              </div>

              ${sel.length > 1 ? `
                <div class="flex items-center gap-1 p-0.5 rounded-xl bg-slate-200/70 dark:bg-slate-800">
                  <button
                    onclick="PokopiaModule.setAttrMatchMode('and')"
                    class="px-2 py-1 rounded-lg text-[10px] font-extrabold ${this.state.attrMatchMode === 'and' ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-xs' : 'text-slate-500'}"
                  >
                    全部符合
                  </button>
                  <button
                    onclick="PokopiaModule.setAttrMatchMode('or')"
                    class="px-2 py-1 rounded-lg text-[10px] font-extrabold ${this.state.attrMatchMode === 'or' ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-xs' : 'text-slate-500'}"
                  >
                    任一符合
                  </button>
                </div>
              ` : ''}
            </div>

            <!-- Collapsible Liked Pokémon Strip -->
            ${matchedPokes.length > 0 ? `
              <div class="rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/50 overflow-hidden">
                <button
                  onclick="PokopiaModule.toggleAttrLikedPokes()"
                  class="w-full px-3.5 py-2.5 flex items-center justify-between text-left tap-scale"
                >
                  <span class="text-[11px] font-extrabold text-indigo-700 dark:text-indigo-300">
                    🐾 喜歡這些屬性的寶可夢（共 ${matchedPokes.length} 隻）
                  </span>
                  <span class="text-[10px] font-bold text-indigo-500">
                    ${this.state.attrShowLikedPokes ? '收合 ▲' : '展開 ▼'}
                  </span>
                </button>
                ${this.state.attrShowLikedPokes ? `
                  <div class="px-3 pb-3 flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
                    ${matchedPokes.map(pk => `
                      <button
                        onclick="PokopiaModule.openPokemonDetail('${pk.id}')"
                        class="tap-scale inline-flex items-center gap-1 pl-1 pr-2 py-1 rounded-xl bg-white dark:bg-slate-800 border border-indigo-200/70 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200"
                      >
                        <img src="${this.escapeHtml(pk.img)}" alt="" loading="lazy" class="w-5 h-5 object-contain" />
                        <span>${this.escapeHtml(pk.nameZh)}</span>
                      </button>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
            ` : ''}
          </div>

          <!-- Results Count + List -->
          <div class="space-y-2.5">
            <div class="flex items-center justify-between px-1">
              <span class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                符合條件：共 <span class="text-teal-600 dark:text-teal-400">${matchedItems.length}</span> 件
              </span>
              <span class="text-[10px] text-slate-400">點卡片看配方與取得方式</span>
            </div>

            ${matchedItems.length === 0 ? `
              <div class="p-6 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-center space-y-2">
                <div class="text-2xl">🧐</div>
                <p class="text-xs font-bold text-slate-700 dark:text-slate-200">
                  沒有同時具備這 ${sel.length} 種屬性的${this.state.attrScope === 'furniture' ? '家具' : '道具'}
                </p>
                <div class="flex items-center justify-center gap-2 pt-1">
                  ${this.state.attrScope === 'furniture' ? `
                    <button onclick="PokopiaModule.setAttrScope('all')" class="px-3 py-1.5 rounded-xl bg-teal-600 text-white text-[11px] font-bold tap-scale">
                      改看全部道具
                    </button>
                  ` : ''}
                  ${sel.length > 1 && this.state.attrMatchMode === 'and' ? `
                    <button onclick="PokopiaModule.setAttrMatchMode('or')" class="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold tap-scale">
                      改為任一符合
                    </button>
                  ` : ''}
                </div>
              </div>
            ` : `
              <div class="space-y-2">
                ${visibleItems.map(it => this.renderItemCardHTML(it, sel)).join('')}
              </div>
              ${matchedItems.length > visibleItems.length ? `
                <button
                  onclick="PokopiaModule.loadMoreAttrItems()"
                  class="w-full py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-extrabold text-teal-600 dark:text-teal-400 tap-scale"
                >
                  顯示更多（剩餘 ${matchedItems.length - visibleItems.length} 件）
                </button>
              ` : ''}
            `}
          </div>
        `}
      </div>
    `;
  },

  // =========================================================================
  // Tab 2: 依家具查屬性
  // =========================================================================
  renderItemResultsHTML() {
    const items = this.getFilteredItemsForTab2();
    const visible = items.slice(0, this.state.itemLimit);

    if (items.length === 0) {
      return `
        <div class="p-8 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-center space-y-2">
          <div class="text-2xl">🔍</div>
          <p class="text-xs font-bold text-slate-600 dark:text-slate-300">找不到符合的家具或道具</p>
          ${this.state.itemScope === 'furniture' ? `
            <button onclick="PokopiaModule.setItemScope('all')" class="px-3.5 py-1.5 rounded-xl bg-teal-600 text-white text-[11px] font-bold tap-scale">
              在全部 913 件道具中搜尋
            </button>
          ` : ''}
        </div>
      `;
    }

    return `
      <div class="flex items-center justify-between px-1 mb-2">
        <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
          共 ${items.length} 件（點屬性標籤可直接篩選同類）
        </span>
      </div>
      <div class="space-y-2">
        ${visible.map(it => this.renderItemCardHTML(it, [])).join('')}
      </div>
      ${items.length > visible.length ? `
        <button
          onclick="PokopiaModule.loadMoreItems()"
          class="mt-2.5 w-full py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-extrabold text-teal-600 dark:text-teal-400 tap-scale"
        >
          顯示更多（剩餘 ${items.length - visible.length} 件）
        </button>
      ` : ''}
    `;
  },

  renderByItemView() {
    const furnitureCount = this.state.items.filter(i => i.isFurniture).length;
    const dlcCount = this.state.items.filter(i => i.isNew).length;

    return `
      <div class="space-y-3">
        <!-- Search Input -->
        <div class="relative">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="text"
            id="pokopia-item-search"
            value="${this.escapeHtml(this.state.itemSearch)}"
            oninput="PokopiaModule.handleItemSearch(this.value)"
            placeholder="搜尋家具／道具名稱或屬性（如：樹果床、豪華、試衣間...）"
            class="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-400 shadow-sm"
          />
          ${this.state.itemSearch ? `
            <button
              onclick="PokopiaModule.clearItemSearch()"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center tap-scale"
            >
              <i data-lucide="x" class="w-3.5 h-3.5"></i>
            </button>
          ` : ''}
        </div>

        <!-- Scope + Sort Controls -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            ${[
              { id: 'furniture', label: `🪑 家具/戶外 (${furnitureCount})` },
              { id: 'all', label: `📦 全部 (${this.state.items.length})` },
              { id: 'dlc', label: `✨ DLC/新品 (${dlcCount})` }
            ].map(sc => `
              <button
                onclick="PokopiaModule.setItemScope('${sc.id}')"
                class="shrink-0 tap-scale px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition ${
                  this.state.itemScope === sc.id
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
                }"
              >
                ${sc.label}
              </button>
            `).join('')}
          </div>

          <button
            onclick="PokopiaModule.setItemSortBy('${this.state.itemSortBy === 'attrs_desc' ? 'name' : 'attrs_desc'}')"
            class="shrink-0 tap-scale px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[10px] font-extrabold text-slate-600 dark:text-slate-300"
          >
            排序：${this.state.itemSortBy === 'attrs_desc' ? '屬性多→少' : '名稱'}
          </button>
        </div>

        <div id="pokopia-item-results">
          ${this.renderItemResultsHTML()}
        </div>
      </div>
    `;
  },

  // =========================================================================
  // Tab 3: 依寶可夢反查
  // =========================================================================
  renderPokemonGridHTML() {
    const list = this.getFilteredPokemonForTab3();
    const visible = list.slice(0, this.state.pokeLimit);

    if (list.length === 0) {
      return `
        <div class="p-8 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-center space-y-2">
          <div class="text-2xl">🐾</div>
          <p class="text-xs font-bold text-slate-600 dark:text-slate-300">找不到符合的寶可夢</p>
        </div>
      `;
    }

    return `
      <div class="flex items-center justify-between px-1 mb-2">
        <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
          共 ${list.length} 隻寶可夢（點擊查看喜好與推薦家具）
        </span>
      </div>
      <div class="grid grid-cols-3 gap-2">
        ${visible.map(pk => {
          const dlcMeta = this.DLC_META[pk.dlc] || this.DLC_META.base;
          return `
            <button
              onclick="PokopiaModule.openPokemonDetail('${pk.id}')"
              class="tap-scale p-2.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm hover:border-teal-400 transition flex flex-col items-center text-center gap-1 relative"
            >
              ${pk.dlc !== 'base' ? `
                <span class="absolute top-1.5 right-1.5 px-1 py-0.2 rounded text-[8px] font-extrabold ${dlcMeta.badge}">
                  ${pk.dlc === 'dlc_basin' ? '海底' : pk.dlc === 'dlc_dazzling' ? '璀璨' : '活動'}
                </span>
              ` : ''}
              <img src="${this.escapeHtml(pk.img)}" alt="${this.escapeHtml(pk.nameZh)}" loading="lazy" class="w-14 h-14 object-contain" />
              <div class="w-full min-w-0">
                <div class="text-[11px] font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(pk.nameZh)}</div>
                <div class="text-[9px] font-semibold text-slate-400">${this.escapeHtml(pk.dex || '')} · ${pk.attrs.length} 喜好</div>
              </div>
            </button>
          `;
        }).join('')}
      </div>
      ${list.length > visible.length ? `
        <button
          onclick="PokopiaModule.loadMorePokemon()"
          class="mt-3 w-full py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-extrabold text-teal-600 dark:text-teal-400 tap-scale"
        >
          顯示更多寶可夢（剩餘 ${list.length - visible.length} 隻）
        </button>
      ` : ''}
    `;
  },

  renderPokemonDetailView(pk) {
    const dlcMeta = this.DLC_META[pk.dlc] || this.DLC_META.base;
    const recs = this.getRecommendedItemsForPokemon(pk);
    const visibleRecs = recs.slice(0, this.state.pokeRecLimit);

    return `
      <div class="space-y-3.5 fade-in">
        <!-- Back to Pokémon list -->
        <button
          onclick="PokopiaModule.closePokemonDetail()"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs font-bold text-slate-600 dark:text-slate-300 shadow-xs tap-scale"
        >
          <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
          <span>返回寶可夢列表</span>
        </button>

        <!-- Pokémon Hero Card -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3.5">
          <div class="flex items-center gap-3.5">
            <div class="w-18 h-18 rounded-2xl bg-gradient-to-br from-teal-50 to-emerald-50 dark:from-teal-950/50 dark:to-emerald-950/50 border border-teal-200/60 dark:border-teal-800/50 flex items-center justify-center p-2 shrink-0">
              <img src="${this.escapeHtml(pk.img)}" alt="${this.escapeHtml(pk.nameZh)}" class="w-14 h-14 object-contain" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-[10px] font-mono font-bold text-slate-400">${this.escapeHtml(pk.dex || '')}</span>
                <span class="px-1.5 py-0.5 rounded-md text-[9px] font-extrabold ${dlcMeta.badge}">${dlcMeta.label}</span>
              </div>
              <h2 class="text-lg font-black text-slate-900 dark:text-white leading-tight mt-0.5">${this.escapeHtml(pk.nameZh)}</h2>
              <p class="text-[11px] font-semibold text-slate-400">${this.escapeHtml(pk.nameEn)}</p>
            </div>
          </div>

          <!-- Liked Attributes -->
          <div class="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-700/60">
            <div class="flex items-center justify-between">
              <span class="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                ❤️ 喜歡的家具屬性（共 ${pk.attrs.length} 種）
              </span>
              <span class="text-[10px] text-slate-400">點選可查單一屬性</span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${pk.attrs.map(aid => {
                const a = this.state.attrById[aid];
                if (!a) return '';
                return `
                  <button
                    onclick="PokopiaModule.jumpToAttribute('${aid}')"
                    class="tap-scale inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/60 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300"
                  >
                    <span>${a.icon}</span>
                    <span>${this.escapeHtml(a.nameZh)}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <!-- Best Furniture Recommender -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap px-1">
            <div>
              <h3 class="text-xs font-black text-slate-800 dark:text-white">
                🏆 推薦擺設（依同時命中喜好數排序）
              </h3>
              <p class="text-[10px] text-slate-400">綠底標籤為命中 ${this.escapeHtml(pk.nameZh)} 的喜好</p>
            </div>
            <div class="flex items-center gap-1 p-0.5 rounded-xl bg-slate-200/70 dark:bg-slate-800">
              <button
                onclick="PokopiaModule.setPokeRecScope('furniture')"
                class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold ${this.state.pokeRecScope === 'furniture' ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-xs' : 'text-slate-500'}"
              >
                🪑 家具
              </button>
              <button
                onclick="PokopiaModule.setPokeRecScope('all')"
                class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold ${this.state.pokeRecScope === 'all' ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-xs' : 'text-slate-500'}"
              >
                📦 全部道具
              </button>
            </div>
          </div>

          <div class="space-y-2">
            ${visibleRecs.map(({ item, hits }) => {
              const hitBadge = `
                <span class="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black ${
                  hits.length >= 3
                    ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-xs'
                    : hits.length === 2
                      ? 'bg-emerald-500 text-white'
                      : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                }">
                  ${hits.length >= 3 ? '🔥 ' : ''}命中 ${hits.length}/${pk.attrs.length}
                </span>
              `;
              return this.renderItemCardHTML(item, hits, hitBadge);
            }).join('')}
          </div>

          ${recs.length > visibleRecs.length ? `
            <button
              onclick="PokopiaModule.loadMorePokeRecs()"
              class="w-full py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-extrabold text-teal-600 dark:text-teal-400 tap-scale"
            >
              顯示更多推薦（剩餘 ${recs.length - visibleRecs.length} 件）
            </button>
          ` : ''}
        </div>
      </div>
    `;
  },

  renderByPokemonView() {
    if (this.state.selectedPokemonId && this.state.pokemonById[this.state.selectedPokemonId]) {
      return this.renderPokemonDetailView(this.state.pokemonById[this.state.selectedPokemonId]);
    }

    const counts = {
      all: this.state.pokemon.length,
      base: this.state.pokemon.filter(p => p.dlc === 'base').length,
      dlc_basin: this.state.pokemon.filter(p => p.dlc === 'dlc_basin').length,
      dlc_dazzling: this.state.pokemon.filter(p => p.dlc === 'dlc_dazzling').length,
      event: this.state.pokemon.filter(p => p.dlc === 'event').length
    };

    return `
      <div class="space-y-3">
        <!-- Search Input -->
        <div class="relative">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="text"
            id="pokopia-poke-search"
            value="${this.escapeHtml(this.state.pokeSearch)}"
            oninput="PokopiaModule.handlePokeSearch(this.value)"
            placeholder="搜尋寶可夢名稱、編號或喜好（如：皮卡丘、美納斯、霜奶仙...）"
            class="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-400 shadow-sm"
          />
          ${this.state.pokeSearch ? `
            <button
              onclick="PokopiaModule.clearPokeSearch()"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center tap-scale"
            >
              <i data-lucide="x" class="w-3.5 h-3.5"></i>
            </button>
          ` : ''}
        </div>

        <!-- DLC Filter Pills -->
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          ${[
            { id: 'all', label: `全部 (${counts.all})` },
            { id: 'base', label: `本篇 (${counts.base})` },
            { id: 'dlc_basin', label: `🌊 海底 DLC (${counts.dlc_basin})` },
            { id: 'dlc_dazzling', label: `✨ 璀璨 DLC (${counts.dlc_dazzling})` },
            { id: 'event', label: `🎉 活動 (${counts.event})` }
          ].map(d => `
            <button
              onclick="PokopiaModule.setPokeDlcFilter('${d.id}')"
              class="shrink-0 tap-scale px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition ${
                this.state.pokeDlcFilter === d.id
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
              }"
            >
              ${d.label}
            </button>
          `).join('')}
        </div>

        <div id="pokopia-poke-grid">
          ${this.renderPokemonGridHTML()}
        </div>
      </div>
    `;
  },

  // =========================================================================
  // Main Render Entry
  // =========================================================================
  renderTopBar() {
    return `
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
                Pokopia 家具屬性
              </h1>
              <span class="px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200/60 dark:border-amber-800/50 text-[9px] font-extrabold shrink-0">
                含最新 DLC
              </span>
            </div>
            <p class="text-[10px] font-semibold text-slate-400 truncate">
              ${this.state.dataLoaded
                ? `${this.state.attributes.length} 屬性 · ${this.state.items.length} 道具 · ${this.state.pokemon.length} 寶可夢`
                : '解包資料 · 海底 & 璀璨裝飾 DLC'
              }
            </p>
          </div>
        </div>
      </div>
    `;
  },

  renderSubTabs() {
    const tabs = [
      { id: 'by_attr', label: '依屬性查', icon: 'tags' },
      { id: 'by_item', label: '依家具查', icon: 'armchair' },
      { id: 'by_pokemon', label: '依寶可夢', icon: 'sparkles' }
    ];
    return `
      <div class="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/50 dark:border-slate-700/50">
        ${tabs.map(t => {
          const active = this.state.activeSubTab === t.id;
          return `
            <button
              onclick="PokopiaModule.switchSubTab('${t.id}')"
              class="py-2 px-2 rounded-xl text-xs font-extrabold flex items-center justify-center space-x-1.5 transition-all tap-scale ${
                active
                  ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }"
            >
              <i data-lucide="${t.icon}" class="w-3.5 h-3.5"></i>
              <span>${t.label}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  },

  render() {
    this.init();

    if (this.state.dataLoading && !this.state.dataLoaded) {
      return `
        <div class="pb-24 space-y-3 fade-in">
          ${this.renderTopBar()}
          <div class="mt-14 flex flex-col items-center justify-center space-y-3 text-slate-400">
            <div class="w-12 h-12 rounded-full border-4 border-teal-500/20 border-t-teal-500 animate-spin"></div>
            <p class="text-xs font-bold">正在載入 Pokopia 家具與 DLC 資料...</p>
          </div>
        </div>
      `;
    }

    if (this.state.dataError && !this.state.dataLoaded) {
      return `
        <div class="pb-24 space-y-3 fade-in">
          ${this.renderTopBar()}
          <div class="mt-10 p-6 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-center space-y-3">
            <div class="text-3xl">⚠️</div>
            <p class="text-sm font-bold text-slate-800 dark:text-white">${this.escapeHtml(this.state.dataError)}</p>
            <button onclick="PokopiaModule.loadDataset()" class="px-5 py-2.5 rounded-2xl bg-teal-600 text-white text-xs font-bold tap-scale">重新載入</button>
          </div>
        </div>
      `;
    }

    return `
      <div class="pb-24 space-y-3.5 fade-in">
        ${this.renderTopBar()}
        ${this.renderSubTabs()}
        ${this.state.activeSubTab === 'by_attr' ? this.renderByAttrView() : ''}
        ${this.state.activeSubTab === 'by_item' ? this.renderByItemView() : ''}
        ${this.state.activeSubTab === 'by_pokemon' ? this.renderByPokemonView() : ''}
      </div>
    `;
  },

  renderView() {
    const container = document.getElementById('module-content');
    if (!container || !window.App || App.activeTab !== 'pokopia') return;
    container.innerHTML = this.render();
    if (window.lucide) lucide.createIcons();
  }
};

window.PokopiaModule = PokopiaModule;
