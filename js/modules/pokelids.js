/**
 * My App - Poké Lids Module (寶可夢井蓋圖鑑 / ポケふた)
 * Interactive Leaflet map with MarkerCluster, multilingual search (繁中/日/英),
 * Google Maps navigation, GPS distance & nearby lookup, wishlist, and
 * Google Drive (Apps Script) synced on-site photo check-ins (photos + date only).
 */
const PokelidsModule = {
  id: 'pokelids',
  name: '寶可夢井蓋',
  icon: 'map-pin',

  STORAGE_KEY: 'pokelids_records_v1',
  DATA_URL: './js/data/pokelids-data.json',

  AREAS: [
    { id: 'all', name: '全部' },
    { id: 'hokkaido', name: '北海道' },
    { id: 'tohoku', name: '東北' },
    { id: 'kanto', name: '關東' },
    { id: 'chubu', name: '中部' },
    { id: 'kansai', name: '關西' },
    { id: 'chugoku', name: '中國' },
    { id: 'shikoku', name: '四國' },
    { id: 'kyushu', name: '九州沖繩' }
  ],

  state: {
    currentView: 'map',     // 'map' | 'list' | 'collection' | 'detail'
    activeSubTab: 'map',    // remembers last main tab when entering 'detail'
    selectedLidId: null,    // for detail view
    mapSelectedLidId: null, // for bottom preview card on map

    // Dataset
    lids: [],
    pokemonMap: {},
    dataLoaded: false,
    dataLoading: false,
    dataError: null,
    dataUpdatedAt: '',

    // Cloud & local records: [{ id, lidId, userName, status: 'collected'|'wishlist', visitedDate, photos: [], createdAt, _pendingSync? }]
    records: [],
    syncStatus: 'idle',     // 'idle' | 'syncing' | 'synced' | 'offline' | 'needs_setup'

    // Filters & sorting
    searchQuery: '',
    selectedArea: 'all',
    selectedPref: 'all',
    statusFilter: 'all',    // 'all' | 'collected' | 'uncollected' | 'wishlist'
    sortBy: 'newest',       // 'newest' | 'id' | 'distance'
    listLimit: 40,
    collectionPrefFilter: 'all',
    expandedPrefSlug: null,

    // User GPS location
    userLocation: null,     // { lat, lng }
    locating: false,

    // Check-in modal temp state
    tempPhotos: [],
    tempTaggedUsers: [],
    checkinTargetLidId: null,
    checkinEditRecordId: null,
    submitting: false
  },

  // Leaflet runtime instances (not persisted)
  _map: null,
  _tileLayer: null,
  _mapStyle: 'osm', // 'osm' | 'gsi'
  _clusterGroup: null,
  _markersById: {},
  _userMarker: null,
  _searchTimer: null,
  _initialized: false,

  // =========================================================================
  // Initialization & Data Loading
  // =========================================================================
  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.loadLocalRecords();
    this.checkUrlRoute();
    this.loadDataset();
    this.syncWithCloud(false);
  },

  checkUrlRoute() {
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (!hash) return;
      const [pathPart] = hash.split('?');
      const segments = pathPart.split('/').filter(Boolean);
      if (segments[0] === 'pokelids' && segments[1]) {
        this.state.currentView = 'detail';
        this.state.selectedLidId = decodeURIComponent(segments[1]);
      }
    } catch (e) {
      console.warn('[Pokelids] Route check error:', e);
    }
  },

  async loadDataset() {
    if (this.state.dataLoaded || this.state.dataLoading) return;
    this.state.dataLoading = true;
    try {
      const res = await fetch(this.DATA_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const pokemonMap = json.pokemonMap || {};
      const lids = (json.lids || []).map(lid => {
        const pList = (lid.p || []).map(pid => {
          const info = pokemonMap[String(pid)] || { zh: `#${pid}`, ja: '', en: '' };
          return { id: pid, zh: info.zh, ja: info.ja, en: info.en };
        });
        const searchTokens = [
          lid.id,
          lid.prefZh,
          lid.prefJa,
          lid.prefSlug,
          lid.city,
          lid.address,
          ...pList.flatMap(p => [p.zh, p.ja, p.en, `#${p.id}`, String(p.id)])
        ].filter(Boolean).join(' ').toLowerCase();

        return {
          ...lid,
          pokemon: pList,
          _searchText: searchTokens
        };
      });

      this.state.pokemonMap = pokemonMap;
      this.state.lids = lids;
      this.state.dataUpdatedAt = json.updatedAt || '';
      this.state.dataLoaded = true;
      this.state.dataError = null;
    } catch (err) {
      console.error('[Pokelids] Failed to load dataset:', err);
      this.state.dataError = '無法載入井蓋資料，請確認網路連線後重試';
    } finally {
      this.state.dataLoading = false;
      if (App.activeTab === 'pokelids') {
        this.renderView();
      }
    }
  },

  // =========================================================================
  // Local Storage & Google Drive (Apps Script) Cloud Sync
  // =========================================================================
  loadLocalRecords() {
    const saved = StorageManager.get(this.STORAGE_KEY, []);
    this.state.records = Array.isArray(saved) ? saved : [];
  },

  saveLocalRecords() {
    StorageManager.set(this.STORAGE_KEY, this.state.records);
  },

  getCurrentUserName() {
    if (window.AuthManager) {
      return AuthManager.getDisplayName();
    }
    const settings = StorageManager.get('settings', { userName: 'default' });
    const name = (settings && settings.userName && settings.userName !== 'default')
      ? settings.userName
      : '訪客';
    return name;
  },

  mapRowToRecord(row) {
    let photos = [];
    if (Array.isArray(row.photos)) {
      photos = row.photos;
    } else if (typeof row.photos === 'string') {
      try { photos = JSON.parse(row.photos); } catch (e) { photos = []; }
    }
    let taggedUsers = [];
    if (Array.isArray(row.tagged_users)) {
      taggedUsers = row.tagged_users;
    } else if (typeof row.tagged_users === 'string') {
      try { taggedUsers = JSON.parse(row.tagged_users); } catch (e) { taggedUsers = []; }
    }
    return {
      id: String(row.id),
      lidId: String(row.lid_id),
      userName: row.user_name || '玩家',
      userGoogleId: row.user_google_id || '',
      userAvatar: row.user_avatar || '',
      taggedUsers: taggedUsers,
      status: row.status === 'wishlist' ? 'wishlist' : 'collected',
      visitedDate: row.visited_date || '',
      photos: photos,
      createdAt: row.created_at || new Date().toISOString()
    };
  },

  mapRecordToRow(rec) {
    return {
      id: String(rec.id),
      lid_id: String(rec.lidId),
      user_name: rec.userName || this.getCurrentUserName(),
      user_google_id: rec.userGoogleId || '',
      user_avatar: rec.userAvatar || '',
      tagged_users: Array.isArray(rec.taggedUsers) ? rec.taggedUsers : [],
      status: rec.status === 'wishlist' ? 'wishlist' : 'collected',
      visited_date: rec.visitedDate || null,
      photos: Array.isArray(rec.photos) ? rec.photos : [],
      created_at: rec.createdAt || new Date().toISOString()
    };
  },

  async syncWithCloud(isManual = false) {
    if (this.state.syncStatus === 'syncing') return;
    this.state.syncStatus = 'syncing';
    this.updateSyncBadgeDOM();

    try {
      // 1. Push any local-only pending records to Google Drive first
      const pending = this.state.records.filter(r => r._pendingSync);
      let remoteRows = null;
      if (pending.length > 0) {
        const bulkRes = await CloudStorage.post('pokelids_bulk_upsert', {
          records: pending.map(r => this.mapRecordToRow(r))
        });
        remoteRows = Array.isArray(bulkRes.records) ? bulkRes.records : null;
      }

      // 2. Fetch all remote records if not already returned by bulk_upsert
      if (!remoteRows) {
        const res = await CloudStorage.get('pokelids_get_all');
        remoteRows = Array.isArray(res.records) ? res.records : [];
      }

      // 3. Lossless guard: if remote is empty but local has records (e.g. first migration)
      if (remoteRows.length === 0 && this.state.records.length > 0) {
        const bulkRes = await CloudStorage.post('pokelids_bulk_upsert', {
          records: this.state.records.map(r => this.mapRecordToRow(r))
        });
        remoteRows = Array.isArray(bulkRes.records) ? bulkRes.records : [];
      }

      const remoteRecords = remoteRows.map(r => this.mapRowToRecord(r));
      this.state.records = remoteRecords;
      this.saveLocalRecords();
      this.state.syncStatus = 'synced';

      if (isManual) {
        App.showToast('✅ Google Drive 井蓋紀錄同步完成！', 'success');
      }
      if (App.activeTab === 'pokelids') {
        this.updateSyncBadgeDOM();
        if (this.state.currentView === 'map') {
          this.refreshMapMarkers(false);
          this.renderMapPreviewDOM();
        } else {
          this.renderView();
        }
      }
    } catch (err) {
      console.warn('[Pokelids Sync] Google Drive error:', err);
      this.state.syncStatus = err.isNeedsDeploy ? 'needs_setup' : 'offline';
      this.updateSyncBadgeDOM();
      if (isManual) {
        if (err.isNeedsDeploy) {
          App.showToast('請先於 Google Apps Script 貼上後端程式碼並重新部署新版本', 'error');
        } else {
          App.showToast('Google Drive 連線失敗，已保留本機紀錄', 'error');
        }
      }
    }
  },

  updateSyncBadgeDOM() {
    const btn = document.getElementById('pokelids-sync-btn');
    if (!btn) return;
    btn.innerHTML = this.renderSyncIconHTML();
    if (window.lucide) lucide.createIcons();
  },

  renderSyncIconHTML() {
    const st = this.state.syncStatus;
    if (st === 'syncing') {
      return `<i data-lucide="refresh-cw" class="w-4 h-4 text-indigo-500 animate-spin"></i>`;
    }
    if (st === 'synced') {
      return `<i data-lucide="cloud-check" class="w-4 h-4 text-emerald-500"></i>`;
    }
    if (st === 'needs_setup' || st === 'offline') {
      return `<i data-lucide="cloud-off" class="w-4 h-4 text-amber-500"></i>`;
    }
    return `<i data-lucide="cloud" class="w-4 h-4 text-slate-400"></i>`;
  },

  // =========================================================================
  // Record Query Helpers
  // =========================================================================
  getCheckinsForLid(lidId) {
    return this.state.records
      .filter(r => r.lidId === String(lidId) && r.status === 'collected')
      .sort((a, b) => (b.visitedDate || b.createdAt || '').localeCompare(a.visitedDate || a.createdAt || ''));
  },

  getWishlistRecordForLid(lidId) {
    return this.state.records.find(r => r.lidId === String(lidId) && r.status === 'wishlist') || null;
  },

  isLidCollected(lidId) {
    return this.state.records.some(r => r.lidId === String(lidId) && r.status === 'collected');
  },

  isLidWishlisted(lidId) {
    return this.state.records.some(r => r.lidId === String(lidId) && r.status === 'wishlist');
  },

  getLidPhotos(lidId) {
    const checkins = this.getCheckinsForLid(lidId);
    const out = [];
    checkins.forEach(c => {
      (c.photos || []).forEach(src => out.push({ src, userName: c.userName, visitedDate: c.visitedDate, recordId: c.id }));
    });
    return out;
  },

  getStats() {
    const collectedIds = new Set();
    const wishlistIds = new Set();
    let totalPhotos = 0;
    const allPhotos = [];

    this.state.records.forEach(r => {
      if (r.status === 'collected') {
        collectedIds.add(r.lidId);
        (r.photos || []).forEach(src => {
          totalPhotos++;
          allPhotos.push({
            src,
            lidId: r.lidId,
            userName: r.userName,
            visitedDate: r.visitedDate,
            recordId: r.id
          });
        });
      } else if (r.status === 'wishlist') {
        wishlistIds.add(r.lidId);
      }
    });

    const prefStatsMap = {};
    this.state.lids.forEach(lid => {
      if (!prefStatsMap[lid.prefSlug]) {
        prefStatsMap[lid.prefSlug] = {
          prefSlug: lid.prefSlug,
          prefZh: lid.prefZh,
          prefJa: lid.prefJa,
          area: lid.area,
          total: 0,
          collected: 0
        };
      }
      prefStatsMap[lid.prefSlug].total++;
      if (collectedIds.has(lid.id)) {
        prefStatsMap[lid.prefSlug].collected++;
      }
    });

    const prefStats = Object.values(prefStatsMap).sort((a, b) => {
      if (b.collected !== a.collected) return b.collected - a.collected;
      const pctDiff = (b.collected / b.total) - (a.collected / a.total);
      if (pctDiff !== 0) return pctDiff;
      return b.total - a.total;
    });

    const visitedPrefsCount = prefStats.filter(p => p.collected > 0).length;

    return {
      totalLids: this.state.lids.length,
      collectedCount: collectedIds.size,
      wishlistCount: wishlistIds.size,
      collectedIds,
      wishlistIds,
      totalPhotos,
      allPhotos,
      visitedPrefsCount,
      totalPrefsCount: prefStats.length,
      prefStats
    };
  },

  // =========================================================================
  // Image URLs, Distance & Navigation Helpers
  // =========================================================================
  getThumbUrl(lid) {
    return `https://local.pokemon.jp/img/p/manhole/${lid.img}_m.png`;
  },

  getLargeImgUrl(lid) {
    return `https://local.pokemon.jp/img/p/manhole/${lid.img}_l.png`;
  },

  getOfficialUrl(lid) {
    return `https://local.pokemon.jp/manhole/desc/${lid.id}/`;
  },

  getGoogleMapsNavUrl(lid) {
    return `https://www.google.com/maps/dir/?api=1&destination=${lid.lat},${lid.lng}`;
  },

  getGoogleMapsPinUrl(lid) {
    return `https://www.google.com/maps/search/?api=1&query=${lid.lat},${lid.lng}`;
  },

  calcDistanceKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  },

  getDistanceFromUser(lid) {
    if (!this.state.userLocation || lid.lat == null || lid.lng == null) return null;
    return this.calcDistanceKm(this.state.userLocation.lat, this.state.userLocation.lng, lid.lat, lid.lng);
  },

  formatDistance(km) {
    if (km == null || isNaN(km)) return '';
    if (km < 1) return `${Math.round(km * 1000)} m`;
    if (km < 100) return `${km.toFixed(1)} km`;
    return `${Math.round(km)} km`;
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
  // Filtering & Sorting
  // =========================================================================
  getPrefecturesInArea(areaId) {
    const counts = {};
    this.state.lids.forEach(l => {
      if (areaId !== 'all' && l.area !== areaId) return;
      if (!counts[l.prefSlug]) {
        counts[l.prefSlug] = { slug: l.prefSlug, zh: l.prefZh, count: 0 };
      }
      counts[l.prefSlug].count++;
    });
    return Object.values(counts).sort((a, b) => b.count - a.count);
  },

  getFilteredLids() {
    const q = (this.state.searchQuery || '').trim().toLowerCase();
    const area = this.state.selectedArea;
    const pref = this.state.selectedPref;
    const status = this.state.statusFilter;

    let result = this.state.lids.filter(lid => {
      if (area !== 'all' && lid.area !== area) return false;
      if (pref !== 'all' && lid.prefSlug !== pref) return false;

      if (status === 'collected' && !this.isLidCollected(lid.id)) return false;
      if (status === 'uncollected' && this.isLidCollected(lid.id)) return false;
      if (status === 'wishlist' && !this.isLidWishlisted(lid.id)) return false;

      if (q) {
        const terms = q.split(/\s+/).filter(Boolean);
        for (const t of terms) {
          if (!lid._searchText.includes(t)) return false;
        }
      }
      return true;
    });

    if (this.state.sortBy === 'distance' && this.state.userLocation) {
      result = [...result].sort((a, b) => (this.getDistanceFromUser(a) ?? 999999) - (this.getDistanceFromUser(b) ?? 999999));
    } else if (this.state.sortBy === 'id') {
      result = [...result].sort((a, b) => Number(a.id) - Number(b.id));
    } else {
      // newest first (highest official ID first)
      result = [...result].sort((a, b) => Number(b.id) - Number(a.id));
    }

    return result;
  },

  // =========================================================================
  // Navigation & View Switching
  // =========================================================================
  switchSubTab(tab) {
    if (this.state.currentView === tab) return;
    if (this.state.currentView === 'map') {
      this.destroyMap();
    }
    this.state.activeSubTab = tab;
    this.state.currentView = tab;
    this.state.selectedLidId = null;
    this.updateUrlHash('#pokelids');
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  openDetail(lidId) {
    if (this.state.currentView === 'map') {
      this.destroyMap();
    }
    if (this.state.currentView !== 'detail') {
      this.state.activeSubTab = this.state.currentView;
    }
    this.state.selectedLidId = String(lidId);
    this.state.currentView = 'detail';
    this.updateUrlHash(`#pokelids/${encodeURIComponent(lidId)}`);
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  closeDetail() {
    this.state.currentView = this.state.activeSubTab || 'map';
    this.state.selectedLidId = null;
    this.updateUrlHash('#pokelids');
    this.renderView();
  },

  focusLidOnMap(lidId) {
    const lid = this.state.lids.find(l => l.id === String(lidId));
    if (!lid) return;
    this.state.activeSubTab = 'map';
    this.state.currentView = 'map';
    this.state.selectedLidId = null;
    this.state.mapSelectedLidId = lid.id;
    // Reset filters if this lid wouldn't be visible
    const currentlyVisible = this.getFilteredLids().some(l => l.id === lid.id);
    if (!currentlyVisible) {
      this.state.searchQuery = '';
      this.state.selectedArea = 'all';
      this.state.selectedPref = 'all';
      this.state.statusFilter = 'all';
    }
    this.updateUrlHash('#pokelids');
    this.renderView();
    setTimeout(() => {
      if (this._map) {
        this._map.setView([lid.lat, lid.lng], 15, { animate: true });
        this.renderMapPreviewDOM();
      }
    }, 260);
  },

  filterByPrefectureAndShow(prefSlug, areaId, targetTab = 'map') {
    this.state.selectedArea = areaId || 'all';
    this.state.selectedPref = prefSlug;
    this.state.statusFilter = 'all';
    this.state.searchQuery = '';
    this.state.listLimit = 40;
    this.state.activeSubTab = targetTab;
    this.state.currentView = targetTab;
    this.state.selectedLidId = null;
    this.updateUrlHash('#pokelids');
    this.renderView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  filterByPokemon(pokemonNameZh) {
    this.state.searchQuery = pokemonNameZh;
    this.state.selectedArea = 'all';
    this.state.selectedPref = 'all';
    this.state.statusFilter = 'all';
    this.state.listLimit = 40;
    this.state.activeSubTab = 'list';
    this.state.currentView = 'list';
    this.state.selectedLidId = null;
    this.updateUrlHash('#pokelids');
    this.renderView();
    App.showToast(`🔍 已篩選包含「${pokemonNameZh}」的井蓋`, 'info');
  },

  updateUrlHash(targetHash) {
    try {
      if (window.location.hash !== targetHash) {
        history.replaceState({ tab: 'pokelids' }, '', targetHash);
      }
    } catch (e) {}
  },

  // =========================================================================
  // Filter Interaction Handlers (In-place updates, zero focus loss!)
  // =========================================================================
  handleSearchInput(val) {
    this.state.searchQuery = val;
    this.state.listLimit = 40;
    if (this._searchTimer) clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => {
      this.updateClearBtnDOM();
      this.updateFilteredResultsInPlace();
    }, 120);
  },

  clearSearch() {
    this.state.searchQuery = '';
    this.state.listLimit = 40;
    const input = document.getElementById('pokelids-search-input');
    if (input) {
      input.value = '';
      input.focus();
    }
    this.updateClearBtnDOM();
    this.updateFilteredResultsInPlace();
  },

  updateClearBtnDOM() {
    const btn = document.getElementById('pokelids-search-clear');
    if (btn) {
      btn.classList.toggle('hidden', !this.state.searchQuery);
    }
  },

  selectArea(areaId) {
    this.state.selectedArea = areaId;
    this.state.selectedPref = 'all';
    this.state.listLimit = 40;
    this.updateFilterPillsDOM();
    this.updateFilteredResultsInPlace(true);
  },

  selectPref(prefSlug) {
    this.state.selectedPref = prefSlug;
    this.state.listLimit = 40;
    this.updateFilterPillsDOM();
    this.updateFilteredResultsInPlace(true);
  },

  selectStatusFilter(status) {
    this.state.statusFilter = status;
    this.state.listLimit = 40;
    this.updateFilterPillsDOM();
    this.updateFilteredResultsInPlace(true);
  },

  selectSort(sortBy) {
    if (sortBy === 'distance' && !this.state.userLocation) {
      this.state.sortBy = 'distance';
      this.locateUser(false);
      return;
    }
    this.state.sortBy = sortBy;
    this.updateFilteredResultsInPlace(false);
  },

  loadMoreList() {
    this.state.listLimit += 40;
    this.renderListGridDOM();
  },

  updateFilterPillsDOM() {
    const filterContainer = document.getElementById('pokelids-filter-pills-wrap');
    if (filterContainer) {
      filterContainer.innerHTML = this.renderFilterPillsHTML();
      if (window.lucide) lucide.createIcons();
    }
  },

  updateFilteredResultsInPlace(shouldFitMap = true) {
    if (this.state.currentView === 'map') {
      this.refreshMapMarkers(shouldFitMap);
      this.renderMapPreviewDOM();
    } else if (this.state.currentView === 'list') {
      this.renderListGridDOM();
    }
  },

  // =========================================================================
  // GPS Geolocation
  // =========================================================================
  locateUser(flyToUser = true) {
    if (!('geolocation' in navigator)) {
      App.showToast('此裝置或瀏覽器不支援定位功能', 'error');
      return;
    }
    if (this.state.locating) return;
    this.state.locating = true;
    App.showToast('📍 正在取得您的目前位置...', 'info');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.state.locating = false;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        this.state.userLocation = { lat, lng };

        // Find nearest lid
        let nearest = null;
        let minDist = Infinity;
        this.state.lids.forEach(lid => {
          const d = this.calcDistanceKm(lat, lng, lid.lat, lid.lng);
          if (d < minDist) {
            minDist = d;
            nearest = lid;
          }
        });

        if (this.state.currentView === 'map' && this._map) {
          this.renderUserMarker();
          if (flyToUser) {
            // If user is in Japan (nearest < 200km), fly to user; otherwise fly to nearest or show toast
            if (nearest && minDist < 150) {
              this._map.flyTo([lat, lng], 12, { duration: 0.9 });
              this.state.mapSelectedLidId = nearest.id;
              this.refreshMapMarkers(false);
              this.renderMapPreviewDOM();
              App.showToast(`📍 最近的井蓋在 ${nearest.prefZh}${nearest.city}（約 ${this.formatDistance(minDist)}）`, 'success');
            } else if (nearest) {
              this.state.mapSelectedLidId = nearest.id;
              this.renderMapPreviewDOM();
              App.showToast(`📍 已定位！離您最近的井蓋在 ${nearest.prefZh}${nearest.city}（約 ${this.formatDistance(minDist)}）`, 'info');
            }
          }
        } else if (this.state.currentView === 'list') {
          this.renderListGridDOM();
          if (nearest) {
            App.showToast(`📍 已依距離排序，最近：${nearest.prefZh}${nearest.city}（${this.formatDistance(minDist)}）`, 'success');
          }
        }
      },
      (err) => {
        this.state.locating = false;
        let msg = '無法取得定位，請確認已開啟定位權限';
        if (err.code === 1) msg = '您已拒絕定位權限，請在瀏覽器設定中開啟';
        App.showToast(msg, 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  },

  // =========================================================================
  // Leaflet Interactive Map Lifecycle
  // =========================================================================
  destroyMap() {
    if (this._map) {
      try {
        this._map.remove();
      } catch (e) {}
      this._map = null;
      this._tileLayer = null;
      this._clusterGroup = null;
      this._markersById = {};
      this._userMarker = null;
    }
  },

  mountMap() {
    const el = document.getElementById('pokelids-map');
    if (!el) return;
    if (typeof L === 'undefined') {
      el.innerHTML = `<div class="h-full flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
        <p class="font-bold mb-1">地圖元件載入中或離線無法載入</p>
        <p>您仍可切換至「圖鑑列表」查找所有 496 處井蓋並直接開啟 Google Maps 導航。</p>
      </div>`;
      return;
    }

    // Always clean stale map instance before initializing a new container
    this.destroyMap();

    const map = L.map(el, {
      center: [36.2, 137.8],
      zoom: 5,
      minZoom: 4,
      maxZoom: 18,
      zoomControl: false,
      tap: true
    });

    // Free, zero-API-key map tiles (OpenStreetMap default, toggleable to Japan GSI Pale map)
    this._map = map;
    this.applyMapTileLayer(this._mapStyle || 'osm');

    // Subtle zoom control on top-right
    L.control.zoom({ position: 'topright' }).addTo(map);

    // Cluster group
    const cluster = (typeof L.markerClusterGroup === 'function')
      ? L.markerClusterGroup({
          maxClusterRadius: 46,
          spiderfyOnMaxZoom: true,
          showCoverageOnHover: false,
          zoomToBoundsOnClick: true,
          disableClusteringAtZoom: 14,
          iconCreateFunction: (c) => {
            const count = c.getChildCount();
            const children = c.getAllChildMarkers();
            const hasCollected = children.some(m => m.options._collected);
            const size = count >= 50 ? 44 : count >= 10 ? 38 : 34;
            return L.divIcon({
              html: `<div class="pokelid-cluster ${hasCollected ? 'has-collected' : ''}" style="width:${size}px;height:${size}px;font-size:${count >= 100 ? '11px' : '12px'};">${count}</div>`,
              className: '',
              iconSize: [size, size]
            });
          }
        })
      : L.layerGroup();

    map.addLayer(cluster);

    this._map = map;
    this._clusterGroup = cluster;

    // Populate markers
    this.refreshMapMarkers(true);
    this.renderUserMarker();

    // Ensure proper tile sizing after flex/layout paint
    setTimeout(() => {
      if (this._map) this._map.invalidateSize();
    }, 150);
  },

  applyMapTileLayer(style = 'osm') {
    if (!this._map || typeof L === 'undefined') return;
    if (this._tileLayer) {
      this._map.removeLayer(this._tileLayer);
    }
    this._mapStyle = style;

    if (style === 'gsi') {
      // Official Geospatial Information Authority of Japan (國土地理院淡色地圖 - 免金鑰、日本街道極清晰)
      this._tileLayer = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>',
        minZoom: 5,
        maxZoom: 18
      }).addTo(this._map);
    } else {
      // Standard OpenStreetMap (全球覆蓋、免 API Key)
      this._tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
        maxZoom: 19
      }).addTo(this._map);
    }
  },

  toggleMapStyle() {
    const next = this._mapStyle === 'osm' ? 'gsi' : 'osm';
    this.applyMapTileLayer(next);
    App.showToast(next === 'gsi' ? '🗺️ 已切換為日本國土地理院淡色地圖' : '🗺️ 已切換為 OpenStreetMap 標準地圖', 'info');
  },

  buildMarkerIcon(lid) {
    const collected = this.isLidCollected(lid.id);
    const wishlisted = this.isLidWishlisted(lid.id);
    const selected = this.state.mapSelectedLidId === lid.id;

    let cls = 'pokelid-pin';
    if (collected) cls += ' is-collected';
    else if (wishlisted) cls += ' is-wishlist';
    if (selected) cls += ' is-selected';

    let badge = '';
    if (collected) {
      badge = `<span class="pokelid-pin-badge" style="background:#10b981;">✓</span>`;
    } else if (wishlisted) {
      badge = `<span class="pokelid-pin-badge" style="background:#f59e0b;">★</span>`;
    }

    return L.divIcon({
      html: `<div class="${cls}"><img src="${this.getThumbUrl(lid)}" alt="" loading="lazy" />${badge}</div>`,
      className: '',
      iconSize: [40, 40],
      iconAnchor: [20, 20]
    });
  },

  refreshMapMarkers(shouldFitBounds = false) {
    if (!this._map || !this._clusterGroup) return;

    const filtered = this.getFilteredLids();
    this._clusterGroup.clearLayers();
    this._markersById = {};

    const markers = [];
    filtered.forEach(lid => {
      if (lid.lat == null || lid.lng == null) return;
      const collected = this.isLidCollected(lid.id);
      const marker = L.marker([lid.lat, lid.lng], {
        icon: this.buildMarkerIcon(lid),
        _collected: collected,
        _lidId: lid.id
      });
      marker.on('click', () => {
        this.selectMapLid(lid.id);
      });
      this._markersById[lid.id] = marker;
      markers.push(marker);
    });

    if (typeof this._clusterGroup.addLayers === 'function') {
      this._clusterGroup.addLayers(markers);
    } else {
      markers.forEach(m => this._clusterGroup.addLayer(m));
    }

    // Update floating count badge
    const countEl = document.getElementById('pokelids-map-count');
    if (countEl) {
      countEl.textContent = `顯示 ${filtered.length} 處井蓋`;
    }

    if (shouldFitBounds && markers.length > 0) {
      this.fitMapToFiltered(filtered);
    }
  },

  fitMapToFiltered(filteredList = null) {
    if (!this._map) return;
    const list = filteredList || this.getFilteredLids();
    if (list.length === 0) return;

    const isAllJapan =
      this.state.selectedArea === 'all' &&
      this.state.selectedPref === 'all' &&
      this.state.statusFilter === 'all' &&
      !this.state.searchQuery.trim();

    if (isAllJapan && list.length > 100) {
      this._map.setView([36.2, 137.8], 5, { animate: true });
      return;
    }

    const latLngs = list.filter(l => l.lat != null && l.lng != null).map(l => [l.lat, l.lng]);
    if (latLngs.length === 1) {
      this._map.setView(latLngs[0], 14, { animate: true });
    } else if (latLngs.length > 1) {
      const bounds = L.latLngBounds(latLngs);
      this._map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: true });
    }
  },

  renderUserMarker() {
    if (!this._map || !this.state.userLocation) return;
    if (this._userMarker) {
      this._map.removeLayer(this._userMarker);
    }
    const { lat, lng } = this.state.userLocation;
    this._userMarker = L.marker([lat, lng], {
      icon: L.divIcon({
        html: `<div class="pokelid-user-dot"></div>`,
        className: '',
        iconSize: [16, 16],
        iconAnchor: [8, 8]
      }),
      interactive: false,
      zIndexOffset: 1000
    }).addTo(this._map);
  },

  selectMapLid(lidId) {
    const prevId = this.state.mapSelectedLidId;
    this.state.mapSelectedLidId = String(lidId);

    // Update previous & current marker icons cleanly without rebuilding cluster
    [prevId, this.state.mapSelectedLidId].forEach(id => {
      if (!id || !this._markersById[id]) return;
      const lid = this.state.lids.find(l => l.id === id);
      if (lid) this._markersById[id].setIcon(this.buildMarkerIcon(lid));
    });

    const target = this.state.lids.find(l => l.id === String(lidId));
    if (target && this._map) {
      const curZoom = this._map.getZoom();
      this._map.panTo([target.lat, target.lng], { animate: true });
      if (curZoom < 10) {
        this._map.setZoom(11);
      }
    }

    this.renderMapPreviewDOM();
    if ('vibrate' in navigator) navigator.vibrate(10);
  },

  renderMapPreviewDOM() {
    const container = document.getElementById('pokelids-map-preview');
    if (!container) return;
    container.innerHTML = this.renderMapPreviewCardHTML();
    if (window.lucide) lucide.createIcons();
  },

  // =========================================================================
  // Wishlist Toggle & Photo Check-in Actions (Google Drive + Local)
  // =========================================================================
  async toggleWishlist(lidId, event = null) {
    if (event) event.stopPropagation();
    const sid = String(lidId);
    const existing = this.getWishlistRecordForLid(sid);

    if (existing) {
      // Remove wishlist
      this.state.records = this.state.records.filter(r => r.id !== existing.id);
      this.saveLocalRecords();
      this.refreshAfterRecordChange(sid);
      App.showToast('已從想去清單移除', 'info');

      try {
        await CloudStorage.post('pokelids_delete', { id: existing.id });
        this.state.syncStatus = 'synced';
      } catch (err) {
        console.warn('[Pokelids] Wishlist delete cloud error:', err);
        this.state.syncStatus = err.isNeedsDeploy ? 'needs_setup' : 'offline';
      }
      this.updateSyncBadgeDOM();
    } else {
      // Add wishlist
      const newRec = {
        id: `wish-${sid}-${Date.now()}`,
        lidId: sid,
        userName: this.getCurrentUserName(),
        status: 'wishlist',
        visitedDate: '',
        photos: [],
        createdAt: new Date().toISOString(),
        _pendingSync: true
      };
      this.state.records.unshift(newRec);
      this.saveLocalRecords();
      this.refreshAfterRecordChange(sid);
      if ('vibrate' in navigator) navigator.vibrate(15);
      App.showToast('⭐ 已加入想去清單！', 'success');

      try {
        await CloudStorage.post('pokelids_upsert', {
          record: this.mapRecordToRow(newRec)
        });
        delete newRec._pendingSync;
        this.saveLocalRecords();
        this.state.syncStatus = 'synced';
      } catch (err) {
        console.warn('[Pokelids] Wishlist insert cloud error:', err);
        this.state.syncStatus = err.isNeedsDeploy ? 'needs_setup' : 'offline';
      }
      this.updateSyncBadgeDOM();
    }
  },

  refreshAfterRecordChange(lidId) {
    if (this.state.currentView === 'map') {
      const marker = this._markersById[lidId];
      const lid = this.state.lids.find(l => l.id === lidId);
      if (marker && lid) {
        marker.options._collected = this.isLidCollected(lidId);
        marker.setIcon(this.buildMarkerIcon(lid));
        if (this._clusterGroup && typeof this._clusterGroup.refreshClusters === 'function') {
          this._clusterGroup.refreshClusters(marker);
        }
      }
      this.renderMapPreviewDOM();
    } else {
      this.renderView();
    }
  },

  // Open Check-in Modal (Supports creating a new check-in OR adding photos/@tags to existing record)
  openCheckinModal(lidId, existingRecordId = null) {
    const lid = this.state.lids.find(l => l.id === String(lidId));
    if (!lid) return;

    this.state.checkinTargetLidId = lid.id;
    this.state.checkinEditRecordId = existingRecordId;

    const existing = existingRecordId
      ? this.state.records.find(r => r.id === existingRecordId)
      : null;

    this.state.tempPhotos = existing ? [...(existing.photos || [])] : [];
    this.state.tempTaggedUsers = existing && Array.isArray(existing.taggedUsers)
      ? existing.taggedUsers.map(u => ({ ...u }))
      : [];

    const isGoogle = window.AuthManager && AuthManager.isGoogleLoggedIn();
    const gUser = isGoogle ? AuthManager.getUser() : null;
    const defaultName = existing ? existing.userName : this.getCurrentUserName();
    const defaultDate = (existing && existing.visitedDate)
      ? existing.visitedDate
      : new Date().toISOString().split('T')[0];

    // Refresh registered Google members in background so newly logged-in friends appear
    if (window.AuthManager) {
      AuthManager.fetchMembers(false).then(() => this.updateTagMembersDOM());
    }

    const oldModal = document.getElementById('pokelids-checkin-modal');
    if (oldModal) oldModal.remove();

    const modal = document.createElement('div');
    modal.id = 'pokelids-checkin-modal';
    modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm fade-in p-0 sm:p-4';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
        <!-- Modal Header -->
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div class="flex items-center space-x-3 min-w-0">
            <img src="${this.getThumbUrl(lid)}" alt="" class="w-10 h-10 rounded-full ring-2 ring-emerald-500/40 shrink-0">
            <div class="min-w-0">
              <h3 class="text-sm font-black text-slate-900 dark:text-white truncate">
                ${existing ? '📸 編輯打卡紀錄' : '📸 現場實拍打卡'}
              </h3>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ${this.escapeHtml(lid.prefZh)} · ${this.escapeHtml(lid.city)}
              </p>
            </div>
          </div>
          <button onclick="PokelidsModule.closeCheckinModal()" class="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 tap-scale">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <!-- Modal Body -->
        <div class="p-5 space-y-4 overflow-y-auto">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  打卡人 ${isGoogle && !existing ? '<span class="text-emerald-500">· Google</span>' : ''}
                </label>
                ${!isGoogle && !existing ? `
                  <button type="button" onclick="PokelidsModule.closeCheckinModal(); AuthManager.openAuthModal()" class="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                    Google登入
                  </button>
                ` : ''}
              </div>
              <input
                type="text"
                id="pokelid-checkin-name"
                value="${this.escapeHtml(defaultName)}"
                placeholder="輸入暱稱"
                class="w-full px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">踩點日期</label>
              <input
                type="date"
                id="pokelid-checkin-date"
                value="${this.escapeHtml(defaultDate)}"
                class="w-full px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
          </div>

          <!-- @ Tag Google Signed-in Companions -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                @ 標記同行旅伴 <span class="font-normal text-slate-400">(已登入 Google 成員)</span>
              </label>
              <span id="pokelid-tagged-count" class="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400">
                ${this.state.tempTaggedUsers.length > 0 ? `已標記 ${this.state.tempTaggedUsers.length} 人` : ''}
              </span>
            </div>
            <div id="pokelid-tag-members-wrap" class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
              ${this.renderTagMembersSelectorHTML()}
            </div>
          </div>

          <!-- Real Photo Upload Area (No notes field!) -->
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                現場實拍照片 <span class="font-normal text-slate-400">(最多 3 張，自動壓縮)</span>
              </label>
              <span id="pokelid-photo-count" class="text-[11px] font-extrabold text-emerald-600 dark:text-emerald-400">
                ${this.state.tempPhotos.length} / 3
              </span>
            </div>

            <div id="pokelid-photos-preview" class="grid grid-cols-3 gap-2.5 mb-2.5">
              ${this.renderTempPhotosHTML()}
            </div>

            <label
              id="pokelid-upload-label"
              class="flex flex-col items-center justify-center w-full py-5 px-4 rounded-2xl border-2 border-dashed border-emerald-300/80 dark:border-emerald-700/60 bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer transition tap-scale ${this.state.tempPhotos.length >= 3 ? 'hidden' : ''}"
            >
              <div class="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-1.5">
                <i data-lucide="camera" class="w-5 h-5"></i>
              </div>
              <span class="text-xs font-bold text-emerald-700 dark:text-emerald-300">拍攝或選取現場實拍照</span>
              <span class="text-[10px] text-slate-400 mt-0.5">支援手機相機直接拍攝或相簿選取</span>
              <input
                type="file"
                accept="image/*"
                multiple
                class="hidden"
                onchange="PokelidsModule.handlePhotoUpload(this.files)"
              />
            </label>
          </div>
        </div>

        <!-- Modal Footer -->
        <div class="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2.5 bg-slate-50/70 dark:bg-slate-900/80">
          <button
            onclick="PokelidsModule.closeCheckinModal()"
            class="flex-1 py-3 rounded-2xl bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs tap-scale"
          >
            取消
          </button>
          <button
            id="pokelid-checkin-submit-btn"
            onclick="PokelidsModule.submitCheckin()"
            class="flex-[2] py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center space-x-1.5 tap-scale"
          >
            <i data-lucide="check-circle-2" class="w-4 h-4"></i>
            <span>${existing ? '儲存打卡更新' : '完成打卡並同步雲端'}</span>
          </button>
        </div>
      </div>
    `;

    modal.onclick = (e) => {
      if (e.target === modal) this.closeCheckinModal();
    };

    document.body.appendChild(modal);
    if (window.lucide) lucide.createIcons();
  },

  renderTagMembersSelectorHTML() {
    const allMembers = window.AuthManager ? AuthManager.getMembers() : [];
    const myGoogleId = (window.AuthManager && AuthManager.isGoogleLoggedIn())
      ? String(AuthManager.getUser().googleId)
      : '';

    // Exclude self if currently signed in with Google (unless editing someone else's record)
    const selectable = allMembers.filter(m => String(m.googleId) !== myGoogleId);

    if (selectable.length === 0) {
      return `
        <p class="text-[11px] text-slate-400 text-center py-1">
          ${allMembers.length === 0
            ? '尚無已登入 Google 的成員，請點右上角「登入」後即可被 @ 標記'
            : '目前沒有其他已登入 Google 的同行旅伴，請朋友登入 Google 後即可在此 @ 標記'}
        </p>
      `;
    }

    const selectedIds = new Set((this.state.tempTaggedUsers || []).map(u => String(u.googleId)));

    return `
      <div class="flex flex-wrap gap-1.5">
        ${selectable.map(m => {
          const gid = String(m.googleId);
          const isSelected = selectedIds.has(gid);
          const displayName = m.nickname || m.name || '成員';
          return `
            <button
              type="button"
              onclick="PokelidsModule.toggleTagMember('${this.escapeHtml(gid)}')"
              class="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full text-[11px] font-bold transition tap-scale border ${
                isSelected
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }"
            >
              ${m.avatar
                ? `<img src="${this.escapeHtml(m.avatar)}" alt="" referrerpolicy="no-referrer" class="w-5 h-5 rounded-full object-cover" />`
                : `<span class="w-5 h-5 rounded-full ${isSelected ? 'bg-white/25 text-white' : 'bg-indigo-500/15 text-indigo-600'} text-[9px] font-black flex items-center justify-center">${this.escapeHtml(displayName.slice(0, 1))}</span>`
              }
              <span>@${this.escapeHtml(displayName)}</span>
              ${isSelected ? `<span class="text-[10px] font-black">✓</span>` : ''}
            </button>
          `;
        }).join('')}
      </div>
    `;
  },

  toggleTagMember(googleId) {
    const gid = String(googleId);
    const exists = (this.state.tempTaggedUsers || []).some(u => String(u.googleId) === gid);
    if (exists) {
      this.state.tempTaggedUsers = this.state.tempTaggedUsers.filter(u => String(u.googleId) !== gid);
    } else {
      const member = (window.AuthManager ? AuthManager.getMembers() : []).find(m => String(m.googleId) === gid);
      if (member) {
        this.state.tempTaggedUsers.push({
          googleId: gid,
          name: member.nickname || member.name || '成員',
          avatar: member.avatar || ''
        });
      }
    }
    this.updateTagMembersDOM();
  },

  updateTagMembersDOM() {
    const wrap = document.getElementById('pokelid-tag-members-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderTagMembersSelectorHTML();
    }
    const countEl = document.getElementById('pokelid-tagged-count');
    if (countEl) {
      countEl.textContent = this.state.tempTaggedUsers.length > 0
        ? `已標記 ${this.state.tempTaggedUsers.length} 人`
        : '';
    }
  },

  closeCheckinModal() {
    const modal = document.getElementById('pokelids-checkin-modal');
    if (modal) modal.remove();
    this.state.tempPhotos = [];
    this.state.tempTaggedUsers = [];
    this.state.checkinTargetLidId = null;
    this.state.checkinEditRecordId = null;
  },

  renderTempPhotosHTML() {
    if (!this.state.tempPhotos.length) return '';
    return this.state.tempPhotos.map((src, idx) => `
      <div class="relative aspect-square rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm group">
        <img src="${src}" alt="實拍預覽" class="w-full h-full object-cover cursor-pointer" onclick="PokelidsModule.openLightbox(this.src, '實拍預覽')" />
        <button
          type="button"
          onclick="PokelidsModule.removeTempPhoto(${idx})"
          class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/80 text-white flex items-center justify-center shadow tap-scale"
        >
          <i data-lucide="x" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    `).join('');
  },

  updateTempPhotosDOM() {
    const preview = document.getElementById('pokelid-photos-preview');
    const countEl = document.getElementById('pokelid-photo-count');
    const uploadLbl = document.getElementById('pokelid-upload-label');
    if (preview) preview.innerHTML = this.renderTempPhotosHTML();
    if (countEl) countEl.textContent = `${this.state.tempPhotos.length} / 3`;
    if (uploadLbl) uploadLbl.classList.toggle('hidden', this.state.tempPhotos.length >= 3);
    if (window.lucide) lucide.createIcons();
  },

  removeTempPhoto(idx) {
    this.state.tempPhotos.splice(idx, 1);
    this.updateTempPhotosDOM();
  },

  async handlePhotoUpload(fileList) {
    if (!fileList || !fileList.length) return;
    const remaining = 3 - this.state.tempPhotos.length;
    if (remaining <= 0) {
      App.showToast('每次打卡最多上傳 3 張照片', 'info');
      return;
    }

    const files = Array.from(fileList).slice(0, remaining);
    App.showToast('正在壓縮現場照片...', 'info');

    for (const file of files) {
      try {
        const compressed = await this.compressImage(file, 1000, 0.78);
        this.state.tempPhotos.push(compressed);
        this.updateTempPhotosDOM();
      } catch (err) {
        console.error('[Pokelids] Photo compress failed:', err);
        App.showToast('部分照片處理失敗，請重試', 'error');
      }
    }
  },

  compressImage(file, maxDimension = 1000, quality = 0.78) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        return reject(new Error('Invalid image file'));
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDimension || h > maxDimension) {
            if (w > h) {
              h = Math.round((h * maxDimension) / w);
              w = maxDimension;
            } else {
              w = Math.round((w * maxDimension) / h);
              h = maxDimension;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          let out = canvas.toDataURL('image/webp', quality);
          if (!out || !out.startsWith('data:image/webp')) {
            out = canvas.toDataURL('image/jpeg', quality);
          }
          resolve(out);
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  },

  async submitCheckin() {
    if (this.state.submitting) return;
    const lidId = this.state.checkinTargetLidId;
    if (!lidId) return;

    const name = (document.getElementById('pokelid-checkin-name')?.value || '').trim() || this.getCurrentUserName();
    const visitedDate = document.getElementById('pokelid-checkin-date')?.value || new Date().toISOString().split('T')[0];
    const photos = [...this.state.tempPhotos];
    const taggedUsers = [...(this.state.tempTaggedUsers || [])];
    const editId = this.state.checkinEditRecordId;
    const existing = editId ? this.state.records.find(r => r.id === editId) : null;

    const gUser = (window.AuthManager && AuthManager.isGoogleLoggedIn()) ? AuthManager.getUser() : null;
    const userGoogleId = existing ? (existing.userGoogleId || '') : (gUser ? gUser.googleId : '');
    const userAvatar = existing ? (existing.userAvatar || '') : (gUser ? (gUser.avatar || '') : '');

    this.state.submitting = true;
    const btn = document.getElementById('pokelid-checkin-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i><span>雲端同步中...</span>`;
      if (window.lucide) lucide.createIcons();
    }

    const record = {
      id: editId || `chk-${lidId}-${Date.now()}`,
      lidId: String(lidId),
      userName: name,
      userGoogleId: userGoogleId,
      userAvatar: userAvatar,
      taggedUsers: taggedUsers,
      status: 'collected',
      visitedDate: visitedDate,
      photos: photos,
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      _pendingSync: true
    };

    try {
      const res = await CloudStorage.post('pokelids_upsert', {
        record: this.mapRecordToRow(record)
      });
      if (res && res.record && Array.isArray(res.record.photos)) {
        // Replace base64 with fast Google Drive image URLs!
        record.photos = res.record.photos;
      }
      delete record._pendingSync;
      this.state.syncStatus = 'synced';
      App.showToast(editId ? '✅ 實拍照片已更新至 Google Drive！' : '🎉 打卡成功並已上傳至 Google Drive！', 'success');
    } catch (err) {
      console.warn('[Pokelids] Check-in cloud sync error:', err);
      this.state.syncStatus = err.isNeedsDeploy ? 'needs_setup' : 'offline';
      App.showToast('已儲存於本機（Google Drive 暫時無法連線，稍後可同步）', 'info');
    } finally {
      this.state.submitting = false;
    }

    // Update local state immediately
    if (editId) {
      const idx = this.state.records.findIndex(r => r.id === editId);
      if (idx >= 0) this.state.records[idx] = record;
    } else {
      this.state.records.unshift(record);
    }

    // If this lid was in wishlist, automatically clear wishlist since we collected it!
    const wish = this.getWishlistRecordForLid(lidId);
    if (wish) {
      this.state.records = this.state.records.filter(r => r.id !== wish.id);
      CloudStorage.post('pokelids_delete', { id: wish.id }).catch(() => {});
    }

    this.saveLocalRecords();
    this.closeCheckinModal();
    if ('vibrate' in navigator) navigator.vibrate(25);
    this.refreshAfterRecordChange(lidId);
  },

  deleteCheckin(recordId) {
    const target = this.state.records.find(r => r.id === recordId);
    if (!target) return;

    App.confirm({
      title: '確定要移除這筆打卡紀錄嗎？',
      message: `將移除「${target.userName}」於 ${target.visitedDate || '未知日期'} 的打卡與實拍照片。`,
      confirmText: '確定移除',
      cancelText: '取消',
      isDestructive: true,
      onConfirm: async () => {
        const lidId = target.lidId;
        this.state.records = this.state.records.filter(r => r.id !== recordId);
        this.saveLocalRecords();
        this.refreshAfterRecordChange(lidId);

        try {
          await CloudStorage.post('pokelids_delete', { id: recordId });
          this.state.syncStatus = 'synced';
          App.showToast('✅ 已從 Google Drive 移除打卡紀錄', 'success');
        } catch (err) {
          console.warn('[Pokelids] Delete checkin cloud error:', err);
          App.showToast('已從本機移除（Google Drive 連線異常）', 'info');
        }
        this.updateSyncBadgeDOM();
      }
    });
  },

  // =========================================================================
  // Lightbox & Share / Copy Helpers
  // =========================================================================
  openLightbox(imgUrl, caption = '', lidId = null) {
    const existing = document.getElementById('pokelids-lightbox');
    if (existing) existing.remove();

    const lb = document.createElement('div');
    lb.id = 'pokelids-lightbox';
    lb.className = 'fixed inset-0 z-[70] bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-4 fade-in';
    lb.innerHTML = `
      <button onclick="document.getElementById('pokelids-lightbox')?.remove()" class="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center tap-scale">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
      <img src="${imgUrl}" alt="" class="max-w-full max-h-[75vh] rounded-2xl shadow-2xl object-contain" />
      ${caption ? `<p class="text-xs font-bold text-white/90 mt-4 text-center">${this.escapeHtml(caption)}</p>` : ''}
      ${lidId ? `
        <button onclick="document.getElementById('pokelids-lightbox')?.remove(); PokelidsModule.openDetail('${lidId}')" class="mt-3 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold tap-scale flex items-center space-x-1.5">
          <i data-lucide="map-pin" class="w-3.5 h-3.5"></i>
          <span>前往此井蓋頁面</span>
        </button>
      ` : ''}
    `;
    lb.onclick = (e) => {
      if (e.target === lb) lb.remove();
    };
    document.body.appendChild(lb);
    if (window.lucide) lucide.createIcons();
  },

  copyText(text, successMsg = '已複製到剪貼簿') {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text)
        .then(() => App.showToast(successMsg, 'success'))
        .catch(() => this.fallbackCopy(text, successMsg));
    } else {
      this.fallbackCopy(text, successMsg);
    }
  },

  fallbackCopy(text, successMsg) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      App.showToast(successMsg, 'success');
    } catch (e) {
      App.showToast('複製失敗', 'error');
    }
  },

  shareLidLink(lidId) {
    const lid = this.state.lids.find(l => l.id === String(lidId));
    const base = window.location.href.split('#')[0];
    const url = `${base}#pokelids/${encodeURIComponent(lidId)}`;
    const title = lid ? `寶可夢井蓋｜${lid.prefZh} ${lid.city}` : '寶可夢井蓋';
    this.copyText(url, `🔗 已複製「${title}」頁面連結！`);
  },

  // =========================================================================
  // Main Render Entry
  // =========================================================================
  render() {
    this.init();

    // Schedule map mount if entering map view
    if (this.state.currentView === 'map' && this.state.dataLoaded) {
      requestAnimationFrame(() => this.mountMap());
    }

    if (this.state.dataLoading && !this.state.dataLoaded) {
      return this.renderLoadingView();
    }

    if (this.state.dataError && !this.state.dataLoaded) {
      return `
        <div class="pb-24 fade-in">
          ${this.renderTopBar()}
          <div class="mt-10 p-6 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-center space-y-3">
            <div class="text-3xl">⚠️</div>
            <p class="text-sm font-bold text-slate-800 dark:text-white">${this.escapeHtml(this.state.dataError)}</p>
            <button onclick="PokelidsModule.loadDataset()" class="px-5 py-2.5 rounded-2xl bg-rose-600 text-white text-xs font-bold tap-scale">
              重新載入
            </button>
          </div>
        </div>
      `;
    }

    if (this.state.currentView === 'detail') {
      return this.renderDetailView();
    }

    return `
      <div class="pb-24 space-y-3 fade-in">
        ${this.renderTopBar()}
        ${this.renderSubTabs()}
        ${this.state.currentView === 'map' ? this.renderMapView() : ''}
        ${this.state.currentView === 'list' ? this.renderListView() : ''}
        ${this.state.currentView === 'collection' ? this.renderCollectionView() : ''}
      </div>
    `;
  },

  renderView() {
    const container = document.getElementById('module-content');
    if (!container || App.activeTab !== 'pokelids') return;
    container.innerHTML = this.render();
    if (window.lucide) lucide.createIcons();
  },

  renderLoadingView() {
    return `
      <div class="pb-24 fade-in">
        ${this.renderTopBar()}
        <div class="mt-14 flex flex-col items-center justify-center space-y-3 text-slate-400">
          <div class="w-12 h-12 rounded-full border-4 border-rose-500/20 border-t-rose-500 animate-spin"></div>
          <p class="text-xs font-bold">正在載入全日本寶可夢井蓋資料...</p>
        </div>
      </div>
    `;
  },

  renderTopBar() {
    const stats = this.getStats();
    return `
      <div class="flex items-center justify-between pt-0.5">
        <div class="flex items-center space-x-2.5 min-w-0">
          <button
            onclick="PokelidsModule.destroyMap(); App.switchTab('dashboard')"
            class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale shrink-0"
            title="返回首頁"
          >
            <i data-lucide="chevron-left" class="w-5 h-5"></i>
          </button>
          <div class="min-w-0">
            <h1 class="text-base font-black text-slate-900 dark:text-white tracking-tight truncate flex items-center gap-1.5">
              <span>寶可夢井蓋圖鑑</span>
            </h1>
            <p class="text-[10px] font-semibold text-slate-400 truncate">
              全日本 ${stats.totalLids || 496} 處 · 已收集 ${stats.collectedCount} 處
            </p>
          </div>
        </div>

        <button
          id="pokelids-sync-btn"
          onclick="PokelidsModule.syncWithCloud(true)"
          class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center shadow-sm tap-scale shrink-0"
          title="同步雲端打卡紀錄"
        >
          ${this.renderSyncIconHTML()}
        </button>
      </div>
    `;
  },

  renderSubTabs() {
    const tabs = [
      { id: 'map', label: '地圖探索', icon: 'map' },
      { id: 'list', label: '圖鑑列表', icon: 'layout-grid' },
      { id: 'collection', label: '收集冊', icon: 'trophy' }
    ];
    return `
      <div class="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/50 dark:border-slate-700/50">
        ${tabs.map(t => {
          const active = this.state.currentView === t.id;
          return `
            <button
              onclick="PokelidsModule.switchSubTab('${t.id}')"
              class="py-2 px-2 rounded-xl text-xs font-extrabold flex items-center justify-center space-x-1.5 transition-all tap-scale ${
                active
                  ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-sm'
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

  // =========================================================================
  // Shared Search & Filter Controls (Map + List)
  // =========================================================================
  renderSearchAndFiltersHTML() {
    return `
      <div class="space-y-2">
        <!-- Search Input -->
        <div class="relative">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="text"
            id="pokelids-search-input"
            value="${this.escapeHtml(this.state.searchQuery)}"
            oninput="PokelidsModule.handleSearchInput(this.value)"
            placeholder="搜尋寶可夢(繁中/日/英)、縣市或地點..."
            class="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-400 shadow-sm"
          />
          <button
            id="pokelids-search-clear"
            onclick="PokelidsModule.clearSearch()"
            class="${this.state.searchQuery ? '' : 'hidden'} absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center tap-scale"
          >
            <i data-lucide="x" class="w-3.5 h-3.5"></i>
          </button>
        </div>

        <!-- Area / Prefecture / Status Pills -->
        <div id="pokelids-filter-pills-wrap" class="space-y-1.5">
          ${this.renderFilterPillsHTML()}
        </div>
      </div>
    `;
  },

  renderFilterPillsHTML() {
    const areasHtml = this.AREAS.map(a => {
      const active = this.state.selectedArea === a.id;
      return `
        <button
          onclick="PokelidsModule.selectArea('${a.id}')"
          class="shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold transition tap-scale ${
            active
              ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
          }"
        >
          ${a.name}
        </button>
      `;
    }).join('');

    let prefsHtml = '';
    if (this.state.selectedArea !== 'all') {
      const prefs = this.getPrefecturesInArea(this.state.selectedArea);
      if (prefs.length > 1) {
        prefsHtml = `
          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              onclick="PokelidsModule.selectPref('all')"
              class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
                this.state.selectedPref === 'all'
                  ? 'bg-slate-800 dark:bg-white text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400'
              }"
            >
              全部縣市
            </button>
            ${prefs.map(p => {
              const active = this.state.selectedPref === p.slug;
              return `
                <button
                  onclick="PokelidsModule.selectPref('${p.slug}')"
                  class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
                    active
                      ? 'bg-slate-800 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400'
                  }"
                >
                  ${p.zh} (${p.count})
                </button>
              `;
            }).join('')}
          </div>
        `;
      }
    }

    const statuses = [
      { id: 'all', label: '全部狀態' },
      { id: 'collected', label: '✅ 已收集' },
      { id: 'uncollected', label: '⭕ 未收集' },
      { id: 'wishlist', label: '⭐ 想去清單' }
    ];

    const statusHtml = statuses.map(s => {
      const active = this.state.statusFilter === s.id;
      return `
        <button
          onclick="PokelidsModule.selectStatusFilter('${s.id}')"
          class="shrink-0 px-2.5 py-1 rounded-xl text-[10px] font-bold transition tap-scale ${
            active
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-white/80 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700/60'
          }"
        >
          ${s.label}
        </button>
      `;
    }).join('');

    return `
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
        ${areasHtml}
      </div>
      ${prefsHtml}
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        ${statusHtml}
      </div>
    `;
  },

  // =========================================================================
  // View 1: Interactive Map View
  // =========================================================================
  renderMapView() {
    const filteredCount = this.getFilteredLids().length;
    return `
      <div class="space-y-3">
        ${this.renderSearchAndFiltersHTML()}

        <!-- Interactive Map Container -->
        <div class="relative rounded-3xl overflow-hidden border border-slate-200/80 dark:border-slate-700/80 shadow-lg bg-slate-200 dark:bg-slate-900">
          <div id="pokelids-map" class="w-full h-[50vh] min-h-[330px] max-h-[480px]"></div>

          <!-- Top-Left Count Pill -->
          <div class="absolute top-3 left-3 z-[20] pointer-events-none">
            <div class="px-3 py-1.5 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-md border border-slate-200/60 dark:border-slate-700/60 text-[11px] font-extrabold text-slate-800 dark:text-slate-100 flex items-center space-x-1.5">
              <span class="w-2 h-2 rounded-full bg-rose-500"></span>
              <span id="pokelids-map-count">顯示 ${filteredCount} 處井蓋</span>
            </div>
          </div>

          <!-- Bottom-Right Floating Map Controls -->
          <div class="absolute bottom-3 right-3 z-[20] flex flex-col gap-2">
            <button
              onclick="PokelidsModule.toggleMapStyle()"
              class="w-10 h-10 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 tap-scale"
              title="切換地圖圖層（OSM / 日本地理院）"
            >
              <i data-lucide="layers" class="w-4 h-4"></i>
            </button>
            <button
              onclick="PokelidsModule.locateUser(true)"
              class="w-10 h-10 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-blue-600 dark:text-blue-400 tap-scale"
              title="定位我的位置"
            >
              <i data-lucide="locate-fixed" class="w-5 h-5"></i>
            </button>
            <button
              onclick="PokelidsModule.fitMapToFiltered()"
              class="w-10 h-10 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 tap-scale"
              title="縮放至全部結果"
            >
              <i data-lucide="maximize-2" class="w-4 h-4"></i>
            </button>
          </div>
        </div>

        <!-- Bottom Selected Preview Card -->
        <div id="pokelids-map-preview">
          ${this.renderMapPreviewCardHTML()}
        </div>
      </div>
    `;
  },

  renderMapPreviewCardHTML() {
    const lid = this.state.mapSelectedLidId
      ? this.state.lids.find(l => l.id === this.state.mapSelectedLidId)
      : null;

    if (!lid) {
      return `
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 shadow-sm flex items-center justify-between gap-3">
          <div class="flex items-center space-x-3">
            <div class="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-500 flex items-center justify-center shrink-0">
              <i data-lucide="hand" class="w-5 h-5"></i>
            </div>
            <div>
              <p class="text-xs font-extrabold text-slate-800 dark:text-white">滑動地圖並點擊圓形井蓋</p>
              <p class="text-[11px] text-slate-400">可即時預覽寶可夢、一鍵導航或拍照打卡</p>
            </div>
          </div>
          <button
            onclick="PokelidsModule.locateUser(true)"
            class="shrink-0 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 text-[11px] font-bold tap-scale"
          >
            找附近
          </button>
        </div>
      `;
    }

    const collected = this.isLidCollected(lid.id);
    const wishlisted = this.isLidWishlisted(lid.id);
    const photosCount = this.getLidPhotos(lid.id).length;
    const dist = this.getDistanceFromUser(lid);
    const pokemonText = lid.pokemon.map(p => p.zh).join(' · ');

    return `
      <div class="p-3.5 rounded-3xl bg-white dark:bg-slate-800/95 border border-slate-200/80 dark:border-slate-700/80 shadow-md space-y-3 fade-in">
        <div class="flex items-center gap-3">
          <div class="relative shrink-0 cursor-pointer" onclick="PokelidsModule.openDetail('${lid.id}')">
            <img
              src="${this.getThumbUrl(lid)}"
              alt="${this.escapeHtml(lid.city)}"
              class="w-16 h-16 rounded-full object-cover ring-4 ${collected ? 'ring-emerald-400/60' : wishlisted ? 'ring-amber-400/60' : 'ring-slate-100 dark:ring-slate-700'} shadow-md"
            />
            ${collected ? `<span class="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white dark:border-slate-800">✓</span>` : ''}
          </div>

          <div class="flex-1 min-w-0 cursor-pointer" onclick="PokelidsModule.openDetail('${lid.id}')">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-2 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 text-[10px] font-extrabold">
                ${this.escapeHtml(lid.prefZh)}
              </span>
              <span class="text-xs font-black text-slate-900 dark:text-white truncate">
                ${this.escapeHtml(lid.city)}
              </span>
              ${dist != null ? `<span class="text-[10px] font-bold text-blue-600 dark:text-blue-400">📍 ${this.formatDistance(dist)}</span>` : ''}
            </div>
            <p class="text-xs font-bold text-slate-700 dark:text-slate-200 mt-1 truncate">
              ${this.escapeHtml(pokemonText)}
            </p>
            <p class="text-[10px] text-slate-400 truncate mt-0.5">
              ${this.escapeHtml(lid.address)}
              ${photosCount > 0 ? ` · 📸 ${photosCount} 張實拍` : ''}
            </p>
          </div>

          <button
            onclick="PokelidsModule.toggleWishlist('${lid.id}', event)"
            class="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 tap-scale transition ${
              wishlisted
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-500'
                : 'bg-slate-100 dark:bg-slate-700/70 text-slate-400'
            }"
            title="${wishlisted ? '移出想去清單' : '加入想去清單'}"
          >
            <i data-lucide="star" class="w-4 h-4 ${wishlisted ? 'fill-current' : ''}"></i>
          </button>
        </div>

        <!-- Quick Action Buttons -->
        <div class="grid grid-cols-2 gap-2">
          <a
            href="${this.getGoogleMapsNavUrl(lid)}"
            target="_blank"
            rel="noopener noreferrer"
            class="py-2.5 px-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center justify-center space-x-1.5 shadow-sm shadow-blue-600/25 tap-scale"
          >
            <i data-lucide="navigation" class="w-3.5 h-3.5"></i>
            <span>Google Maps 導航</span>
          </a>
          <button
            onclick="PokelidsModule.openDetail('${lid.id}')"
            class="py-2.5 px-3 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-extrabold flex items-center justify-center space-x-1.5 shadow-sm tap-scale"
          >
            <i data-lucide="${collected ? 'camera' : 'eye'}" class="w-3.5 h-3.5"></i>
            <span>${collected ? '看實拍 / 詳情' : '查看詳情 / 打卡'}</span>
          </button>
        </div>
      </div>
    `;
  },

  // =========================================================================
  // View 2: Grid List View
  // =========================================================================
  renderListView() {
    return `
      <div class="space-y-3">
        ${this.renderSearchAndFiltersHTML()}
        <div id="pokelids-list-grid-wrap">
          ${this.renderListGridHTML()}
        </div>
      </div>
    `;
  },

  renderListGridDOM() {
    const wrap = document.getElementById('pokelids-list-grid-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderListGridHTML();
      if (window.lucide) lucide.createIcons();
    }
  },

  renderListGridHTML() {
    const filtered = this.getFilteredLids();
    const visible = filtered.slice(0, this.state.listLimit);
    const remaining = filtered.length - visible.length;

    const sortOptions = [
      { id: 'newest', label: '最新登場' },
      { id: 'id', label: '官方編號' },
      { id: 'distance', label: '📍 離我最近' }
    ];

    const headerBar = `
      <div class="flex items-center justify-between pt-0.5 pb-2">
        <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
          共找到 <span class="text-slate-900 dark:text-white font-black">${filtered.length}</span> 處井蓋
        </span>
        <div class="flex items-center gap-1">
          ${sortOptions.map(o => `
            <button
              onclick="PokelidsModule.selectSort('${o.id}')"
              class="px-2 py-1 rounded-lg text-[10px] font-bold transition tap-scale ${
                this.state.sortBy === o.id
                  ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                  : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
              }"
            >
              ${o.label}
            </button>
          `).join('')}
        </div>
      </div>
    `;

    if (filtered.length === 0) {
      return `
        ${headerBar}
        <div class="py-12 px-4 rounded-3xl bg-white dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 text-center space-y-2">
          <div class="text-3xl">🔍</div>
          <p class="text-xs font-extrabold text-slate-700 dark:text-slate-200">找不到符合條件的寶可夢井蓋</p>
          <p class="text-[11px] text-slate-400">試著清除搜尋關鍵字或切換地區篩選</p>
        </div>
      `;
    }

    const cardsHtml = visible.map(lid => {
      const collected = this.isLidCollected(lid.id);
      const wishlisted = this.isLidWishlisted(lid.id);
      const photosCount = this.getLidPhotos(lid.id).length;
      const dist = this.getDistanceFromUser(lid);
      const mainPokemon = lid.pokemon.slice(0, 3).map(p => p.zh).join('、') + (lid.pokemon.length > 3 ? ` 等${lid.pokemon.length}隻` : '');

      return `
        <div
          onclick="PokelidsModule.openDetail('${lid.id}')"
          class="relative rounded-3xl bg-white dark:bg-slate-800/90 border ${
            collected
              ? 'border-emerald-300/80 dark:border-emerald-700/70'
              : 'border-slate-200/80 dark:border-slate-700/70'
          } p-3 shadow-sm hover:shadow-md transition cursor-pointer tap-scale flex flex-col items-center text-center"
        >
          <!-- Top Badges -->
          <div class="w-full flex items-center justify-between mb-1.5">
            <span class="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-700/80 text-[10px] font-extrabold text-slate-600 dark:text-slate-300 truncate max-w-[72%]">
              ${this.escapeHtml(lid.prefZh)}
            </span>
            <button
              onclick="PokelidsModule.toggleWishlist('${lid.id}', event)"
              class="w-6 h-6 rounded-full flex items-center justify-center ${
                collected
                  ? 'bg-emerald-500 text-white'
                  : wishlisted
                    ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-500'
                    : 'text-slate-300 dark:text-slate-600 hover:text-amber-400'
              }"
              title="${collected ? '已收集' : wishlisted ? '移出想去' : '加入想去'}"
            >
              ${collected
                ? `<i data-lucide="check" class="w-3.5 h-3.5 stroke-[3]"></i>`
                : `<i data-lucide="star" class="w-3.5 h-3.5 ${wishlisted ? 'fill-current' : ''}"></i>`
              }
            </button>
          </div>

          <!-- Round Manhole Cover Artwork -->
          <div class="relative my-1">
            <img
              src="${this.getThumbUrl(lid)}"
              alt="${this.escapeHtml(lid.city)}"
              loading="lazy"
              class="w-24 h-24 rounded-full object-cover ring-4 ${
                collected ? 'ring-emerald-400/50' : 'ring-slate-100 dark:ring-slate-700/80'
              } shadow-md bg-slate-100 dark:bg-slate-700"
            />
            ${photosCount > 0 ? `
              <span class="absolute -bottom-1 right-0 px-1.5 py-0.5 rounded-full bg-slate-900/85 text-white text-[9px] font-bold flex items-center gap-0.5 shadow">
                📸 ${photosCount}
              </span>
            ` : ''}
          </div>

          <!-- Info -->
          <h3 class="text-xs font-black text-slate-900 dark:text-white mt-2 line-clamp-1">
            ${this.escapeHtml(lid.city)}
          </h3>
          <p class="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mt-0.5 line-clamp-1">
            ${this.escapeHtml(mainPokemon)}
          </p>

          <!-- Footer Distance / Nav -->
          <div class="w-full mt-2 pt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between text-[10px]">
            <span class="text-slate-400 font-semibold truncate">
              ${dist != null ? `📍 ${this.formatDistance(dist)}` : `#${lid.id}`}
            </span>
            <a
              href="${this.getGoogleMapsNavUrl(lid)}"
              target="_blank"
              rel="noopener noreferrer"
              onclick="event.stopPropagation()"
              class="text-blue-600 dark:text-blue-400 font-extrabold flex items-center gap-0.5 hover:underline"
            >
              <i data-lucide="navigation" class="w-3 h-3"></i>
              <span>導航</span>
            </a>
          </div>
        </div>
      `;
    }).join('');

    return `
      ${headerBar}
      <div class="grid grid-cols-2 gap-2.5">
        ${cardsHtml}
      </div>
      ${remaining > 0 ? `
        <button
          onclick="PokelidsModule.loadMoreList()"
          class="mt-3 w-full py-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs font-extrabold text-slate-700 dark:text-slate-200 shadow-sm tap-scale"
        >
          載入更多井蓋（還有 ${remaining} 處）
        </button>
      ` : ''}
    `;
  },

  // =========================================================================
  // View 3: Collection Album (已收集井蓋圖鑑、想去清單、各縣市原地展開進度)
  // =========================================================================
  selectCollectionPrefFilter(prefSlug) {
    this.state.collectionPrefFilter = prefSlug;
    const wrap = document.getElementById('pokelids-collected-list-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderCollectedLidsSectionHTML(this.getStats());
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  toggleCollectionPrefExpand(prefSlug) {
    this.state.expandedPrefSlug = (this.state.expandedPrefSlug === prefSlug) ? null : prefSlug;
    const wrap = document.getElementById('pokelids-pref-progress-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderPrefProgressSectionHTML(this.getStats());
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  getCollectedLidsSorted(stats) {
    const list = this.state.lids
      .filter(l => stats.collectedIds.has(l.id))
      .map(lid => {
        const checkins = this.getCheckinsForLid(lid.id);
        const latest = checkins[0] || null;
        const photos = this.getLidPhotos(lid.id);
        return {
          lid,
          checkins,
          latest,
          photos,
          sortKey: latest ? (latest.visitedDate || latest.createdAt || '') : ''
        };
      });
    list.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    return list;
  },

  renderCollectedLidsSectionHTML(stats) {
    const allCollected = this.getCollectedLidsSorted(stats);

    if (allCollected.length === 0) {
      return `
        <div class="space-y-2">
          <h2 class="text-xs font-black text-slate-800 dark:text-white px-1">
            ✅ 已收集的寶可夢井蓋 <span class="text-[10px] font-bold text-slate-400">(0)</span>
          </h2>
          <div class="p-6 rounded-3xl bg-white dark:bg-slate-800/70 border border-dashed border-slate-200 dark:border-slate-700 text-center space-y-2">
            <div class="text-2xl">🗺️</div>
            <p class="text-xs font-extrabold text-slate-700 dark:text-slate-200">目前還沒有已收集的井蓋</p>
            <p class="text-[11px] text-slate-400">在地圖或列表中點開井蓋並按「現場實拍打卡」，收集到的井蓋就會顯示在這裡！</p>
          </div>
        </div>
      `;
    }

    // Build prefecture filter pills for collected lids (only if > 1 prefecture collected)
    const prefCounts = {};
    allCollected.forEach(item => {
      const slug = item.lid.prefSlug;
      if (!prefCounts[slug]) {
        prefCounts[slug] = { slug, zh: item.lid.prefZh, count: 0 };
      }
      prefCounts[slug].count++;
    });
    const collectedPrefs = Object.values(prefCounts).sort((a, b) => b.count - a.count);

    // Reset filter if current filtered prefecture no longer has collected items
    if (this.state.collectionPrefFilter !== 'all' && !prefCounts[this.state.collectionPrefFilter]) {
      this.state.collectionPrefFilter = 'all';
    }

    const visibleItems = (this.state.collectionPrefFilter === 'all')
      ? allCollected
      : allCollected.filter(item => item.lid.prefSlug === this.state.collectionPrefFilter);

    const pillsHtml = collectedPrefs.length > 1 ? `
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button
          onclick="PokelidsModule.selectCollectionPrefFilter('all')"
          class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
            this.state.collectionPrefFilter === 'all'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
          }"
        >
          全部 (${allCollected.length})
        </button>
        ${collectedPrefs.map(p => `
          <button
            onclick="PokelidsModule.selectCollectionPrefFilter('${p.slug}')"
            class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
              this.state.collectionPrefFilter === p.slug
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
            }"
          >
            ${this.escapeHtml(p.zh)} (${p.count})
          </button>
        `).join('')}
      </div>
    ` : '';

    return `
      <div class="space-y-2.5">
        <div class="flex items-center justify-between px-1">
          <h2 class="text-xs font-black text-slate-800 dark:text-white flex items-center gap-1.5">
            <span>✅ 已收集的寶可夢井蓋</span>
            <span class="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">(${allCollected.length})</span>
          </h2>
          <span class="text-[10px] font-semibold text-slate-400">依打卡時間排序</span>
        </div>

        ${pillsHtml}

        <div class="space-y-2.5">
          ${visibleItems.map(({ lid, latest, photos, checkins }) => {
            const pokemonText = lid.pokemon.map(p => p.zh).join(' · ');
            return `
              <div
                onclick="PokelidsModule.openDetail('${lid.id}')"
                class="p-3.5 rounded-3xl bg-white dark:bg-slate-800/90 border border-emerald-200/80 dark:border-emerald-800/60 shadow-sm hover:shadow-md transition cursor-pointer tap-scale space-y-2.5"
              >
                <div class="flex items-center gap-3">
                  <div class="relative shrink-0">
                    <img
                      src="${this.getThumbUrl(lid)}"
                      alt="${this.escapeHtml(lid.city)}"
                      loading="lazy"
                      class="w-14 h-14 rounded-full object-cover ring-[3px] ring-emerald-400/70 shadow-sm bg-slate-100 dark:bg-slate-700"
                    />
                    <span class="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white dark:border-slate-800">✓</span>
                  </div>

                  <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">
                        ${this.escapeHtml(lid.prefZh)}
                      </span>
                      <span class="text-xs font-black text-slate-900 dark:text-white truncate">
                        ${this.escapeHtml(lid.city)}
                      </span>
                      <span class="text-[10px] font-semibold text-slate-400">#${lid.id}</span>
                    </div>

                    <p class="text-xs font-bold text-rose-600 dark:text-rose-400 mt-0.5 truncate">
                      ${this.escapeHtml(pokemonText)}
                    </p>

                    <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px] text-slate-400 font-semibold">
                      ${latest ? `<span>📅 ${this.escapeHtml(latest.visitedDate || '已打卡')}</span>` : ''}
                      ${latest ? `<span>· ${this.escapeHtml(latest.userName)}${checkins.length > 1 ? ` 等 ${checkins.length} 筆` : ''}</span>` : ''}
                      ${(latest && Array.isArray(latest.taggedUsers) && latest.taggedUsers.length > 0) ? `
                        <span class="text-indigo-500 dark:text-indigo-400 font-bold">
                          · ${latest.taggedUsers.map(u => '@' + this.escapeHtml(u.name)).join(' ')}
                        </span>
                      ` : ''}
                    </div>
                  </div>

                  <i data-lucide="chevron-right" class="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0"></i>
                </div>

                ${photos.length > 0 ? `
                  <div class="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60 overflow-x-auto no-scrollbar">
                    ${photos.slice(0, 4).map(p => {
                      const cap = `${lid.prefZh} ${lid.city} · ${p.userName} (${p.visitedDate || ''})`;
                      return `
                        <div
                          onclick="event.stopPropagation(); PokelidsModule.openLightbox(this.querySelector('img').src, this.dataset.caption, '${lid.id}')"
                          data-caption="${this.escapeHtml(cap)}"
                          class="w-16 h-16 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-700 shrink-0 shadow-sm tap-scale"
                        >
                          <img src="${p.src}" alt="現場實拍照" loading="lazy" class="w-full h-full object-cover" />
                        </div>
                      `;
                    }).join('')}
                    ${photos.length > 4 ? `
                      <span class="shrink-0 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-700 text-[10px] font-bold text-slate-500 dark:text-slate-300">
                        +${photos.length - 4} 張
                      </span>
                    ` : ''}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  },

  renderPrefProgressSectionHTML(stats) {
    return `
      <div class="space-y-2">
        <div class="flex items-center justify-between px-1">
          <h2 class="text-xs font-black text-slate-800 dark:text-white">
            🇯🇵 各都道府縣制霸進度
          </h2>
          <span class="text-[10px] font-semibold text-slate-400">點縣市展開圖鑑</span>
        </div>
        <div class="grid grid-cols-1 gap-2">
          ${stats.prefStats.map(p => {
            const pPct = Math.round((p.collected / p.total) * 100);
            const isComplete = p.collected > 0 && p.collected === p.total;
            const isExpanded = this.state.expandedPrefSlug === p.prefSlug;
            const prefLids = isExpanded
              ? this.state.lids
                  .filter(l => l.prefSlug === p.prefSlug)
                  .sort((a, b) => Number(this.isLidCollected(b.id)) - Number(this.isLidCollected(a.id)))
              : [];

            return `
              <div class="rounded-2xl bg-white dark:bg-slate-800/85 border ${
                isComplete ? 'border-amber-400/80 dark:border-amber-600/70' : 'border-slate-200/80 dark:border-slate-700/70'
              } shadow-sm overflow-hidden">
                <button
                  onclick="PokelidsModule.toggleCollectionPrefExpand('${p.prefSlug}')"
                  class="w-full p-3 text-left tap-scale space-y-1.5"
                >
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
                      <span>${this.escapeHtml(p.prefZh)}</span>
                      ${isComplete ? `<span class="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 text-[9px] font-black">👑 制霸</span>` : ''}
                    </span>
                    <span class="flex items-center gap-1.5">
                      <span class="font-bold ${p.collected > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}">
                        ${p.collected} / ${p.total}
                      </span>
                      <i data-lucide="${isExpanded ? 'chevron-up' : 'chevron-down'}" class="w-3.5 h-3.5 text-slate-400"></i>
                    </span>
                  </div>
                  <div class="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
                    <div class="h-full rounded-full ${isComplete ? 'bg-amber-400' : 'bg-emerald-500'}" style="width:${pPct}%"></div>
                  </div>
                </button>

                ${isExpanded ? `
                  <div class="px-3 pb-3 pt-1 border-t border-slate-100 dark:border-slate-700/60 space-y-2.5 fade-in">
                    <div class="grid grid-cols-3 gap-2">
                      ${prefLids.map(lid => {
                        const got = this.isLidCollected(lid.id);
                        return `
                          <button
                            onclick="PokelidsModule.openDetail('${lid.id}')"
                            class="p-2 rounded-2xl border ${
                              got
                                ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-300/70 dark:border-emerald-700/60'
                                : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/60 dark:border-slate-700/50'
                            } flex flex-col items-center text-center tap-scale"
                          >
                            <div class="relative">
                              <img
                                src="${this.getThumbUrl(lid)}"
                                alt="${this.escapeHtml(lid.city)}"
                                loading="lazy"
                                class="w-14 h-14 rounded-full object-cover ${
                                  got ? 'ring-2 ring-emerald-500' : 'opacity-45 grayscale'
                                }"
                              />
                              ${got ? `<span class="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-500 text-white text-[9px] font-black flex items-center justify-center border border-white dark:border-slate-800">✓</span>` : ''}
                            </div>
                            <span class="text-[10px] font-extrabold ${got ? 'text-slate-900 dark:text-white' : 'text-slate-400'} mt-1.5 line-clamp-1">
                              ${this.escapeHtml(lid.city)}
                            </span>
                            <span class="text-[9px] ${got ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-slate-400'} line-clamp-1">
                              ${this.escapeHtml(lid.pokemon.map(x => x.zh).join('·'))}
                            </span>
                          </button>
                        `;
                      }).join('')}
                    </div>

                    <button
                      onclick="PokelidsModule.filterByPrefectureAndShow('${p.prefSlug}', '${p.area}', 'map')"
                      class="w-full py-2 rounded-xl bg-slate-100 dark:bg-slate-700/70 text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1.5 tap-scale"
                    >
                      <i data-lucide="map" class="w-3.5 h-3.5"></i>
                      <span>在地圖查看${this.escapeHtml(p.prefZh)}全部 ${p.total} 處井蓋</span>
                    </button>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  },

  renderCollectionView() {
    const stats = this.getStats();
    const pct = stats.totalLids > 0 ? ((stats.collectedCount / stats.totalLids) * 100).toFixed(1) : '0.0';
    const wishlistLids = this.state.lids.filter(l => stats.wishlistIds.has(l.id));

    return `
      <div class="space-y-4">
        <!-- Hero Progress Card -->
        <div class="p-5 rounded-3xl bg-gradient-to-br from-rose-600 via-red-600 to-slate-900 text-white shadow-xl shadow-rose-900/20 space-y-4">
          <div class="flex items-start justify-between">
            <div>
              <p class="text-[11px] font-bold text-rose-100/90 uppercase tracking-wider">全日本井蓋制霸進度</p>
              <div class="flex items-baseline gap-2 mt-1">
                <span class="text-3xl font-black tracking-tight">${stats.collectedCount}</span>
                <span class="text-sm font-bold text-white/70">/ ${stats.totalLids} 處</span>
              </div>
            </div>
            <div class="px-3 py-1.5 rounded-2xl bg-white/15 backdrop-blur-md text-xs font-black">
              ${pct}%
            </div>
          </div>

          <div class="w-full h-2.5 rounded-full bg-black/25 overflow-hidden">
            <div class="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-400 transition-all duration-500" style="width:${Math.min(100, parseFloat(pct))}%"></div>
          </div>

          <div class="grid grid-cols-3 gap-2 pt-1">
            <div class="p-2.5 rounded-2xl bg-white/10 backdrop-blur-sm text-center">
              <div class="text-base font-black">${stats.visitedPrefsCount} <span class="text-[10px] font-normal text-white/70">/ ${stats.totalPrefsCount}</span></div>
              <div class="text-[10px] text-white/80 font-semibold mt-0.5">已踩點縣市</div>
            </div>
            <div class="p-2.5 rounded-2xl bg-white/10 backdrop-blur-sm text-center">
              <div class="text-base font-black">${stats.totalPhotos}</div>
              <div class="text-[10px] text-white/80 font-semibold mt-0.5">現場實拍照</div>
            </div>
            <div class="p-2.5 rounded-2xl bg-white/10 backdrop-blur-sm text-center">
              <div class="text-base font-black">${stats.wishlistCount}</div>
              <div class="text-[10px] text-white/80 font-semibold mt-0.5">想去清單</div>
            </div>
          </div>
        </div>

        <!-- Primary Section: Collected Poké Lids List -->
        <div id="pokelids-collected-list-wrap">
          ${this.renderCollectedLidsSectionHTML(stats)}
        </div>

        <!-- Wishlist Section -->
        <div class="space-y-2">
          <div class="flex items-center justify-between px-1">
            <h2 class="text-xs font-black text-slate-800 dark:text-white flex items-center gap-1.5">
              <span>⭐ 我的想去清單</span>
              <span class="text-[10px] font-bold text-slate-400">(${wishlistLids.length})</span>
            </h2>
          </div>

          ${wishlistLids.length === 0 ? `
            <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 text-center text-[11px] text-slate-400">
              在地圖或列表中點擊「⭐」即可將想去的井蓋加入行程清單
            </div>
          ` : `
            <div class="space-y-2">
              ${wishlistLids.map(lid => `
                <div onclick="PokelidsModule.openDetail('${lid.id}')" class="p-3 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 shadow-sm flex items-center gap-3 cursor-pointer tap-scale">
                  <img src="${this.getThumbUrl(lid)}" alt="" class="w-12 h-12 rounded-full ring-2 ring-amber-400/50 shrink-0" />
                  <div class="flex-1 min-w-0">
                    <div class="text-xs font-black text-slate-900 dark:text-white truncate">${this.escapeHtml(lid.prefZh)} · ${this.escapeHtml(lid.city)}</div>
                    <div class="text-[11px] font-semibold text-rose-600 dark:text-rose-400 truncate">${this.escapeHtml(lid.pokemon.map(p => p.zh).join('、'))}</div>
                  </div>
                  <a
                    href="${this.getGoogleMapsNavUrl(lid)}"
                    target="_blank"
                    rel="noopener noreferrer"
                    onclick="event.stopPropagation()"
                    class="px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 text-[11px] font-extrabold shrink-0 tap-scale"
                  >
                    導航
                  </a>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <!-- Prefecture Completion Progress (Inline Expandable Album) -->
        <div id="pokelids-pref-progress-wrap">
          ${this.renderPrefProgressSectionHTML(stats)}
        </div>
      </div>
    `;
  },

  // =========================================================================
  // View 4: Single Poké Lid Detail View
  // =========================================================================
  renderDetailView() {
    const lid = this.state.lids.find(l => l.id === String(this.state.selectedLidId));
    if (!lid) {
      return `
        <div class="pb-24 fade-in space-y-4">
          <button onclick="PokelidsModule.closeDetail()" class="px-3 py-2 rounded-xl bg-white dark:bg-slate-800 text-xs font-bold flex items-center gap-1 tap-scale">
            <i data-lucide="chevron-left" class="w-4 h-4"></i> 返回圖鑑
          </button>
          <div class="p-8 rounded-3xl bg-white dark:bg-slate-800 text-center text-xs text-slate-400">
            找不到編號 #${this.escapeHtml(this.state.selectedLidId)} 的寶可夢井蓋
          </div>
        </div>
      `;
    }

    const collected = this.isLidCollected(lid.id);
    const wishlisted = this.isLidWishlisted(lid.id);
    const checkins = this.getCheckinsForLid(lid.id);
    const dist = this.getDistanceFromUser(lid);
    const coordsStr = `${lid.lat}, ${lid.lng}`;

    return `
      <div class="pb-24 space-y-4 fade-in">
        <!-- Detail Top Bar -->
        <div class="flex items-center justify-between pt-0.5">
          <button
            onclick="PokelidsModule.closeDetail()"
            class="px-3 py-2 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-1 shadow-sm tap-scale"
          >
            <i data-lucide="chevron-left" class="w-4 h-4"></i>
            <span>返回</span>
          </button>

          <span class="text-xs font-black text-slate-500 dark:text-slate-400">No. ${lid.id}</span>

          <button
            onclick="PokelidsModule.shareLidLink('${lid.id}')"
            class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale"
            title="複製頁面連結"
          >
            <i data-lucide="share-2" class="w-4 h-4"></i>
          </button>
        </div>

        <!-- Hero Artwork Card -->
        <div class="p-5 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-md flex flex-col items-center text-center space-y-4">
          <div class="relative cursor-pointer tap-scale" onclick="PokelidsModule.openLightbox('${this.getLargeImgUrl(lid)}', '${this.escapeHtml(lid.prefZh + ' ' + lid.city)}')">
            <img
              src="${this.getLargeImgUrl(lid)}"
              alt="${this.escapeHtml(lid.city)}"
              class="w-52 h-52 rounded-full object-cover ring-[6px] ${
                collected ? 'ring-emerald-400/70' : wishlisted ? 'ring-amber-400/70' : 'ring-slate-100 dark:ring-slate-700'
              } shadow-xl bg-slate-100 dark:bg-slate-700"
            />
            ${collected ? `
              <span class="absolute bottom-2 right-2 px-2.5 py-1 rounded-full bg-emerald-500 text-white text-[11px] font-black shadow-lg border-2 border-white dark:border-slate-800">
                ✅ 已收集
              </span>
            ` : ''}
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 text-[11px] font-extrabold">
                ${this.escapeHtml(lid.prefZh)} (${this.escapeHtml(lid.prefJa)})
              </span>
            </div>
            <h1 class="text-xl font-black text-slate-900 dark:text-white tracking-tight">
              ${this.escapeHtml(lid.city)}
            </h1>
          </div>

          <!-- Featured Pokémon Chips (Clickable to search!) -->
          <div class="flex flex-wrap items-center justify-center gap-1.5 pt-1">
            ${lid.pokemon.map(p => `
              <button
                onclick="PokelidsModule.filterByPokemon('${this.escapeHtml(p.zh).replace(/'/g, "\\'")}')"
                class="px-3 py-1.5 rounded-2xl bg-slate-100 dark:bg-slate-700/80 hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-slate-200/70 dark:border-slate-600/60 text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 tap-scale"
                title="點擊查找所有「${this.escapeHtml(p.zh)}」的井蓋"
              >
                <span class="text-[10px] font-bold text-slate-400">#${String(p.id).padStart(3, '0')}</span>
                <span>${this.escapeHtml(p.zh)}</span>
                <span class="text-[10px] font-normal text-slate-400">${this.escapeHtml(p.ja)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Primary Actions: Check-in Photo & Wishlist -->
        <div class="grid grid-cols-3 gap-2">
          <button
            onclick="PokelidsModule.openCheckinModal('${lid.id}')"
            class="col-span-2 py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center space-x-2 tap-scale"
          >
            <i data-lucide="camera" class="w-4 h-4"></i>
            <span>${collected ? '新增實拍照 / 再次打卡' : '現場實拍打卡'}</span>
          </button>

          <button
            onclick="PokelidsModule.toggleWishlist('${lid.id}')"
            class="py-3.5 px-3 rounded-2xl font-extrabold text-xs flex items-center justify-center space-x-1 border tap-scale transition ${
              wishlisted
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-600 dark:text-amber-400'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }"
          >
            <i data-lucide="star" class="w-4 h-4 ${wishlisted ? 'fill-current' : ''}"></i>
            <span>${wishlisted ? '已想去' : '想去'}</span>
          </button>
        </div>

        <!-- Location & Google Maps Navigation Card -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-xs font-black text-slate-800 dark:text-white flex items-center gap-1.5">
              <i data-lucide="map-pin" class="w-4 h-4 text-rose-500"></i>
              <span>設置地點與導航</span>
            </h2>
            ${dist != null ? `<span class="text-[11px] font-extrabold text-blue-600 dark:text-blue-400">距離 ${this.formatDistance(dist)}</span>` : ''}
          </div>

          <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-700/60 space-y-1.5">
            <p class="text-xs font-bold text-slate-800 dark:text-slate-100 select-text">
              ${this.escapeHtml(lid.address)}
            </p>
            <div class="flex items-center justify-between text-[11px] text-slate-400">
              <span class="font-mono">${coordsStr}</span>
              <button
                onclick="PokelidsModule.copyText('${coordsStr}', '📍 已複製精準座標！')"
                class="text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-1 tap-scale"
              >
                <i data-lucide="copy" class="w-3 h-3"></i> 複製座標
              </button>
            </div>
          </div>

          <!-- Big Google Maps Navigation CTA -->
          <a
            href="${this.getGoogleMapsNavUrl(lid)}"
            target="_blank"
            rel="noopener noreferrer"
            class="w-full py-3.5 px-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-md shadow-blue-600/25 flex items-center justify-center space-x-2 tap-scale"
          >
            <i data-lucide="navigation" class="w-4 h-4"></i>
            <span>開啟 Google Maps 導航前往</span>
          </a>

          <div class="grid grid-cols-2 gap-2">
            <button
              onclick="PokelidsModule.focusLidOnMap('${lid.id}')"
              class="py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center justify-center gap-1.5 tap-scale"
            >
              <i data-lucide="map" class="w-3.5 h-3.5"></i>
              <span>在 App 地圖顯示</span>
            </button>
            <a
              href="${this.getOfficialUrl(lid)}"
              target="_blank"
              rel="noopener noreferrer"
              class="py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center justify-center gap-1.5 tap-scale"
            >
              <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
              <span>查看官網原頁</span>
            </a>
          </div>
        </div>

        <!-- On-Site Check-in Photos Wall (Strictly Photos + Date, NO Notes) -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between px-1">
            <h2 class="text-xs font-black text-slate-800 dark:text-white flex items-center gap-1.5">
              <span>📸 現場實拍打卡紀錄</span>
              <span class="text-[10px] font-bold text-slate-400">(${checkins.length})</span>
            </h2>
          </div>

          ${checkins.length === 0 ? `
            <div class="p-6 rounded-3xl bg-white dark:bg-slate-800/70 border border-dashed border-slate-200 dark:border-slate-700 text-center space-y-2">
              <div class="text-2xl">📷</div>
              <p class="text-xs font-bold text-slate-600 dark:text-slate-300">尚未有現場打卡紀錄</p>
              <p class="text-[11px] text-slate-400">抵達現場後，點擊上方「現場實拍打卡」留下實拍照！</p>
            </div>
          ` : `
            <div class="space-y-2.5">
              ${checkins.map(c => `
                <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 shadow-sm space-y-3">
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-2.5">
                      ${c.userAvatar
                        ? `<img src="${this.escapeHtml(c.userAvatar)}" alt="" referrerpolicy="no-referrer" class="w-8 h-8 rounded-full object-cover ring-2 ring-emerald-500/40 shrink-0" />`
                        : `<div class="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-black text-xs flex items-center justify-center shrink-0">${this.escapeHtml((c.userName || '玩').slice(0, 1))}</div>`
                      }
                      <div>
                        <div class="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span>${this.escapeHtml(c.userName)}</span>
                          ${c.userGoogleId ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 font-bold">Google</span>` : ''}
                          ${c._pendingSync ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400 font-bold">待同步</span>` : ''}
                        </div>
                        <div class="text-[10px] font-semibold text-slate-400">
                          📅 ${this.escapeHtml(c.visitedDate || '已打卡')}
                        </div>
                      </div>
                    </div>

                    <div class="flex items-center gap-1">
                      <button
                        onclick="PokelidsModule.openCheckinModal('${lid.id}', '${c.id}')"
                        class="p-1.5 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 tap-scale"
                        title="編輯相片或 @ 旅伴"
                      >
                        <i data-lucide="image-plus" class="w-4 h-4"></i>
                      </button>
                      <button
                        onclick="PokelidsModule.deleteCheckin('${c.id}')"
                        class="p-1.5 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 tap-scale"
                        title="移除打卡紀錄"
                      >
                        <i data-lucide="trash-2" class="w-4 h-4"></i>
                      </button>
                    </div>
                  </div>

                  ${(Array.isArray(c.taggedUsers) && c.taggedUsers.length > 0) ? `
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[10px] font-bold text-slate-400">同行：</span>
                      ${c.taggedUsers.map(u => `
                        <span class="inline-flex items-center gap-1 pl-1 pr-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/50 text-[10px] font-extrabold text-indigo-700 dark:text-indigo-300">
                          ${u.avatar
                            ? `<img src="${this.escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer" class="w-4 h-4 rounded-full object-cover" />`
                            : `<span class="w-4 h-4 rounded-full bg-indigo-500 text-white text-[8px] flex items-center justify-center">${this.escapeHtml((u.name || '@').slice(0, 1))}</span>`
                          }
                          <span>@${this.escapeHtml(u.name)}</span>
                        </span>
                      `).join('')}
                    </div>
                  ` : ''}

                  ${(c.photos && c.photos.length > 0) ? `
                    <div class="grid ${c.photos.length === 1 ? 'grid-cols-1' : c.photos.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-2">
                      ${c.photos.map(src => `
                        <div
                          onclick="PokelidsModule.openLightbox(this.querySelector('img').src, this.dataset.caption)"
                          data-caption="${this.escapeHtml(lid.prefZh + ' ' + lid.city + ' · ' + c.userName + ' (' + (c.visitedDate || '') + ')')}"
                          class="${c.photos.length === 1 ? 'aspect-[4/3]' : 'aspect-square'} rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-700 cursor-pointer tap-scale"
                        >
                          <img src="${src}" alt="現場實拍照" loading="lazy" class="w-full h-full object-cover" />
                        </div>
                      `).join('')}
                    </div>
                  ` : `
                    <div class="flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-50 dark:bg-slate-900/50 text-[11px] text-slate-400">
                      <span>✅ 已踩點打卡（尚未上傳照片）</span>
                      <button onclick="PokelidsModule.openCheckinModal('${lid.id}', '${c.id}')" class="text-emerald-600 dark:text-emerald-400 font-bold tap-scale">
                        + 補傳相片
                      </button>
                    </div>
                  `}
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    `;
  }
};

window.PokelidsModule = PokelidsModule;
