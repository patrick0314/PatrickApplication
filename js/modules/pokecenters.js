/**
 * My App - Pokémon Centers Worldwide Module (全世界寶可夢中心圖鑑)
 * Mirrors the refined Poké Lids architecture:
 * - Interactive Leaflet map (OpenStreetMap + Japan GSI toggle) with MarkerCluster
 * - Worldwide permanent Pokémon Centers, Pokémon Stores & Pokémon Cafes (JP / TW / SG / TH)
 * - Google Maps navigation, GPS distance & nearby finder
 * - Google Drive (Apps Script) synced on-site photo check-ins with unified participant selection
 * - Personal ("我已打卡") vs group ("有人打卡") status & personal Collection Album (top 5 recent)
 */
const PokecentersModule = {
  id: 'pokecenters',
  name: '寶可夢中心',
  icon: 'store',

  STORAGE_KEY: 'pokecenters_records_v1',
  DATA_URL: './js/data/pokecenters-data.json',

  COUNTRIES: [
    { id: 'all', name: '🌍 全部地區' },
    { id: 'TW', name: '🇹🇼 台灣' },
    { id: 'JP', name: '🇯🇵 日本' },
    { id: 'SG', name: '🇸🇬 新加坡' },
    { id: 'TH', name: '🇹🇭 泰國' }
  ],

  JP_REGIONS: [
    { id: 'all', name: '全部日本' },
    { id: 'jp_kanto', name: '關東' },
    { id: 'jp_kansai', name: '關西' },
    { id: 'jp_hokkaido_tohoku', name: '北海道・東北' },
    { id: 'jp_chubu', name: '中部・北陸' },
    { id: 'jp_west_south', name: '中國四國九州' }
  ],

  KINDS: [
    { id: 'all', name: '全部類型' },
    { id: 'center', name: '🏥 寶可夢中心' },
    { id: 'store', name: '🛍️ 寶可夢商店' },
    { id: 'cafe', name: '☕ 咖啡廳' }
  ],

  state: {
    currentView: 'map',        // 'map' | 'list' | 'collection' | 'detail'
    activeSubTab: 'map',
    selectedCenterId: null,
    mapSelectedCenterId: null,

    // Dataset
    centers: [],
    dataLoaded: false,
    dataLoading: false,
    dataError: null,
    dataUpdatedAt: '',

    // Cloud & local records
    records: [],
    syncStatus: 'idle',        // 'idle' | 'syncing' | 'synced' | 'offline' | 'needs_setup'

    // Filters & sorting
    searchQuery: '',
    selectedCountry: 'all',    // 'all' | 'TW' | 'JP' | 'SG' | 'TH'
    selectedJpRegion: 'all',
    selectedKind: 'all',       // 'all' | 'center' | 'store' | 'cafe'
    statusFilter: 'all',       // 'all' | 'my_collected' | 'any_collected' | 'my_uncollected'
    sortBy: 'default',         // 'default' | 'distance'
    collectionRegionFilter: 'all',
    collectionShowAll: false,
    expandedRegionKey: null,

    // User GPS
    userLocation: null,
    locating: false,

    // Check-in modal temp state
    tempPhotos: [],
    tempTaggedUsers: [],
    checkinTargetCenterId: null,
    checkinEditRecordId: null,
    submitting: false
  },

  // Leaflet runtime instances
  _map: null,
  _tileLayer: null,
  _mapStyle: 'osm',
  _clusterGroup: null,
  _markersById: {},
  _userMarker: null,
  _searchTimer: null,
  _initialized: false,

  // =========================================================================
  // Initialization & Dataset Loading
  // =========================================================================
  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.loadLocalRecords();
    this.checkUrlRoute();
    this.loadDataset();
    this.syncWithCloud(false);

    window.addEventListener('myapp:auth-updated', () => {
      if (window.App && App.activeTab === 'pokecenters') {
        if (this.state.currentView === 'map') {
          this.refreshMapMarkers(false);
          this.renderMapPreviewDOM();
        } else {
          this.renderView();
        }
      }
    });
  },

  checkUrlRoute() {
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (!hash) return;
      const [pathPart] = hash.split('?');
      const segments = pathPart.split('/').filter(Boolean);
      if (segments[0] === 'pokecenters' && segments[1]) {
        this.state.currentView = 'detail';
        this.state.selectedCenterId = decodeURIComponent(segments[1]);
      }
    } catch (e) {
      console.warn('[Pokecenters] Route check error:', e);
    }
  },

  async loadDataset() {
    if (this.state.dataLoaded || this.state.dataLoading) return;
    this.state.dataLoading = true;
    try {
      const res = await fetch(this.DATA_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const centers = (json.centers || []).map(c => {
        const searchTokens = [
          c.id,
          c.nameZh,
          c.nameJa,
          c.country,
          c.countryZh,
          c.regionZh,
          c.cityZh,
          c.buildingZh,
          c.mascots,
          c.address
        ].filter(Boolean).join(' ').toLowerCase();
        return { ...c, _searchText: searchTokens };
      });

      this.state.centers = centers;
      this.state.dataUpdatedAt = json.updatedAt || '';
      this.state.dataLoaded = true;
      this.state.dataError = null;
    } catch (err) {
      console.error('[Pokecenters] Failed to load dataset:', err);
      this.state.dataError = '無法載入寶可夢中心資料，請確認網路連線後重試';
    } finally {
      this.state.dataLoading = false;
      if (App.activeTab === 'pokecenters') {
        this.renderView();
      }
    }
  },

  // =========================================================================
  // Local Storage & Google Drive Cloud Sync
  // =========================================================================
  loadLocalRecords() {
    const saved = StorageManager.get(this.STORAGE_KEY, []);
    this.state.records = Array.isArray(saved) ? saved : [];
  },

  saveLocalRecords() {
    StorageManager.set(this.STORAGE_KEY, this.state.records);
  },

  getCurrentUserName() {
    if (window.AuthManager) return AuthManager.getDisplayName();
    const settings = StorageManager.get('settings', { userName: 'default' });
    return (settings && settings.userName && settings.userName !== 'default') ? settings.userName : '成員';
  },

  mapRowToRecord(row) {
    let photos = [];
    if (Array.isArray(row.photos)) photos = row.photos;
    else if (typeof row.photos === 'string') {
      try { photos = JSON.parse(row.photos); } catch (e) { photos = []; }
    }
    let taggedUsers = [];
    if (Array.isArray(row.tagged_users)) taggedUsers = row.tagged_users;
    else if (typeof row.tagged_users === 'string') {
      try { taggedUsers = JSON.parse(row.tagged_users); } catch (e) { taggedUsers = []; }
    }
    return {
      id: String(row.id),
      centerId: String(row.center_id),
      userName: row.user_name || '成員',
      userGoogleId: row.user_google_id || '',
      userAvatar: row.user_avatar || '',
      taggedUsers: taggedUsers,
      status: 'collected',
      visitedDate: row.visited_date || '',
      photos: photos,
      createdAt: row.created_at || new Date().toISOString()
    };
  },

  mapRecordToRow(rec) {
    return {
      id: String(rec.id),
      center_id: String(rec.centerId),
      user_name: rec.userName || this.getCurrentUserName(),
      user_google_id: rec.userGoogleId || '',
      user_avatar: rec.userAvatar || '',
      tagged_users: Array.isArray(rec.taggedUsers) ? rec.taggedUsers : [],
      status: 'collected',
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
      const pending = this.state.records.filter(r => r._pendingSync);
      let remoteRows = null;
      if (pending.length > 0) {
        const bulkRes = await CloudStorage.post('pokecenters_bulk_upsert', {
          records: pending.map(r => this.mapRecordToRow(r))
        });
        remoteRows = Array.isArray(bulkRes.records) ? bulkRes.records : null;
      }

      if (!remoteRows) {
        const res = await CloudStorage.get('pokecenters_get_all');
        remoteRows = Array.isArray(res.records) ? res.records : [];
      }

      if (remoteRows.length === 0 && this.state.records.length > 0) {
        const bulkRes = await CloudStorage.post('pokecenters_bulk_upsert', {
          records: this.state.records.map(r => this.mapRecordToRow(r))
        });
        remoteRows = Array.isArray(bulkRes.records) ? bulkRes.records : [];
      }

      const beforeSig = window.App ? App.computeSyncSignature(this.state.records) : '';
      const hadEmptyRecords = this.state.records.length === 0;
      const remoteRecords = remoteRows.map(r => this.mapRowToRecord(r));
      const afterSig = window.App ? App.computeSyncSignature(remoteRecords) : '';
      const hasChanges = !beforeSig || (afterSig !== beforeSig);

      this.state.records = remoteRecords;
      this.saveLocalRecords();
      this.state.syncStatus = 'synced';

      if (isManual) {
        App.showToast(hasChanges ? '✅ Google Drive 寶可夢中心紀錄已更新！' : '✅ 已是最新門市紀錄', 'success');
      }
      if (App.activeTab === 'pokecenters') {
        this.updateSyncBadgeDOM();
        if (hasChanges) {
          if (this.state.currentView === 'map') {
            this.refreshMapMarkers(false);
            this.renderMapPreviewDOM();
          } else if (!isManual && !hadEmptyRecords && (this.state.currentView === 'detail' || App.isUserBusyInteracting())) {
            App.showCloudUpdatePill('寶可夢中心紀錄有新更新，點此刷新', () => {
              App.renderSilent(() => this.renderView());
            });
          } else {
            App.renderSilent(() => this.renderView());
          }
        }
      }
    } catch (err) {
      console.warn('[Pokecenters Sync] Google Drive error:', err);
      const isNeedUpdate = err.isNeedsDeploy || (err.message && err.message.includes('Unknown'));
      this.state.syncStatus = isNeedUpdate ? 'needs_setup' : 'offline';
      this.updateSyncBadgeDOM();
      if (isManual) {
        App.showToast(
          isNeedUpdate
            ? '請更新部署新版 Google Apps Script（Code.gs）以啟用寶可夢中心雲端同步'
            : 'Google Drive 連線失敗，已保留本機紀錄',
          'error'
        );
      }
    }
  },

  updateSyncBadgeDOM() {
    const btn = document.getElementById('pokecenters-sync-btn');
    if (!btn) return;
    btn.innerHTML = this.renderSyncIconHTML();
    if (window.lucide) lucide.createIcons();
  },

  renderSyncIconHTML() {
    const st = this.state.syncStatus;
    if (st === 'syncing') return `<i data-lucide="refresh-cw" class="w-4 h-4 text-indigo-500 animate-spin"></i>`;
    if (st === 'synced') return `<i data-lucide="cloud-check" class="w-4 h-4 text-emerald-500"></i>`;
    if (st === 'needs_setup' || st === 'offline') return `<i data-lucide="cloud-off" class="w-4 h-4 text-amber-500"></i>`;
    return `<i data-lucide="cloud" class="w-4 h-4 text-slate-400"></i>`;
  },

  // =========================================================================
  // Record Query Helpers ("我已打卡" vs "有人打卡" + Unified Participants)
  // =========================================================================
  getCheckinsForCenter(centerId) {
    return this.state.records
      .filter(r => r.centerId === String(centerId) && r.status === 'collected')
      .sort((a, b) => (b.visitedDate || b.createdAt || '').localeCompare(a.visitedDate || a.createdAt || ''));
  },

  getMyGoogleId() {
    if (window.AuthManager && AuthManager.isGoogleLoggedIn()) {
      return String(AuthManager.getUser().googleId || '');
    }
    return '';
  },

  isMyCheckinRecord(rec) {
    if (!rec || rec.status !== 'collected') return false;
    const myGid = this.getMyGoogleId();
    if (!myGid) return false;
    if (String(rec.userGoogleId || '') === myGid) return true;
    if (Array.isArray(rec.taggedUsers) && rec.taggedUsers.some(u => String(u.googleId || '') === myGid)) {
      return true;
    }
    return false;
  },

  getRecordParticipants(rec) {
    if (!rec) return [];
    const members = window.AuthManager ? AuthManager.getMembers() : [];
    const memberById = {};
    members.forEach(m => { memberById[String(m.googleId)] = m; });

    const seen = new Set();
    const list = [];
    const addOne = (gid, fallbackName, fallbackAvatar) => {
      const key = gid ? `gid:${gid}` : `name:${fallbackName || ''}`;
      if (!fallbackName && !gid) return;
      if (seen.has(key)) return;
      seen.add(key);
      const live = gid ? memberById[String(gid)] : null;
      list.push({
        googleId: gid ? String(gid) : '',
        name: (live && (live.nickname || live.name)) || fallbackName || '成員',
        avatar: (live && live.avatar) || fallbackAvatar || ''
      });
    };

    addOne(rec.userGoogleId, rec.userName, rec.userAvatar);
    if (Array.isArray(rec.taggedUsers)) {
      rec.taggedUsers.forEach(u => { if (u) addOne(u.googleId, u.name, u.avatar); });
    }
    return list;
  },

  isCenterCollectedByMe(centerId) {
    return this.state.records.some(r => r.centerId === String(centerId) && this.isMyCheckinRecord(r));
  },

  isCenterCollectedByAny(centerId) {
    return this.state.records.some(r => r.centerId === String(centerId) && r.status === 'collected');
  },

  getCenterPhotos(centerId, onlyMine = false) {
    const checkins = this.getCheckinsForCenter(centerId).filter(c => !onlyMine || this.isMyCheckinRecord(c));
    const out = [];
    checkins.forEach(c => {
      const names = this.getRecordParticipants(c).map(u => u.name).join('、');
      (c.photos || []).forEach(src => out.push({ src, names, visitedDate: c.visitedDate, recordId: c.id }));
    });
    return out;
  },

  // Personal Collection stats (ONLY "我已打卡")
  getStats() {
    const collectedIds = new Set();
    const visitedCountries = new Set();
    const allCountries = new Set();
    let totalPhotos = 0;

    this.state.records.forEach(r => {
      if (r.status === 'collected' && this.isMyCheckinRecord(r)) {
        collectedIds.add(r.centerId);
        totalPhotos += (r.photos || []).length;
      }
    });

    const regionMap = {};
    this.state.centers.forEach(c => {
      allCountries.add(c.country);
      if (collectedIds.has(c.id)) visitedCountries.add(c.country);

      if (!regionMap[c.region]) {
        regionMap[c.region] = {
          region: c.region,
          regionZh: c.regionZh,
          country: c.country,
          countryFlag: this.getCountryFlag(c.country),
          total: 0,
          collected: 0
        };
      }
      regionMap[c.region].total++;
      if (collectedIds.has(c.id)) regionMap[c.region].collected++;
    });

    const regionStats = Object.values(regionMap).sort((a, b) => {
      if (b.collected !== a.collected) return b.collected - a.collected;
      return b.total - a.total;
    });

    return {
      totalCenters: this.state.centers.length,
      collectedCount: collectedIds.size,
      collectedIds,
      totalPhotos,
      visitedCountriesCount: visitedCountries.size,
      totalCountriesCount: allCountries.size,
      regionStats
    };
  },

  // =========================================================================
  // Display, Distance & Navigation Helpers
  // =========================================================================
  getCountryFlag(code) {
    const map = { JP: '🇯🇵', TW: '🇹🇼', SG: '🇸🇬', TH: '🇹🇭' };
    return map[code] || '🌍';
  },

  getKindLabel(kind) {
    if (kind === 'store') return '寶可夢商店';
    if (kind === 'cafe') return '咖啡廳';
    return '寶可夢中心';
  },

  getKindBadgeClass(kind) {
    if (kind === 'store') return 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400';
    if (kind === 'cafe') return 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400';
    return 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400';
  },

  getGoogleMapsNavUrl(center) {
    return `https://www.google.com/maps/dir/?api=1&destination=${center.lat},${center.lng}`;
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

  getDistanceFromUser(center) {
    if (!this.state.userLocation || center.lat == null || center.lng == null) return null;
    return this.calcDistanceKm(this.state.userLocation.lat, this.state.userLocation.lng, center.lat, center.lng);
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
  getFilteredCenters() {
    const q = (this.state.searchQuery || '').trim().toLowerCase();
    const country = this.state.selectedCountry;
    const jpRegion = this.state.selectedJpRegion;
    const kind = this.state.selectedKind;
    const status = this.state.statusFilter;

    let result = this.state.centers.filter(c => {
      if (country !== 'all' && c.country !== country) return false;
      if (country === 'JP' && jpRegion !== 'all' && c.region !== jpRegion) return false;
      if (kind !== 'all' && c.kind !== kind) return false;

      if (status === 'my_collected' && !this.isCenterCollectedByMe(c.id)) return false;
      if (status === 'any_collected' && !this.isCenterCollectedByAny(c.id)) return false;
      if (status === 'my_uncollected' && this.isCenterCollectedByMe(c.id)) return false;

      if (q) {
        const terms = q.split(/\s+/).filter(Boolean);
        for (const t of terms) {
          if (!c._searchText.includes(t)) return false;
        }
      }
      return true;
    });

    if (this.state.sortBy === 'distance' && this.state.userLocation) {
      result = [...result].sort((a, b) => (this.getDistanceFromUser(a) ?? 999999) - (this.getDistanceFromUser(b) ?? 999999));
    }
    return result;
  },

  // =========================================================================
  // Navigation & View Switching
  // =========================================================================
  switchSubTab(tab) {
    if (this.state.currentView === tab) return;
    if (this.state.currentView === 'map') this.destroyMap();
    this.state.activeSubTab = tab;
    this.state.currentView = tab;
    this.state.selectedCenterId = null;
    this.updateUrlHash('#pokecenters');
    this.renderView();
    if (window.App) App.scrollToTop(false);
  },

  openDetail(centerId) {
    if (this.state.currentView === 'map') this.destroyMap();
    if (this.state.currentView !== 'detail') {
      this.state.activeSubTab = this.state.currentView;
      if (window.App && App.getScrollTop) this._listScrollTop = App.getScrollTop();
    }
    this.state.selectedCenterId = String(centerId);
    this.state.currentView = 'detail';
    this.updateUrlHash(`#pokecenters/${encodeURIComponent(centerId)}`);
    this.renderView();
    if (window.App) App.scrollToTop(false);
  },

  closeDetail() {
    this.state.currentView = this.state.activeSubTab || 'map';
    this.state.selectedCenterId = null;
    this.updateUrlHash('#pokecenters');
    this.renderView();
    if (this.state.currentView !== 'map' && this._listScrollTop > 0 && window.App) {
      App.restoreScrollTop(this._listScrollTop);
    }
  },

  focusCenterOnMap(centerId) {
    const c = this.state.centers.find(x => x.id === String(centerId));
    if (!c) return;
    this.state.activeSubTab = 'map';
    this.state.currentView = 'map';
    this.state.selectedCenterId = null;
    this.state.mapSelectedCenterId = c.id;
    const currentlyVisible = this.getFilteredCenters().some(x => x.id === c.id);
    if (!currentlyVisible) {
      this.state.searchQuery = '';
      this.state.selectedCountry = 'all';
      this.state.selectedJpRegion = 'all';
      this.state.selectedKind = 'all';
      this.state.statusFilter = 'all';
    }
    this.updateUrlHash('#pokecenters');
    this.renderView();
    setTimeout(() => {
      if (this._map) {
        this._map.setView([c.lat, c.lng], 15, { animate: true });
        this.renderMapPreviewDOM();
      }
    }, 260);
  },

  filterByRegionAndShow(countryCode, regionKey, targetTab = 'map') {
    this.state.selectedCountry = countryCode || 'all';
    this.state.selectedJpRegion = (countryCode === 'JP' && regionKey) ? regionKey : 'all';
    this.state.selectedKind = 'all';
    this.state.statusFilter = 'all';
    this.state.searchQuery = '';
    this.state.activeSubTab = targetTab;
    this.state.currentView = targetTab;
    this.state.selectedCenterId = null;
    this.updateUrlHash('#pokecenters');
    this.renderView();
    if (window.App) App.scrollToTop(false);
  },

  updateUrlHash(targetHash) {
    try {
      if (window.location.hash !== targetHash) {
        history.replaceState({ tab: 'pokecenters' }, '', targetHash);
      }
    } catch (e) {}
  },

  // =========================================================================
  // Filter Interaction Handlers (In-place updates)
  // =========================================================================
  handleSearchInput(val) {
    this.state.searchQuery = val;
    if (this._searchTimer) clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => {
      const btn = document.getElementById('pokecenters-search-clear');
      if (btn) btn.classList.toggle('hidden', !this.state.searchQuery);
      this.updateFilteredResultsInPlace(true);
    }, 120);
  },

  clearSearch() {
    this.state.searchQuery = '';
    const input = document.getElementById('pokecenters-search-input');
    if (input) {
      input.value = '';
      input.focus();
    }
    const btn = document.getElementById('pokecenters-search-clear');
    if (btn) btn.classList.add('hidden');
    this.updateFilteredResultsInPlace(true);
  },

  selectCountry(code) {
    this.state.selectedCountry = code;
    this.state.selectedJpRegion = 'all';
    this.updateFilterPillsDOM();
    this.updateFilteredResultsInPlace(true);
  },

  selectJpRegion(reg) {
    this.state.selectedJpRegion = reg;
    this.updateFilterPillsDOM();
    this.updateFilteredResultsInPlace(true);
  },

  selectKind(kind) {
    this.state.selectedKind = kind;
    this.updateFilterPillsDOM();
    this.updateFilteredResultsInPlace(true);
  },

  selectStatusFilter(status) {
    this.state.statusFilter = status;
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

  updateFilterPillsDOM() {
    const wrap = document.getElementById('pokecenters-filter-pills-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderFilterPillsHTML();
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
      App.showToast('此裝置不支援定位功能', 'error');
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

        let nearest = null;
        let minDist = Infinity;
        this.state.centers.forEach(c => {
          const d = this.calcDistanceKm(lat, lng, c.lat, c.lng);
          if (d < minDist) {
            minDist = d;
            nearest = c;
          }
        });

        if (this.state.currentView === 'map' && this._map) {
          this.renderUserMarker();
          if (flyToUser && nearest) {
            if (minDist < 150) {
              this._map.flyTo([lat, lng], 12, { duration: 0.9 });
            } else {
              this._map.flyTo([nearest.lat, nearest.lng], 12, { duration: 0.9 });
            }
            this.state.mapSelectedCenterId = nearest.id;
            this.refreshMapMarkers(false);
            this.renderMapPreviewDOM();
            App.showToast(`📍 最近：${nearest.nameZh}（約 ${this.formatDistance(minDist)}）`, 'success');
          }
        } else if (this.state.currentView === 'list') {
          this.renderListGridDOM();
          if (nearest) {
            App.showToast(`📍 已依距離排序，最近：${nearest.nameZh}（${this.formatDistance(minDist)}）`, 'success');
          }
        }
      },
      (err) => {
        this.state.locating = false;
        App.showToast(err.code === 1 ? '已拒絕定位權限，請在瀏覽器開啟' : '無法取得定位', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  },

  // =========================================================================
  // Leaflet Interactive Map Lifecycle
  // =========================================================================
  destroyMap() {
    if (this._map) {
      try { this._map.remove(); } catch (e) {}
      this._map = null;
      this._tileLayer = null;
      this._clusterGroup = null;
      this._markersById = {};
      this._userMarker = null;
    }
  },

  mountMap() {
    const el = document.getElementById('pokecenters-map');
    if (!el) return;
    if (typeof L === 'undefined') {
      el.innerHTML = `<div class="h-full flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
        <p class="font-bold mb-1">地圖元件載入中或離線無法載入</p>
        <p>您仍可切換至「門市列表」查找所有寶可夢中心並開啟 Google Maps 導航。</p>
      </div>`;
      return;
    }

    this.destroyMap();

    const map = L.map(el, {
      center: [25.0, 125.0],
      zoom: 4,
      minZoom: 3,
      maxZoom: 18,
      zoomControl: false,
      tap: true
    });

    this._map = map;
    this.applyMapTileLayer(this._mapStyle || 'osm');
    L.control.zoom({ position: 'topright' }).addTo(map);

    const cluster = (typeof L.markerClusterGroup === 'function')
      ? L.markerClusterGroup({
          maxClusterRadius: 42,
          spiderfyOnMaxZoom: true,
          showCoverageOnHover: false,
          zoomToBoundsOnClick: true,
          disableClusteringAtZoom: 13,
          iconCreateFunction: (c) => {
            const count = c.getChildCount();
            const children = c.getAllChildMarkers();
            const hasCollected = children.some(m => m.options._collected);
            const size = count >= 10 ? 38 : 34;
            return L.divIcon({
              html: `<div class="pokelid-cluster ${hasCollected ? 'has-collected' : ''}" style="width:${size}px;height:${size}px;font-size:12px;">${count}</div>`,
              className: '',
              iconSize: [size, size]
            });
          }
        })
      : L.layerGroup();

    map.addLayer(cluster);
    this._clusterGroup = cluster;

    this.refreshMapMarkers(true);
    this.renderUserMarker();

    setTimeout(() => {
      if (this._map) this._map.invalidateSize();
    }, 150);
  },

  applyMapTileLayer(style = 'osm') {
    if (!this._map || typeof L === 'undefined') return;
    if (this._tileLayer) this._map.removeLayer(this._tileLayer);
    this._mapStyle = style;

    if (style === 'gsi') {
      this._tileLayer = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>',
        minZoom: 5,
        maxZoom: 18
      }).addTo(this._map);
    } else {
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

  buildMarkerIcon(center) {
    const myCollected = this.isCenterCollectedByMe(center.id);
    const anyCollected = this.isCenterCollectedByAny(center.id);
    const selected = this.state.mapSelectedCenterId === center.id;

    let cls = 'pokelid-pin';
    if (myCollected) cls += ' is-collected';
    else if (anyCollected) cls += ' is-others-collected';
    if (selected) cls += ' is-selected';

    let badge = '';
    if (myCollected) badge = `<span class="pokelid-pin-badge" style="background:#10b981;">✓</span>`;
    else if (anyCollected) badge = `<span class="pokelid-pin-badge" style="background:#f59e0b;">●</span>`;

    const imgSrc = center.logo || center.hero || 'icons/pokecenter_icon.svg';
    return L.divIcon({
      html: `<div class="${cls}" style="padding:2px;background:#ffffff;"><img src="${imgSrc}" alt="" loading="lazy" style="object-fit:contain;" />${badge}</div>`,
      className: '',
      iconSize: [42, 42],
      iconAnchor: [21, 21]
    });
  },

  refreshMapMarkers(shouldFitBounds = false) {
    if (!this._map || !this._clusterGroup) return;
    const filtered = this.getFilteredCenters();
    this._clusterGroup.clearLayers();
    this._markersById = {};

    const markers = [];
    filtered.forEach(c => {
      if (c.lat == null || c.lng == null) return;
      const marker = L.marker([c.lat, c.lng], {
        icon: this.buildMarkerIcon(c),
        _collected: this.isCenterCollectedByMe(c.id),
        _centerId: c.id
      });
      marker.on('click', () => this.selectMapCenter(c.id));
      this._markersById[c.id] = marker;
      markers.push(marker);
    });

    if (typeof this._clusterGroup.addLayers === 'function') this._clusterGroup.addLayers(markers);
    else markers.forEach(m => this._clusterGroup.addLayer(m));

    const countEl = document.getElementById('pokecenters-map-count');
    if (countEl) countEl.textContent = `顯示 ${filtered.length} 處門市`;

    if (shouldFitBounds && markers.length > 0) {
      this.fitMapToFiltered(filtered);
    }
  },

  fitMapToFiltered(filteredList = null) {
    if (!this._map) return;
    const list = filteredList || this.getFilteredCenters();
    const latLngs = list.filter(c => c.lat != null && c.lng != null).map(c => [c.lat, c.lng]);
    if (latLngs.length === 1) {
      this._map.setView(latLngs[0], 14, { animate: true });
    } else if (latLngs.length > 1) {
      const bounds = L.latLngBounds(latLngs);
      this._map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: true });
    }
  },

  renderUserMarker() {
    if (!this._map || !this.state.userLocation) return;
    if (this._userMarker) this._map.removeLayer(this._userMarker);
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

  selectMapCenter(centerId) {
    const prevId = this.state.mapSelectedCenterId;
    this.state.mapSelectedCenterId = String(centerId);

    [prevId, this.state.mapSelectedCenterId].forEach(id => {
      if (!id || !this._markersById[id]) return;
      const c = this.state.centers.find(x => x.id === id);
      if (c) this._markersById[id].setIcon(this.buildMarkerIcon(c));
    });

    const target = this.state.centers.find(x => x.id === String(centerId));
    if (target && this._map) {
      const curZoom = this._map.getZoom();
      this._map.panTo([target.lat, target.lng], { animate: true });
      if (curZoom < 10) this._map.setZoom(11);
    }
    this.renderMapPreviewDOM();
    if ('vibrate' in navigator) navigator.vibrate(10);
  },

  renderMapPreviewDOM() {
    const container = document.getElementById('pokecenters-map-preview');
    if (!container) return;
    container.innerHTML = this.renderMapPreviewCardHTML();
    if (window.lucide) lucide.createIcons();
  },

  // =========================================================================
  // Check-in Modal & Photo Actions (Unified Participants, Photos + Date Only)
  // =========================================================================
  refreshAfterRecordChange(centerId) {
    if (this.state.currentView === 'map') {
      const marker = this._markersById[centerId];
      const c = this.state.centers.find(x => x.id === centerId);
      if (marker && c) {
        marker.options._collected = this.isCenterCollectedByMe(centerId);
        marker.setIcon(this.buildMarkerIcon(c));
        if (this._clusterGroup && typeof this._clusterGroup.refreshClusters === 'function') {
          this._clusterGroup.refreshClusters(marker);
        }
      }
      this.renderMapPreviewDOM();
    } else {
      this.renderView();
    }
  },

  openCheckinModal(centerId, existingRecordId = null) {
    const center = this.state.centers.find(c => c.id === String(centerId));
    if (!center) return;

    this.state.checkinTargetCenterId = center.id;
    this.state.checkinEditRecordId = existingRecordId;

    const existing = existingRecordId
      ? this.state.records.find(r => r.id === existingRecordId)
      : null;

    this.state.tempPhotos = existing ? [...(existing.photos || [])] : [];
    this.state.tempTaggedUsers = existing && Array.isArray(existing.taggedUsers)
      ? existing.taggedUsers.map(u => ({ ...u }))
      : [];

    const defaultDate = (existing && existing.visitedDate)
      ? existing.visitedDate
      : new Date().toISOString().split('T')[0];

    if (window.AuthManager) {
      AuthManager.fetchMembers(false).then(() => this.updateTagMembersDOM());
    }

    const oldModal = document.getElementById('pokecenters-checkin-modal');
    if (oldModal) oldModal.remove();

    const modal = document.createElement('div');
    modal.id = 'pokecenters-checkin-modal';
    modal.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm fade-in p-0 sm:p-4';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div class="flex items-center space-x-3 min-w-0">
            <img src="${center.logo || 'icons/pokecenter_icon.svg'}" alt="" class="w-10 h-10 rounded-2xl bg-white p-1 object-contain ring-2 ring-emerald-500/40 shrink-0">
            <div class="min-w-0">
              <h3 class="text-sm font-black text-slate-900 dark:text-white truncate">
                ${existing ? '📸 編輯打卡紀錄' : '📸 現場實拍打卡'}
              </h3>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ${this.escapeHtml(center.nameZh)}
              </p>
            </div>
          </div>
          <button onclick="PokecentersModule.closeCheckinModal()" class="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 tap-scale">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
        </div>

        <!-- Body -->
        <div class="p-5 space-y-4 overflow-y-auto">
          <div>
            <label class="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">踩點日期</label>
            <input
              type="date"
              id="pokecenter-checkin-date"
              value="${this.escapeHtml(defaultDate)}"
              class="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <!-- Unified Participants Selector -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                👥 打卡成員 <span class="font-normal text-slate-400">(點選一起打卡的成員)</span>
              </label>
              <span id="pokecenter-tagged-count" class="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400">
                共 ${1 + this.state.tempTaggedUsers.length} 人
              </span>
            </div>
            <div id="pokecenter-tag-members-wrap" class="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
              ${this.renderTagMembersSelectorHTML()}
            </div>
          </div>

          <!-- Photos Upload (No notes!) -->
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                現場實拍照片 <span class="font-normal text-slate-400">(最多 3 張，自動壓縮)</span>
              </label>
              <span id="pokecenter-photo-count" class="text-[11px] font-extrabold text-emerald-600 dark:text-emerald-400">
                ${this.state.tempPhotos.length} / 3
              </span>
            </div>

            <div id="pokecenter-photos-preview" class="grid grid-cols-3 gap-2.5 mb-2.5">
              ${this.renderTempPhotosHTML()}
            </div>

            <label
              id="pokecenter-upload-label"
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
                onchange="PokecentersModule.handlePhotoUpload(this.files)"
              />
            </label>
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2.5 bg-slate-50/70 dark:bg-slate-900/80">
          <button
            onclick="PokecentersModule.closeCheckinModal()"
            class="flex-1 py-3 rounded-2xl bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs tap-scale"
          >
            取消
          </button>
          <button
            id="pokecenter-checkin-submit-btn"
            onclick="PokecentersModule.submitCheckin()"
            class="flex-[2] py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center space-x-1.5 tap-scale"
          >
            <i data-lucide="check-circle-2" class="w-4 h-4"></i>
            <span>${existing ? '儲存打卡更新' : '完成打卡並同步雲端'}</span>
          </button>
        </div>
      </div>
    `;

    modal.onclick = (e) => { if (e.target === modal) this.closeCheckinModal(); };
    document.body.appendChild(modal);
    if (window.lucide) lucide.createIcons();
  },

  renderTagMembersSelectorHTML() {
    const allMembers = window.AuthManager ? AuthManager.getMembers() : [];
    const existing = this.state.checkinEditRecordId
      ? this.state.records.find(r => r.id === this.state.checkinEditRecordId)
      : null;

    const primaryGid = existing ? String(existing.userGoogleId || '') : this.getMyGoogleId();
    const primaryName = existing ? (existing.userName || '成員') : this.getCurrentUserName();
    const primaryAvatar = existing
      ? (existing.userAvatar || '')
      : ((window.AuthManager && AuthManager.isGoogleLoggedIn()) ? (AuthManager.getUser().avatar || '') : '');

    const chips = [];
    const seenIds = new Set();
    const livePrimary = allMembers.find(m => primaryGid && String(m.googleId) === primaryGid);

    if (primaryGid || primaryName) {
      if (primaryGid) seenIds.add(primaryGid);
      chips.push({
        googleId: primaryGid,
        name: (livePrimary && (livePrimary.nickname || livePrimary.name)) || primaryName,
        avatar: (livePrimary && livePrimary.avatar) || primaryAvatar,
        isPrimary: true
      });
    }

    allMembers.forEach(m => {
      const gid = String(m.googleId || '');
      if (!gid || seenIds.has(gid)) return;
      seenIds.add(gid);
      chips.push({
        googleId: gid,
        name: m.nickname || m.name || '成員',
        avatar: m.avatar || '',
        isPrimary: false
      });
    });

    const selectedIds = new Set((this.state.tempTaggedUsers || []).map(u => String(u.googleId)));

    return `
      <div class="flex flex-wrap gap-1.5">
        ${chips.map(m => {
          const isSelected = m.isPrimary || selectedIds.has(m.googleId);
          return `
            <button
              type="button"
              ${m.isPrimary ? 'disabled' : `onclick="PokecentersModule.toggleTagMember('${this.escapeHtml(m.googleId)}')"`}
              class="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full text-[11px] font-bold transition border ${
                isSelected
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 tap-scale'
              } ${m.isPrimary ? 'opacity-95 cursor-default' : 'tap-scale'}"
            >
              ${m.avatar
                ? `<img src="${this.escapeHtml(m.avatar)}" alt="" referrerpolicy="no-referrer" class="w-5 h-5 rounded-full object-cover" />`
                : `<span class="w-5 h-5 rounded-full ${isSelected ? 'bg-white/25 text-white' : 'bg-emerald-500/15 text-emerald-600'} text-[9px] font-black flex items-center justify-center">${this.escapeHtml(m.name.slice(0, 1))}</span>`
              }
              <span>${this.escapeHtml(m.name)}</span>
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
    const wrap = document.getElementById('pokecenter-tag-members-wrap');
    if (wrap) wrap.innerHTML = this.renderTagMembersSelectorHTML();
    const countEl = document.getElementById('pokecenter-tagged-count');
    if (countEl) countEl.textContent = `共 ${1 + (this.state.tempTaggedUsers || []).length} 人`;
  },

  closeCheckinModal() {
    const modal = document.getElementById('pokecenters-checkin-modal');
    if (modal) modal.remove();
    this.state.tempPhotos = [];
    this.state.tempTaggedUsers = [];
    this.state.checkinTargetCenterId = null;
    this.state.checkinEditRecordId = null;
  },

  renderTempPhotosHTML() {
    if (!this.state.tempPhotos.length) return '';
    return this.state.tempPhotos.map((src, idx) => `
      <div class="relative aspect-square rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm">
        <img src="${src}" alt="實拍預覽" class="w-full h-full object-cover cursor-pointer" onclick="PokecentersModule.openLightbox(this.src, '實拍預覽')" />
        <button
          type="button"
          onclick="PokecentersModule.removeTempPhoto(${idx})"
          class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/80 text-white flex items-center justify-center shadow tap-scale"
        >
          <i data-lucide="x" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    `).join('');
  },

  updateTempPhotosDOM() {
    const preview = document.getElementById('pokecenter-photos-preview');
    const countEl = document.getElementById('pokecenter-photo-count');
    const uploadLbl = document.getElementById('pokecenter-upload-label');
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
        App.showToast('部分照片處理失敗', 'error');
      }
    }
  },

  compressImage(file, maxDimension = 1000, quality = 0.78) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) return reject(new Error('Invalid image'));
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          let w = img.width, h = img.height;
          if (w > maxDimension || h > maxDimension) {
            if (w > h) { h = Math.round((h * maxDimension) / w); w = maxDimension; }
            else { w = Math.round((w * maxDimension) / h); h = maxDimension; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          let out = canvas.toDataURL('image/webp', quality);
          if (!out || !out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', quality);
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
    const centerId = this.state.checkinTargetCenterId;
    if (!centerId) return;

    const editId = this.state.checkinEditRecordId;
    const existing = editId ? this.state.records.find(r => r.id === editId) : null;
    const gUser = (window.AuthManager && AuthManager.isGoogleLoggedIn()) ? AuthManager.getUser() : null;

    const name = existing ? existing.userName : this.getCurrentUserName();
    const visitedDate = document.getElementById('pokecenter-checkin-date')?.value || new Date().toISOString().split('T')[0];
    const photos = [...this.state.tempPhotos];
    const taggedUsers = [...(this.state.tempTaggedUsers || [])];
    const userGoogleId = existing ? (existing.userGoogleId || '') : (gUser ? gUser.googleId : '');
    const userAvatar = existing ? (existing.userAvatar || '') : (gUser ? (gUser.avatar || '') : '');

    this.state.submitting = true;
    const btn = document.getElementById('pokecenter-checkin-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i><span>雲端同步中...</span>`;
      if (window.lucide) lucide.createIcons();
    }

    const record = {
      id: editId || `pc-${centerId}-${Date.now()}`,
      centerId: String(centerId),
      userName: name,
      userGoogleId,
      userAvatar,
      taggedUsers,
      status: 'collected',
      visitedDate,
      photos,
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      _pendingSync: true
    };

    try {
      const res = await CloudStorage.post('pokecenters_upsert', {
        record: this.mapRecordToRow(record)
      });
      if (res && res.record && Array.isArray(res.record.photos)) {
        record.photos = res.record.photos;
      }
      delete record._pendingSync;
      this.state.syncStatus = 'synced';
      App.showToast(editId ? '✅ 打卡紀錄已更新至 Google Drive！' : '🎉 寶可夢中心打卡成功並同步雲端！', 'success');
    } catch (err) {
      console.warn('[Pokecenters] Cloud sync error:', err);
      const isNeedUpdate = err.isNeedsDeploy || (err.message && err.message.includes('Unknown'));
      this.state.syncStatus = isNeedUpdate ? 'needs_setup' : 'offline';
      App.showToast(
        isNeedUpdate
          ? '已暫存本機（請更新部署新版 GAS 後點右上角雲端圖示同步）'
          : '已暫存於本機（稍後可重新同步）',
        'info'
      );
    } finally {
      this.state.submitting = false;
    }

    if (editId) {
      const idx = this.state.records.findIndex(r => r.id === editId);
      if (idx >= 0) this.state.records[idx] = record;
    } else {
      this.state.records.unshift(record);
    }

    this.saveLocalRecords();
    this.closeCheckinModal();
    if ('vibrate' in navigator) navigator.vibrate(25);
    this.refreshAfterRecordChange(centerId);
  },

  deleteCheckin(recordId) {
    const target = this.state.records.find(r => r.id === recordId);
    if (!target) return;

    App.confirm({
      title: '確定要移除這筆打卡紀錄嗎？',
      message: `將移除於 ${target.visitedDate || '未知日期'} 的寶可夢中心打卡與實拍照片。`,
      confirmText: '確定移除',
      cancelText: '取消',
      isDestructive: true,
      onConfirm: async () => {
        const centerId = target.centerId;
        this.state.records = this.state.records.filter(r => r.id !== recordId);
        this.saveLocalRecords();
        this.refreshAfterRecordChange(centerId);

        try {
          await CloudStorage.post('pokecenters_delete', { id: recordId });
          this.state.syncStatus = 'synced';
          App.showToast('✅ 已從 Google Drive 移除打卡紀錄', 'success');
        } catch (err) {
          App.showToast('已從本機移除', 'info');
        }
        this.updateSyncBadgeDOM();
      }
    });
  },

  // =========================================================================
  // Lightbox & Share / Copy Helpers
  // =========================================================================
  openLightbox(imgUrl, caption = '', centerId = null) {
    // Automatically assemble full swipeable photo gallery for this Pokémon Center when available!
    const targetCenterId = centerId || (this.state.currentView === 'detail' ? this.state.selectedCenterId : null);
    let gallery = [];
    if (targetCenterId) {
      const photos = this.getCenterPhotos(targetCenterId, false) || [];
      gallery = photos.map(p => ({
        url: p.src,
        caption: [p.userName, p.visitedDate].filter(Boolean).join(' · '),
        actionLabel: centerId ? '📍 前往此門市頁面' : null,
        onAction: centerId ? () => this.openDetail(centerId) : null
      }));
    }

    let startIdx = gallery.findIndex(item => item.url === imgUrl);
    if (startIdx < 0) {
      gallery = [{
        url: imgUrl,
        caption,
        actionLabel: centerId ? '📍 前往此門市頁面' : null,
        onAction: centerId ? () => this.openDetail(centerId) : null
      }];
      startIdx = 0;
    }

    if (window.App && typeof App.openLightbox === 'function') {
      App.openLightbox(gallery, startIdx);
    }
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

  shareCenterLink(centerId) {
    const c = this.state.centers.find(x => x.id === String(centerId));
    const base = window.location.href.split('#')[0];
    const url = `${base}#pokecenters/${encodeURIComponent(centerId)}`;
    this.copyText(url, `🔗 已複製「${c ? c.nameZh : '寶可夢中心'}」連結！`);
  },

  // =========================================================================
  // Main Render Entry
  // =========================================================================
  render() {
    this.init();

    if (this.state.currentView === 'map' && this.state.dataLoaded) {
      requestAnimationFrame(() => this.mountMap());
    }

    if (this.state.dataLoading && !this.state.dataLoaded) {
      return `
        <div class="pb-24 fade-in">
          ${this.renderTopBar()}
          <div class="mt-14 flex flex-col items-center justify-center space-y-3 text-slate-400">
            <div class="w-12 h-12 rounded-full border-4 border-rose-500/20 border-t-rose-500 animate-spin"></div>
            <p class="text-xs font-bold">正在載入全世界寶可夢中心資料...</p>
          </div>
        </div>
      `;
    }

    if (this.state.dataError && !this.state.dataLoaded) {
      return `
        <div class="pb-24 fade-in">
          ${this.renderTopBar()}
          <div class="mt-10 p-6 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-center space-y-3">
            <div class="text-3xl">⚠️</div>
            <p class="text-sm font-bold text-slate-800 dark:text-white">${this.escapeHtml(this.state.dataError)}</p>
            <button onclick="PokecentersModule.loadDataset()" class="px-5 py-2.5 rounded-2xl bg-rose-600 text-white text-xs font-bold tap-scale">重新載入</button>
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
    if (!container || App.activeTab !== 'pokecenters') return;
    container.innerHTML = this.render();
    if (window.lucide) lucide.createIcons();
  },

  renderTopBar() {
    const stats = this.getStats();
    return `
      <div class="flex items-center justify-between pt-0.5">
        <div class="min-w-0">
          <h1 class="text-base font-black text-slate-900 dark:text-white tracking-tight truncate">
            全世界寶可夢中心
          </h1>
          <p class="text-[10px] font-semibold text-slate-400 truncate">
            全球 ${stats.totalCenters || 29} 處官方門市 · 我已打卡 ${stats.collectedCount} 處
          </p>
        </div>

        <button
          id="pokecenters-sync-btn"
          onclick="PokecentersModule.syncWithCloud(true)"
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
      { id: 'list', label: '門市列表', icon: 'layout-grid' },
      { id: 'collection', label: '收集冊', icon: 'trophy' }
    ];
    return `
      <div class="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/50 dark:border-slate-700/50">
        ${tabs.map(t => {
          const active = this.state.currentView === t.id;
          return `
            <button
              onclick="PokecentersModule.switchSubTab('${t.id}')"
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
  // Search & Filter Controls
  // =========================================================================
  renderSearchAndFiltersHTML() {
    return `
      <div class="space-y-2">
        <div class="relative">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="text"
            id="pokecenters-search-input"
            value="${this.escapeHtml(this.state.searchQuery)}"
            oninput="PokecentersModule.handleSearchInput(this.value)"
            placeholder="搜尋門市、國家、城市或代表寶可夢..."
            class="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-400 shadow-sm"
          />
          <button
            id="pokecenters-search-clear"
            onclick="PokecentersModule.clearSearch()"
            class="${this.state.searchQuery ? '' : 'hidden'} absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center tap-scale"
          >
            <i data-lucide="x" class="w-3.5 h-3.5"></i>
          </button>
        </div>

        <div id="pokecenters-filter-pills-wrap" class="space-y-1.5">
          ${this.renderFilterPillsHTML()}
        </div>
      </div>
    `;
  },

  renderFilterPillsHTML() {
    const countriesHtml = this.COUNTRIES.map(c => `
      <button
        onclick="PokecentersModule.selectCountry('${c.id}')"
        class="shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold transition tap-scale ${
          this.state.selectedCountry === c.id
            ? 'bg-rose-600 text-white shadow-sm shadow-rose-600/25'
            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
        }"
      >
        ${c.name}
      </button>
    `).join('');

    const jpRegionsHtml = this.state.selectedCountry === 'JP' ? `
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        ${this.JP_REGIONS.map(r => `
          <button
            onclick="PokecentersModule.selectJpRegion('${r.id}')"
            class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
              this.state.selectedJpRegion === r.id
                ? 'bg-slate-800 dark:bg-white text-white dark:text-slate-900'
                : 'bg-slate-100 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400'
            }"
          >
            ${r.name}
          </button>
        `).join('')}
      </div>
    ` : '';

    const kindsHtml = this.KINDS.map(k => `
      <button
        onclick="PokecentersModule.selectKind('${k.id}')"
        class="shrink-0 px-2.5 py-1 rounded-xl text-[10px] font-bold transition tap-scale ${
          this.state.selectedKind === k.id
            ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
            : 'bg-white/80 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700/60'
        }"
      >
        ${k.name}
      </button>
    `).join('');

    const statuses = [
      { id: 'all', label: '全部狀態' },
      { id: 'my_collected', label: '✅ 我已打卡' },
      { id: 'any_collected', label: '👥 有人打卡' },
      { id: 'my_uncollected', label: '⭕ 我未打卡' }
    ];

    const statusHtml = statuses.map(s => `
      <button
        onclick="PokecentersModule.selectStatusFilter('${s.id}')"
        class="shrink-0 px-2.5 py-1 rounded-xl text-[10px] font-bold transition tap-scale ${
          this.state.statusFilter === s.id
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'bg-white/80 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700/60'
        }"
      >
        ${s.label}
      </button>
    `).join('');

    return `
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">${countriesHtml}</div>
      ${jpRegionsHtml}
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">${kindsHtml}</div>
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">${statusHtml}</div>
    `;
  },

  // =========================================================================
  // View 1: Interactive Worldwide Map
  // =========================================================================
  renderMapView() {
    const count = this.getFilteredCenters().length;
    return `
      <div class="space-y-3">
        ${this.renderSearchAndFiltersHTML()}

        <div class="relative rounded-3xl overflow-hidden border border-slate-200/80 dark:border-slate-700/80 shadow-lg bg-slate-200 dark:bg-slate-900">
          <div id="pokecenters-map" class="w-full h-[50vh] min-h-[330px] max-h-[480px]"></div>

          <div class="absolute top-3 left-3 z-[20] pointer-events-none">
            <div class="px-3 py-1.5 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-md border border-slate-200/60 dark:border-slate-700/60 text-[11px] font-extrabold text-slate-800 dark:text-slate-100 flex items-center space-x-1.5">
              <span class="w-2 h-2 rounded-full bg-rose-500"></span>
              <span id="pokecenters-map-count">顯示 ${count} 處門市</span>
            </div>
          </div>

          <div class="absolute bottom-3 right-3 z-[20] flex flex-col gap-2">
            <button
              onclick="PokecentersModule.toggleMapStyle()"
              class="w-10 h-10 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 tap-scale"
              title="切換地圖圖層（OSM / 日本地理院）"
            >
              <i data-lucide="layers" class="w-4 h-4"></i>
            </button>
            <button
              onclick="PokecentersModule.locateUser(true)"
              class="w-10 h-10 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-blue-600 dark:text-blue-400 tap-scale"
              title="定位我的位置"
            >
              <i data-lucide="locate-fixed" class="w-5 h-5"></i>
            </button>
            <button
              onclick="PokecentersModule.fitMapToFiltered()"
              class="w-10 h-10 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 tap-scale"
              title="縮放至全部結果"
            >
              <i data-lucide="maximize-2" class="w-4 h-4"></i>
            </button>
          </div>
        </div>

        <div id="pokecenters-map-preview">
          ${this.renderMapPreviewCardHTML()}
        </div>
      </div>
    `;
  },

  renderMapPreviewCardHTML() {
    const c = this.state.mapSelectedCenterId
      ? this.state.centers.find(x => x.id === this.state.mapSelectedCenterId)
      : null;

    if (!c) {
      return `
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 shadow-sm flex items-center justify-between gap-3">
          <div class="flex items-center space-x-3">
            <div class="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-500 flex items-center justify-center shrink-0">
              <i data-lucide="hand" class="w-5 h-5"></i>
            </div>
            <div>
              <p class="text-xs font-extrabold text-slate-800 dark:text-white">滑動世界地圖並點擊門市徽章</p>
              <p class="text-[11px] text-slate-400">查看代表寶可夢、營業時間、導航與拍照打卡</p>
            </div>
          </div>
          <button
            onclick="PokecentersModule.locateUser(true)"
            class="shrink-0 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 text-[11px] font-bold tap-scale"
          >
            找附近
          </button>
        </div>
      `;
    }

    const myCollected = this.isCenterCollectedByMe(c.id);
    const anyCollected = this.isCenterCollectedByAny(c.id);
    const photosCount = this.getCenterPhotos(c.id).length;
    const dist = this.getDistanceFromUser(c);

    return `
      <div class="p-3.5 rounded-3xl bg-white dark:bg-slate-800/95 border border-slate-200/80 dark:border-slate-700/80 shadow-md space-y-3 fade-in">
        <div class="flex items-center gap-3">
          <div class="relative shrink-0 cursor-pointer" onclick="PokecentersModule.openDetail('${c.id}')">
            <img
              src="${c.logo || c.hero || 'icons/pokecenter_icon.svg'}"
              alt="${this.escapeHtml(c.nameZh)}"
              class="w-16 h-16 rounded-2xl bg-white p-1.5 object-contain ring-4 ${myCollected ? 'ring-emerald-400/60' : anyCollected ? 'ring-amber-400/60' : 'ring-slate-100 dark:ring-slate-700'} shadow-md"
            />
            ${myCollected
              ? `<span class="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white dark:border-slate-800">✓</span>`
              : anyCollected
                ? `<span class="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-amber-500 text-white text-[9px] font-black flex items-center justify-center border-2 border-white dark:border-slate-800">●</span>`
                : ''
            }
          </div>

          <div class="flex-1 min-w-0 cursor-pointer" onclick="PokecentersModule.openDetail('${c.id}')">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-2 py-0.5 rounded-lg ${this.getKindBadgeClass(c.kind)} text-[10px] font-extrabold">
                ${this.getCountryFlag(c.country)} ${this.escapeHtml(this.getKindLabel(c.kind))}
              </span>
              ${myCollected
                ? `<span class="px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 text-[9px] font-extrabold">我已打卡</span>`
                : anyCollected
                  ? `<span class="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 text-[9px] font-extrabold">有人打卡</span>`
                  : ''
              }
              ${dist != null ? `<span class="text-[10px] font-bold text-blue-600 dark:text-blue-400">📍 ${this.formatDistance(dist)}</span>` : ''}
            </div>
            <h3 class="text-xs font-black text-slate-900 dark:text-white mt-1 truncate">
              ${this.escapeHtml(c.nameZh)}
            </h3>
            <p class="text-[11px] font-semibold text-rose-600 dark:text-rose-400 truncate mt-0.5">
              ${this.escapeHtml(c.mascots)}
            </p>
            <p class="text-[10px] text-slate-400 truncate mt-0.5">
              ${this.escapeHtml(c.buildingZh || c.cityZh)}
              ${photosCount > 0 ? ` · 📸 ${photosCount} 張實拍` : ''}
            </p>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <a
            href="${this.getGoogleMapsNavUrl(c)}"
            target="_blank"
            rel="noopener noreferrer"
            class="py-2.5 px-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center justify-center space-x-1.5 shadow-sm shadow-blue-600/25 tap-scale"
          >
            <i data-lucide="navigation" class="w-3.5 h-3.5"></i>
            <span>Google Maps 導航</span>
          </a>
          <button
            onclick="PokecentersModule.openDetail('${c.id}')"
            class="py-2.5 px-3 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-extrabold flex items-center justify-center space-x-1.5 shadow-sm tap-scale"
          >
            <i data-lucide="${anyCollected ? 'camera' : 'eye'}" class="w-3.5 h-3.5"></i>
            <span>${myCollected ? '看實拍 / 詳情' : '查看詳情 / 打卡'}</span>
          </button>
        </div>
      </div>
    `;
  },

  // =========================================================================
  // View 2: Store List View
  // =========================================================================
  renderListView() {
    return `
      <div class="space-y-3">
        ${this.renderSearchAndFiltersHTML()}
        <div id="pokecenters-list-grid-wrap">
          ${this.renderListGridHTML()}
        </div>
      </div>
    `;
  },

  renderListGridDOM() {
    const wrap = document.getElementById('pokecenters-list-grid-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderListGridHTML();
      if (window.lucide) lucide.createIcons();
    }
  },

  renderListGridHTML() {
    const filtered = this.getFilteredCenters();

    const headerBar = `
      <div class="flex items-center justify-between pt-0.5 pb-2">
        <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">
          共找到 <span class="text-slate-900 dark:text-white font-black">${filtered.length}</span> 處官方門市
        </span>
        <div class="flex items-center gap-1">
          ${[
            { id: 'default', label: '依地區' },
            { id: 'distance', label: '📍 離我最近' }
          ].map(o => `
            <button
              onclick="PokecentersModule.selectSort('${o.id}')"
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
          <p class="text-xs font-extrabold text-slate-700 dark:text-slate-200">找不到符合條件的寶可夢中心</p>
          <p class="text-[11px] text-slate-400">試著清除搜尋關鍵字或切換地區篩選</p>
        </div>
      `;
    }

    return `
      ${headerBar}
      <div class="space-y-2.5">
        ${filtered.map(c => {
          const myCollected = this.isCenterCollectedByMe(c.id);
          const anyCollected = this.isCenterCollectedByAny(c.id);
          const photosCount = this.getCenterPhotos(c.id).length;
          const dist = this.getDistanceFromUser(c);

          return `
            <div
              onclick="PokecentersModule.openDetail('${c.id}')"
              class="rounded-3xl bg-white dark:bg-slate-800/90 border ${
                myCollected
                  ? 'border-emerald-300/80 dark:border-emerald-700/70'
                  : anyCollected
                    ? 'border-amber-300/80 dark:border-amber-700/60'
                    : 'border-slate-200/80 dark:border-slate-700/70'
              } p-3.5 shadow-sm hover:shadow-md transition cursor-pointer tap-scale flex items-center gap-3.5"
            >
              <!-- Official Logo Thumbnail -->
              <div class="relative shrink-0">
                <img
                  src="${c.logo || c.hero || 'icons/pokecenter_icon.svg'}"
                  alt="${this.escapeHtml(c.nameZh)}"
                  loading="lazy"
                  class="w-16 h-16 rounded-2xl bg-white p-1.5 object-contain ring-[3px] ${
                    myCollected ? 'ring-emerald-400/70' : anyCollected ? 'ring-amber-400/70' : 'ring-slate-100 dark:ring-slate-700'
                  } shadow-sm"
                />
                ${photosCount > 0 ? `
                  <span class="absolute -bottom-1 -right-1 px-1.5 py-0.5 rounded-full bg-slate-900/85 text-white text-[9px] font-bold shadow">
                    📸 ${photosCount}
                  </span>
                ` : ''}
              </div>

              <!-- Store Info -->
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="px-2 py-0.5 rounded-lg ${this.getKindBadgeClass(c.kind)} text-[10px] font-extrabold">
                    ${this.getCountryFlag(c.country)} ${this.escapeHtml(c.countryZh)} · ${this.escapeHtml(this.getKindLabel(c.kind))}
                  </span>
                  ${myCollected ? `
                    <span class="px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[9px] font-black">✓ 我</span>
                  ` : anyCollected ? `
                    <span class="px-1.5 py-0.5 rounded-full bg-amber-500/90 text-white text-[9px] font-black">友</span>
                  ` : ''}
                </div>
                <h3 class="text-sm font-black text-slate-900 dark:text-white mt-1 truncate">
                  ${this.escapeHtml(c.nameZh)}
                </h3>
                <p class="text-[11px] font-semibold text-rose-600 dark:text-rose-400 truncate mt-0.5">
                  ${this.escapeHtml(c.mascots)}
                </p>
                <div class="flex items-center justify-between mt-1.5 text-[10px] text-slate-400">
                  <span class="truncate pr-2">${this.escapeHtml(c.buildingZh || c.cityZh)}${dist != null ? ` · 📍 ${this.formatDistance(dist)}` : ''}</span>
                  <a
                    href="${this.getGoogleMapsNavUrl(c)}"
                    target="_blank"
                    rel="noopener noreferrer"
                    onclick="event.stopPropagation()"
                    class="text-blue-600 dark:text-blue-400 font-extrabold flex items-center gap-0.5 shrink-0 hover:underline"
                  >
                    <i data-lucide="navigation" class="w-3 h-3"></i>
                    <span>導航</span>
                  </a>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  },

  // =========================================================================
  // View 3: Personal Collection Album (ONLY "我已打卡", Top 5 Recent)
  // =========================================================================
  selectCollectionRegionFilter(regionKey) {
    this.state.collectionRegionFilter = regionKey;
    this.state.collectionShowAll = false;
    const wrap = document.getElementById('pokecenters-collected-list-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderCollectedSectionHTML(this.getStats());
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  toggleCollectionShowAll() {
    this.state.collectionShowAll = !this.state.collectionShowAll;
    const wrap = document.getElementById('pokecenters-collected-list-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderCollectedSectionHTML(this.getStats());
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  toggleCollectionRegionExpand(regionKey) {
    this.state.expandedRegionKey = (this.state.expandedRegionKey === regionKey) ? null : regionKey;
    const wrap = document.getElementById('pokecenters-region-progress-wrap');
    if (wrap) {
      wrap.innerHTML = this.renderRegionProgressHTML(this.getStats());
      if (window.lucide) lucide.createIcons();
    } else {
      this.renderView();
    }
  },

  getCollectedSorted(stats) {
    const list = this.state.centers
      .filter(c => stats.collectedIds.has(c.id))
      .map(center => {
        const myCheckins = this.getCheckinsForCenter(center.id).filter(r => this.isMyCheckinRecord(r));
        const latest = myCheckins[0] || null;
        const photos = this.getCenterPhotos(center.id, true);
        return {
          center,
          checkins: myCheckins,
          latest,
          photos,
          sortKey: latest ? (latest.visitedDate || latest.createdAt || '') : ''
        };
      });
    list.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    return list;
  },

  renderCollectedSectionHTML(stats) {
    const allCollected = this.getCollectedSorted(stats);

    if (allCollected.length === 0) {
      return `
        <div class="space-y-2">
          <h2 class="text-xs font-black text-slate-800 dark:text-white px-1">
            ✅ 我已打卡的寶可夢中心 <span class="text-[10px] font-bold text-slate-400">(0)</span>
          </h2>
          <div class="p-6 rounded-3xl bg-white dark:bg-slate-800/70 border border-dashed border-slate-200 dark:border-slate-700 text-center space-y-2">
            <div class="text-2xl">🏥</div>
            <p class="text-xs font-extrabold text-slate-700 dark:text-slate-200">您目前還沒有已打卡的寶可夢中心</p>
            <p class="text-[11px] text-slate-400">在地圖或列表中點開門市並按「現場實拍打卡」，紀錄就會收錄在這裡！</p>
          </div>
        </div>
      `;
    }

    const countryCounts = {};
    allCollected.forEach(item => {
      const code = item.center.country;
      if (!countryCounts[code]) {
        countryCounts[code] = { code, label: `${this.getCountryFlag(code)} ${item.center.countryZh}`, count: 0 };
      }
      countryCounts[code].count++;
    });
    const collectedCountries = Object.values(countryCounts).sort((a, b) => b.count - a.count);

    if (this.state.collectionRegionFilter !== 'all' && !countryCounts[this.state.collectionRegionFilter]) {
      this.state.collectionRegionFilter = 'all';
    }

    const visibleItems = (this.state.collectionRegionFilter === 'all')
      ? allCollected
      : allCollected.filter(item => item.center.country === this.state.collectionRegionFilter);

    const INITIAL_LIMIT = 5;
    const hasMore = visibleItems.length > INITIAL_LIMIT;
    const displayItems = this.state.collectionShowAll
      ? visibleItems
      : visibleItems.slice(0, INITIAL_LIMIT);
    const hiddenCount = visibleItems.length - displayItems.length;

    const pillsHtml = collectedCountries.length > 1 ? `
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button
          onclick="PokecentersModule.selectCollectionRegionFilter('all')"
          class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
            this.state.collectionRegionFilter === 'all'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
          }"
        >
          全部 (${allCollected.length})
        </button>
        ${collectedCountries.map(p => `
          <button
            onclick="PokecentersModule.selectCollectionRegionFilter('${p.code}')"
            class="shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold transition tap-scale ${
              this.state.collectionRegionFilter === p.code
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80'
            }"
          >
            ${p.label} (${p.count})
          </button>
        `).join('')}
      </div>
    ` : '';

    return `
      <div class="space-y-2.5">
        <div class="flex items-center justify-between px-1">
          <h2 class="text-xs font-black text-slate-800 dark:text-white flex items-center gap-1.5">
            <span>✅ 我已打卡的寶可夢中心</span>
            <span class="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">(${allCollected.length})</span>
          </h2>
          <span class="text-[10px] font-semibold text-slate-400">依打卡時間排序</span>
        </div>

        ${pillsHtml}

        <div class="space-y-2.5">
          ${displayItems.map(({ center, latest, photos, checkins }) => `
            <div
              onclick="PokecentersModule.openDetail('${center.id}')"
              class="p-3.5 rounded-3xl bg-white dark:bg-slate-800/90 border border-emerald-200/80 dark:border-emerald-800/60 shadow-sm hover:shadow-md transition cursor-pointer tap-scale space-y-2.5"
            >
              <div class="flex items-center gap-3">
                <div class="relative shrink-0">
                  <img
                    src="${center.logo || center.hero || 'icons/pokecenter_icon.svg'}"
                    alt="${this.escapeHtml(center.nameZh)}"
                    loading="lazy"
                    class="w-14 h-14 rounded-2xl bg-white p-1 object-contain ring-[3px] ring-emerald-400/70 shadow-sm"
                  />
                  <span class="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white dark:border-slate-800">✓</span>
                </div>

                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">
                      ${this.getCountryFlag(center.country)} ${this.escapeHtml(center.countryZh)}
                    </span>
                    <span class="text-xs font-black text-slate-900 dark:text-white truncate">
                      ${this.escapeHtml(center.nameZh)}
                    </span>
                  </div>

                  <p class="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mt-0.5 truncate">
                    ${this.escapeHtml(center.buildingZh || center.cityZh)}
                  </p>

                  <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px] text-slate-400 font-semibold">
                    ${latest ? `<span>📅 ${this.escapeHtml(latest.visitedDate || '已打卡')}</span>` : ''}
                    ${latest ? `<span>· ${this.escapeHtml(this.getRecordParticipants(latest).map(u => u.name).join('、'))}${checkins.length > 1 ? ` (${checkins.length} 筆)` : ''}</span>` : ''}
                  </div>
                </div>

                <i data-lucide="chevron-right" class="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0"></i>
              </div>

              ${photos.length > 0 ? `
                <div class="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60 overflow-x-auto no-scrollbar">
                  ${photos.slice(0, 4).map(p => {
                    const cap = `${center.nameZh} · ${p.names} (${p.visitedDate || ''})`;
                    return `
                      <div
                        onclick="event.stopPropagation(); PokecentersModule.openLightbox(this.querySelector('img').src, this.dataset.caption, '${center.id}')"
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
          `).join('')}
        </div>

        ${hasMore ? `
          <button
            onclick="PokecentersModule.toggleCollectionShowAll()"
            class="w-full py-2.5 px-4 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs font-extrabold text-slate-700 dark:text-slate-200 shadow-sm flex items-center justify-center gap-1.5 tap-scale"
          >
            ${this.state.collectionShowAll ? `
              <span>收合為最近 ${INITIAL_LIMIT} 處門市</span>
              <i data-lucide="chevron-up" class="w-4 h-4"></i>
            ` : `
              <span>展開全部已打卡門市（還有 ${hiddenCount} 處）</span>
              <i data-lucide="chevron-down" class="w-4 h-4"></i>
            `}
          </button>
        ` : ''}
      </div>
    `;
  },

  renderRegionProgressHTML(stats) {
    return `
      <div class="space-y-2">
        <div class="flex items-center justify-between px-1">
          <h2 class="text-xs font-black text-slate-800 dark:text-white">
            🌍 各國與地區制霸進度
          </h2>
          <span class="text-[10px] font-semibold text-slate-400">點地區展開門市</span>
        </div>

        <div class="grid grid-cols-1 gap-2">
          ${stats.regionStats.map(r => {
            const rPct = Math.round((r.collected / r.total) * 100);
            const isComplete = r.collected > 0 && r.collected === r.total;
            const isExpanded = this.state.expandedRegionKey === r.region;
            const regionCenters = isExpanded
              ? this.state.centers
                  .filter(c => c.region === r.region)
                  .sort((a, b) => Number(this.isCenterCollectedByMe(b.id)) - Number(this.isCenterCollectedByMe(a.id)))
              : [];

            return `
              <div class="rounded-2xl bg-white dark:bg-slate-800/85 border ${
                isComplete ? 'border-amber-400/80 dark:border-amber-600/70' : 'border-slate-200/80 dark:border-slate-700/70'
              } shadow-sm overflow-hidden">
                <button
                  onclick="PokecentersModule.toggleCollectionRegionExpand('${r.region}')"
                  class="w-full p-3 text-left tap-scale space-y-1.5"
                >
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
                      <span>${r.countryFlag} ${this.escapeHtml(r.regionZh)}</span>
                      ${isComplete ? `<span class="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 text-[9px] font-black">👑 制霸</span>` : ''}
                    </span>
                    <span class="flex items-center gap-1.5">
                      <span class="font-bold ${r.collected > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}">
                        ${r.collected} / ${r.total}
                      </span>
                      <i data-lucide="${isExpanded ? 'chevron-up' : 'chevron-down'}" class="w-3.5 h-3.5 text-slate-400"></i>
                    </span>
                  </div>
                  <div class="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
                    <div class="h-full rounded-full ${isComplete ? 'bg-amber-400' : 'bg-emerald-500'}" style="width:${rPct}%"></div>
                  </div>
                </button>

                ${isExpanded ? `
                  <div class="px-3 pb-3 pt-1 border-t border-slate-100 dark:border-slate-700/60 space-y-2.5 fade-in">
                    <div class="grid grid-cols-2 gap-2">
                      ${regionCenters.map(c => {
                        const got = this.isCenterCollectedByMe(c.id);
                        return `
                          <button
                            onclick="PokecentersModule.openDetail('${c.id}')"
                            class="p-2.5 rounded-2xl border ${
                              got
                                ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-300/70 dark:border-emerald-700/60'
                                : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/60 dark:border-slate-700/50'
                            } flex items-center gap-2.5 text-left tap-scale"
                          >
                            <div class="relative shrink-0">
                              <img
                                src="${c.logo || c.hero || 'icons/pokecenter_icon.svg'}"
                                alt=""
                                loading="lazy"
                                class="w-11 h-11 rounded-xl bg-white p-1 object-contain ${got ? 'ring-2 ring-emerald-500' : 'opacity-45 grayscale'}"
                              />
                              ${got ? `<span class="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-500 text-white text-[9px] font-black flex items-center justify-center border border-white">✓</span>` : ''}
                            </div>
                            <div class="min-w-0 flex-1">
                              <div class="text-[11px] font-extrabold ${got ? 'text-slate-900 dark:text-white' : 'text-slate-400'} line-clamp-1">
                                ${this.escapeHtml(c.nameZh.replace('寶可夢中心 ', '').replace('寶可夢商店 ', ''))}
                              </div>
                              <div class="text-[9px] text-slate-400 line-clamp-1">${this.escapeHtml(c.cityZh)}</div>
                            </div>
                          </button>
                        `;
                      }).join('')}
                    </div>

                    <button
                      onclick="PokecentersModule.filterByRegionAndShow('${r.country}', '${r.region}', 'map')"
                      class="w-full py-2 rounded-xl bg-slate-100 dark:bg-slate-700/70 text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1.5 tap-scale"
                    >
                      <i data-lucide="map" class="w-3.5 h-3.5"></i>
                      <span>在地圖查看${this.escapeHtml(r.regionZh)}全部 ${r.total} 處門市</span>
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
    const pct = stats.totalCenters > 0 ? ((stats.collectedCount / stats.totalCenters) * 100).toFixed(1) : '0.0';

    return `
      <div class="space-y-4">
        <!-- Hero Progress Card -->
        <div class="p-5 rounded-3xl bg-gradient-to-br from-rose-600 via-red-600 to-slate-900 text-white shadow-xl shadow-rose-900/20 space-y-4">
          <div class="flex items-start justify-between">
            <div>
              <p class="text-[11px] font-bold text-rose-100/90 uppercase tracking-wider">我的世界寶可夢中心制霸進度</p>
              <div class="flex items-baseline gap-2 mt-1">
                <span class="text-3xl font-black tracking-tight">${stats.collectedCount}</span>
                <span class="text-sm font-bold text-white/70">/ ${stats.totalCenters} 處</span>
              </div>
            </div>
            <div class="px-3 py-1.5 rounded-2xl bg-white/15 backdrop-blur-md text-xs font-black">
              ${pct}%
            </div>
          </div>

          <div class="w-full h-2.5 rounded-full bg-black/25 overflow-hidden">
            <div class="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-400 transition-all duration-500" style="width:${Math.min(100, parseFloat(pct))}%"></div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 pt-1">
            <div class="p-2.5 rounded-2xl bg-white/10 backdrop-blur-sm text-center">
              <div class="text-base font-black">${stats.visitedCountriesCount} <span class="text-[10px] font-normal text-white/70">/ ${stats.totalCountriesCount}</span></div>
              <div class="text-[10px] text-white/80 font-semibold mt-0.5">已踩點國家</div>
            </div>
            <div class="p-2.5 rounded-2xl bg-white/10 backdrop-blur-sm text-center">
              <div class="text-base font-black">${stats.totalPhotos}</div>
              <div class="text-[10px] text-white/80 font-semibold mt-0.5">現場實拍照</div>
            </div>
          </div>
        </div>

        <div id="pokecenters-collected-list-wrap">
          ${this.renderCollectedSectionHTML(stats)}
        </div>

        <div id="pokecenters-region-progress-wrap">
          ${this.renderRegionProgressHTML(stats)}
        </div>
      </div>
    `;
  },

  // =========================================================================
  // View 4: Store Detail View
  // =========================================================================
  renderDetailView() {
    const c = this.state.centers.find(x => x.id === String(this.state.selectedCenterId));
    if (!c) {
      return `
        <div class="pb-24 fade-in space-y-4">
          <button onclick="PokecentersModule.closeDetail()" class="px-3 py-2 rounded-xl bg-white dark:bg-slate-800 text-xs font-bold flex items-center gap-1 tap-scale">
            <i data-lucide="chevron-left" class="w-4 h-4"></i> 返回寶可夢中心
          </button>
          <div class="p-8 rounded-3xl bg-white dark:bg-slate-800 text-center text-xs text-slate-400">
            找不到此寶可夢中心門市資料
          </div>
        </div>
      `;
    }

    const myCollected = this.isCenterCollectedByMe(c.id);
    const anyCollected = this.isCenterCollectedByAny(c.id);
    const checkins = this.getCheckinsForCenter(c.id);
    const dist = this.getDistanceFromUser(c);
    const coordsStr = `${c.lat}, ${c.lng}`;

    return `
      <div class="pb-24 space-y-4 fade-in">
        <!-- Top Bar -->
        <div class="flex items-center justify-between pt-0.5">
          <button
            onclick="PokecentersModule.closeDetail()"
            class="px-3 py-2 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-1 shadow-sm tap-scale"
          >
            <i data-lucide="chevron-left" class="w-4 h-4"></i>
            <span>返回</span>
          </button>

          <span class="text-xs font-black text-slate-500 dark:text-slate-400">
            ${this.getCountryFlag(c.country)} ${this.escapeHtml(c.countryZh)}
          </span>

          <button
            onclick="PokecentersModule.shareCenterLink('${c.id}')"
            class="w-9 h-9 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-sm tap-scale"
            title="複製頁面連結"
          >
            <i data-lucide="share-2" class="w-4 h-4"></i>
          </button>
        </div>

        <!-- Hero Storefront Showcase -->
        <div class="rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-md overflow-hidden">
          ${c.hero ? `
            <div class="relative h-44 bg-slate-200 dark:bg-slate-900 cursor-pointer" onclick="PokecentersModule.openLightbox('${c.hero}', '${this.escapeHtml(c.nameZh)}')">
              <img src="${c.hero}" alt="${this.escapeHtml(c.nameZh)}" class="w-full h-full object-cover" />
              <div class="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent"></div>
              ${myCollected ? `
                <span class="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-emerald-500 text-white text-[11px] font-black shadow-lg">
                  ✅ 我已打卡
                </span>
              ` : anyCollected ? `
                <span class="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-amber-500 text-white text-[11px] font-black shadow-lg">
                  👥 有人打卡
                </span>
              ` : ''}
            </div>
          ` : ''}

          <div class="p-5 flex flex-col items-center text-center space-y-3 ${c.hero ? '-mt-10 relative z-10' : ''}">
            <img
              src="${c.logo || 'icons/pokecenter_icon.svg'}"
              alt="${this.escapeHtml(c.nameZh)}"
              onclick="PokecentersModule.openLightbox('${c.logo || 'icons/pokecenter_icon.svg'}', '${this.escapeHtml(c.nameZh)} 官方徽章')"
              class="w-20 h-20 rounded-2xl bg-white p-2 object-contain ring-4 ${
                myCollected ? 'ring-emerald-400/80' : anyCollected ? 'ring-amber-400/80' : 'ring-white dark:ring-slate-800'
              } shadow-xl cursor-pointer tap-scale"
            />

            <div class="space-y-1">
              <span class="inline-block px-2.5 py-0.5 rounded-full ${this.getKindBadgeClass(c.kind)} text-[10px] font-extrabold">
                ${this.escapeHtml(c.regionZh)} · ${this.escapeHtml(this.getKindLabel(c.kind))}
              </span>
              <h1 class="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                ${this.escapeHtml(c.nameZh)}
              </h1>
              <p class="text-[11px] font-semibold text-slate-400">${this.escapeHtml(c.nameJa)}</p>
            </div>

            <!-- Mascot Pokémon Badges -->
            ${c.mascots ? `
              <div class="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                ${c.mascots.split('・').map(m => `
                  <span class="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-700/80 text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
                    ✨ ${this.escapeHtml(m.trim())}
                  </span>
                `).join('')}
              </div>
            ` : ''}
          </div>
        </div>

        <!-- Primary Action: Check-in Photo -->
        <button
          onclick="PokecentersModule.openCheckinModal('${c.id}')"
          class="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center space-x-2 tap-scale"
        >
          <i data-lucide="camera" class="w-4 h-4"></i>
          <span>${myCollected ? '新增實拍照 / 再次打卡' : '現場實拍打卡'}</span>
        </button>

        <!-- Location, Hours & Google Maps Navigation -->
        <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-xs font-black text-slate-800 dark:text-white flex items-center gap-1.5">
              <i data-lucide="map-pin" class="w-4 h-4 text-rose-500"></i>
              <span>門市資訊與導航</span>
            </h2>
            ${dist != null ? `<span class="text-[11px] font-extrabold text-blue-600 dark:text-blue-400">距離 ${this.formatDistance(dist)}</span>` : ''}
          </div>

          <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-700/60 space-y-2 text-xs">
            ${c.buildingZh ? `<p class="font-black text-slate-900 dark:text-white">🏢 ${this.escapeHtml(c.buildingZh)}</p>` : ''}
            ${c.address ? `<p class="text-[11px] text-slate-600 dark:text-slate-300 select-text leading-relaxed">${this.escapeHtml(c.address)}</p>` : ''}
            ${c.hours ? `<p class="text-[11px] text-slate-500 dark:text-slate-400">🕒 ${this.escapeHtml(c.hours)}</p>` : ''}
            <div class="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-200/60 dark:border-slate-700/50">
              <span class="font-mono">${coordsStr}</span>
              <button
                onclick="PokecentersModule.copyText('${coordsStr}', '📍 已複製精準座標！')"
                class="text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-1 tap-scale"
              >
                <i data-lucide="copy" class="w-3 h-3"></i> 複製座標
              </button>
            </div>
          </div>

          <a
            href="${this.getGoogleMapsNavUrl(c)}"
            target="_blank"
            rel="noopener noreferrer"
            class="w-full py-3.5 px-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-md shadow-blue-600/25 flex items-center justify-center space-x-2 tap-scale"
          >
            <i data-lucide="navigation" class="w-4 h-4"></i>
            <span>開啟 Google Maps 導航前往</span>
          </a>

          <div class="grid grid-cols-2 gap-2">
            <button
              onclick="PokecentersModule.focusCenterOnMap('${c.id}')"
              class="py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center justify-center gap-1.5 tap-scale"
            >
              <i data-lucide="map" class="w-3.5 h-3.5"></i>
              <span>在 App 地圖顯示</span>
            </button>
            <a
              href="${c.officialUrl}"
              target="_blank"
              rel="noopener noreferrer"
              class="py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center justify-center gap-1.5 tap-scale"
            >
              <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
              <span>查看官網原頁</span>
            </a>
          </div>
        </div>

        <!-- On-Site Check-in Photos Wall -->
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
              <p class="text-[11px] text-slate-400">逛完這間寶可夢中心，點擊上方「現場實拍打卡」留下紀錄吧！</p>
            </div>
          ` : `
            <div class="space-y-2.5">
              ${checkins.map(rec => {
                const participants = this.getRecordParticipants(rec);
                const participantNames = participants.map(u => u.name).join('、');
                return `
                  <div class="p-4 rounded-3xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 shadow-sm space-y-3">
                    <div class="flex items-start justify-between gap-2">
                      <div class="space-y-1.5 min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          ${participants.map(u => `
                            <span class="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700/80 border border-slate-200/70 dark:border-slate-600/60 text-xs font-extrabold text-slate-900 dark:text-white">
                              ${u.avatar
                                ? `<img src="${this.escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer" class="w-5 h-5 rounded-full object-cover" />`
                                : `<span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-black flex items-center justify-center">${this.escapeHtml((u.name || '玩').slice(0, 1))}</span>`
                              }
                              <span>${this.escapeHtml(u.name)}</span>
                            </span>
                          `).join('')}
                          ${rec._pendingSync ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400 font-bold">待同步</span>` : ''}
                        </div>
                        <div class="text-[10px] font-semibold text-slate-400 pl-0.5">
                          📅 ${this.escapeHtml(rec.visitedDate || '已打卡')}
                        </div>
                      </div>

                      <div class="flex items-center gap-1 shrink-0">
                        <button
                          onclick="PokecentersModule.openCheckinModal('${c.id}', '${rec.id}')"
                          class="p-1.5 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 tap-scale"
                          title="編輯相片或成員"
                        >
                          <i data-lucide="image-plus" class="w-4 h-4"></i>
                        </button>
                        <button
                          onclick="PokecentersModule.deleteCheckin('${rec.id}')"
                          class="p-1.5 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 tap-scale"
                          title="移除打卡紀錄"
                        >
                          <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                      </div>
                    </div>

                    ${(rec.photos && rec.photos.length > 0) ? `
                      <div class="grid ${rec.photos.length === 1 ? 'grid-cols-1' : rec.photos.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-2">
                        ${rec.photos.map(src => `
                          <div
                            onclick="PokecentersModule.openLightbox(this.querySelector('img').src, this.dataset.caption)"
                            data-caption="${this.escapeHtml(c.nameZh + ' · ' + participantNames + ' (' + (rec.visitedDate || '') + ')')}"
                            class="${rec.photos.length === 1 ? 'aspect-[4/3]' : 'aspect-square'} rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-700 cursor-pointer tap-scale"
                          >
                            <img src="${src}" alt="現場實拍照" loading="lazy" class="w-full h-full object-cover" />
                          </div>
                        `).join('')}
                      </div>
                    ` : `
                      <div class="flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-50 dark:bg-slate-900/50 text-[11px] text-slate-400">
                        <span>✅ 已踩點打卡（尚未上傳照片）</span>
                        <button onclick="PokecentersModule.openCheckinModal('${c.id}', '${rec.id}')" class="text-emerald-600 dark:text-emerald-400 font-bold tap-scale">
                          + 補傳相片
                        </button>
                      </div>
                    `}
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>
    `;
  }
};

window.PokecentersModule = PokecentersModule;
