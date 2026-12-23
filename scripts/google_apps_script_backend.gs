/**
 * ============================================================================
 * My App — Google Apps Script + Google Drive 雲端後端 API
 * 支援模組：劇本殺紀錄 (LARP) + 寶可夢井蓋圖鑑 (Poké Lids)
 *
 * 【部署／更新步驟】
 * 1. 將此檔案全部程式碼貼入 Google Apps Script 編輯器的 Code.gs（取代原有內容）並儲存。
 * 2. 點擊右上角「部署」→「管理部署作業」→ 點擊鉛筆編輯圖示。
 * 3. 版本選擇「建立新版本」→ 確認：
 *    - 執行身分：我 (您的 Google 帳號)
 *    - 誰可以存取：所有人
 * 4. 點擊「部署」（第一次執行會跳出 Google Drive 權限授權，請點進階→允許）。
 *    ※ 使用「管理部署作業 → 建立新版本」可保留原本的 /exec 網址不變！
 * ============================================================================
 */

const CONFIG = {
  API_KEY: 'myapp-drive-2026',
  ROOT_FOLDER_NAME: 'MyApp_Cloud_Data',
  LARP_DB_FILE: 'larp_db.json',
  LARP_PHOTO_FOLDER: 'larp_photos',
  POKELIDS_DB_FILE: 'pokelids_db.json',
  POKELIDS_PHOTO_FOLDER: 'pokelids_photos',
  POKECENTERS_DB_FILE: 'pokecenters_db.json',
  POKECENTERS_PHOTO_FOLDER: 'pokecenters_photos',
  USERS_DB_FILE: 'users_db.json',
  WHITELIST_DB_FILE: 'whitelist_db.json',
  ADMIN_GOOGLE_IDS: ['101951112464223818728']
};

function getDefaultWhitelist() {
  return {
    features: {
      werewolf: { mode: 'public', allowedGoogleIds: [] },
      codenames: { mode: 'public', allowedGoogleIds: [] },
      arthur: { mode: 'public', allowedGoogleIds: [] },
      colortone: { mode: 'public', allowedGoogleIds: [] },
      hiddenword: { mode: 'public', allowedGoogleIds: [] },
      larp: { mode: 'whitelist', allowedGoogleIds: [] },
      pokelids: { mode: 'whitelist', allowedGoogleIds: [] },
      pokecenters: { mode: 'whitelist', allowedGoogleIds: [] },
      pokopia: { mode: 'whitelist', allowedGoogleIds: [] }
    },
    updatedAt: ''
  };
}

function normalizeWhitelistDb(raw) {
  const defaults = getDefaultWhitelist();
  const srcFeatures = (raw && raw.features && typeof raw.features === 'object') ? raw.features : {};
  const merged = {};
  const allKeys = {};
  Object.keys(defaults.features).forEach(function(k) { allKeys[k] = true; });
  Object.keys(srcFeatures).forEach(function(k) { allKeys[k] = true; });

  Object.keys(allKeys).forEach(function(key) {
    const def = defaults.features[key] || { mode: 'whitelist', allowedGoogleIds: [] };
    const src = srcFeatures[key] || {};
    const mode = (src.mode === 'public' || src.mode === 'whitelist') ? src.mode : def.mode;
    const seen = {};
    const ids = [];
    (Array.isArray(src.allowedGoogleIds) ? src.allowedGoogleIds : def.allowedGoogleIds).forEach(function(id) {
      const s = String(id || '').trim();
      if (s && !seen[s]) {
        seen[s] = true;
        ids.push(s);
      }
    });
    merged[key] = { mode: mode, allowedGoogleIds: ids };
  });

  return {
    features: merged,
    updatedAt: (raw && raw.updatedAt) ? String(raw.updatedAt) : ''
  };
}

// ============================================================================
// HTTP Entry Points (doGet / doPost)
// ============================================================================

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (params.token !== CONFIG.API_KEY) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid token' });
    }

    const action = params.action || 'ping';

    if (action === 'ping') {
      ensureDriveStructure();
      return jsonResponse({
        ok: true,
        service: 'MyApp Google Drive Cloud',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'larp_get_all') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      return jsonResponse({
        ok: true,
        scripts: db.scripts || [],
        reviews: db.reviews || []
      });
    }

    if (action === 'pokelids_get_all') {
      const db = readJsonDb(CONFIG.POKELIDS_DB_FILE, { records: [] });
      return jsonResponse({
        ok: true,
        records: db.records || []
      });
    }

    if (action === 'pokecenters_get_all') {
      const db = readJsonDb(CONFIG.POKECENTERS_DB_FILE, { records: [] });
      return jsonResponse({
        ok: true,
        records: db.records || []
      });
    }

    if (action === 'users_get_all') {
      const db = readJsonDb(CONFIG.USERS_DB_FILE, { users: [] });
      return jsonResponse({
        ok: true,
        users: db.users || []
      });
    }

    if (action === 'whitelist_get') {
      const db = readJsonDb(CONFIG.WHITELIST_DB_FILE, getDefaultWhitelist());
      return jsonResponse({
        ok: true,
        whitelist: normalizeWhitelistDb(db)
      });
    }

    if (action === 'hiddenword_ping') {
      const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
      if (!apiKey || !String(apiKey).trim()) {
        return jsonResponse({ ok: false, configured: false, error: '尚未於指令碼屬性設定 GEMINI_API_KEY' });
      }
      return jsonResponse({ ok: true, configured: true, engine: 'gemini-embedding-001' });
    }

    if (action === 'hiddenword_similarity') {
      const secret = String(params.secret || '').trim();
      const guess = String(params.guess || '').trim();
      if (!secret || !guess) {
        return jsonResponse({ ok: false, error: 'Missing secret or guess word' });
      }
      const result = computeHiddenWordSimilarity(secret, guess);
      return jsonResponse(result);
    }

    return jsonResponse({ ok: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);

    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (body.token !== CONFIG.API_KEY) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid token' });
    }

    const action = body.action || '';
    const dirs = ensureDriveStructure();

    // ---------------- LARP: Create Script ----------------
    if (action === 'larp_create_script') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      const script = Object.assign({}, body.script);
      if (!script.id) script.id = 'script-' + Date.now();
      if (!script.created_at) script.created_at = new Date().toISOString();

      if (script.cover) {
        script.cover = saveDataUrlToDriveIfNeeded(script.cover, dirs.larpPhotos, 'cover_' + script.id);
      }

      db.scripts = (db.scripts || []).filter(function(s) { return String(s.id) !== String(script.id); });
      db.scripts.unshift(script);
      writeJsonDb(CONFIG.LARP_DB_FILE, db);

      return jsonResponse({ ok: true, script: script });
    }

    // ---------------- LARP: Update Script ----------------
    if (action === 'larp_update_script') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      const targetId = String(body.id || '');
      const updates = Object.assign({}, body.updates || {});

      if (updates.cover) {
        updates.cover = saveDataUrlToDriveIfNeeded(updates.cover, dirs.larpPhotos, 'cover_' + targetId);
      }

      let updatedScript = null;
      db.scripts = (db.scripts || []).map(function(s) {
        if (String(s.id) === targetId) {
          updatedScript = Object.assign({}, s, updates, { id: s.id });
          return updatedScript;
        }
        return s;
      });

      if (!updatedScript) {
        return jsonResponse({ ok: false, error: 'Script not found: ' + targetId });
      }

      writeJsonDb(CONFIG.LARP_DB_FILE, db);
      return jsonResponse({ ok: true, script: updatedScript });
    }

    // ---------------- LARP: Delete Script ----------------
    if (action === 'larp_delete_script') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      const targetId = String(body.id || '');

      const removedScript = (db.scripts || []).find(function(s) { return String(s.id) === targetId; });
      const removedReviews = (db.reviews || []).filter(function(r) { return String(r.script_id) === targetId; });

      db.scripts = (db.scripts || []).filter(function(s) { return String(s.id) !== targetId; });
      db.reviews = (db.reviews || []).filter(function(r) { return String(r.script_id) !== targetId; });
      writeJsonDb(CONFIG.LARP_DB_FILE, db);

      // Safely move ONLY Drive photo files strictly inside larp_photos/ to Trash
      if (removedScript && removedScript.cover) trashDriveUrlIfOwned(removedScript.cover, dirs.larpPhotos);
      removedReviews.forEach(function(r) {
        (r.photos || []).forEach(function(p) { trashDriveUrlIfOwned(p, dirs.larpPhotos); });
      });

      return jsonResponse({ ok: true });
    }

    // ---------------- LARP: Create Review ----------------
    if (action === 'larp_create_review') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      const review = Object.assign({}, body.review);
      if (!review.id) review.id = 'rev-' + Date.now();
      if (!review.created_at) review.created_at = new Date().toISOString();

      if (Array.isArray(review.photos) && review.photos.length > 0) {
        review.photos = review.photos.map(function(p, idx) {
          return saveDataUrlToDriveIfNeeded(p, dirs.larpPhotos, 'rev_' + review.id + '_' + idx);
        });
      } else {
        review.photos = [];
      }

      db.reviews = (db.reviews || []).filter(function(r) { return String(r.id) !== String(review.id); });
      db.reviews.unshift(review);
      writeJsonDb(CONFIG.LARP_DB_FILE, db);

      return jsonResponse({ ok: true, review: review });
    }

    // ---------------- LARP: Delete Review ----------------
    if (action === 'larp_delete_review') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      const targetId = String(body.id || '');

      const removed = (db.reviews || []).find(function(r) { return String(r.id) === targetId; });
      db.reviews = (db.reviews || []).filter(function(r) { return String(r.id) !== targetId; });
      writeJsonDb(CONFIG.LARP_DB_FILE, db);

      if (removed && Array.isArray(removed.photos)) {
        removed.photos.forEach(function(p) { trashDriveUrlIfOwned(p, dirs.larpPhotos); });
      }

      return jsonResponse({ ok: true });
    }

    // ---------------- LARP: Lossless Bulk Import (Migration) ----------------
    if (action === 'larp_bulk_import') {
      const db = readJsonDb(CONFIG.LARP_DB_FILE, { scripts: [], reviews: [] });
      const existingScriptIds = {};
      (db.scripts || []).forEach(function(s) { existingScriptIds[String(s.id)] = true; });
      const existingReviewIds = {};
      (db.reviews || []).forEach(function(r) { existingReviewIds[String(r.id)] = true; });

      let importedScripts = 0;
      let importedReviews = 0;

      (body.scripts || []).forEach(function(rawScript) {
        if (!rawScript || !rawScript.id || existingScriptIds[String(rawScript.id)]) return;
        const s = Object.assign({}, rawScript);
        if (!s.created_at) s.created_at = new Date().toISOString();
        if (s.cover) {
          s.cover = saveDataUrlToDriveIfNeeded(s.cover, dirs.larpPhotos, 'cover_' + s.id);
        }
        db.scripts.push(s);
        existingScriptIds[String(s.id)] = true;
        importedScripts++;
      });

      (body.reviews || []).forEach(function(rawRev) {
        if (!rawRev || !rawRev.id || existingReviewIds[String(rawRev.id)]) return;
        const r = Object.assign({}, rawRev);
        if (!r.created_at) r.created_at = new Date().toISOString();
        if (Array.isArray(r.photos)) {
          r.photos = r.photos.map(function(p, idx) {
            return saveDataUrlToDriveIfNeeded(p, dirs.larpPhotos, 'rev_' + r.id + '_' + idx);
          });
        } else {
          r.photos = [];
        }
        db.reviews.push(r);
        existingReviewIds[String(r.id)] = true;
        importedReviews++;
      });

      writeJsonDb(CONFIG.LARP_DB_FILE, db);
      return jsonResponse({
        ok: true,
        importedScripts: importedScripts,
        importedReviews: importedReviews,
        scripts: db.scripts,
        reviews: db.reviews
      });
    }

    // ---------------- Poké Lids: Upsert Check-in / Wishlist ----------------
    if (action === 'pokelids_upsert') {
      const db = readJsonDb(CONFIG.POKELIDS_DB_FILE, { records: [] });
      const rec = Object.assign({}, body.record);
      if (!rec.id) rec.id = 'chk-' + (rec.lid_id || '0') + '-' + Date.now();
      if (!rec.created_at) rec.created_at = new Date().toISOString();

      if (Array.isArray(rec.photos) && rec.photos.length > 0) {
        rec.photos = rec.photos.map(function(p, idx) {
          return saveDataUrlToDriveIfNeeded(p, dirs.pokelidsPhotos, 'lid_' + rec.lid_id + '_' + rec.id + '_' + idx);
        });
      } else {
        rec.photos = [];
      }

      let found = false;
      db.records = (db.records || []).map(function(item) {
        if (String(item.id) === String(rec.id)) {
          found = true;
          return Object.assign({}, item, rec);
        }
        return item;
      });
      if (!found) {
        db.records.unshift(rec);
      }

      writeJsonDb(CONFIG.POKELIDS_DB_FILE, db);
      return jsonResponse({ ok: true, record: rec });
    }

    // ---------------- Poké Lids: Delete Record ----------------
    if (action === 'pokelids_delete') {
      const db = readJsonDb(CONFIG.POKELIDS_DB_FILE, { records: [] });
      const targetId = String(body.id || '');

      const removed = (db.records || []).find(function(item) { return String(item.id) === targetId; });
      db.records = (db.records || []).filter(function(item) { return String(item.id) !== targetId; });
      writeJsonDb(CONFIG.POKELIDS_DB_FILE, db);

      if (removed && Array.isArray(removed.photos)) {
        removed.photos.forEach(function(p) { trashDriveUrlIfOwned(p, dirs.pokelidsPhotos); });
      }

      return jsonResponse({ ok: true });
    }

    // ---------------- Poké Lids: Bulk Upsert (Offline Queue Sync) ----------------
    if (action === 'pokelids_bulk_upsert') {
      const db = readJsonDb(CONFIG.POKELIDS_DB_FILE, { records: [] });
      const mapById = {};
      (db.records || []).forEach(function(item) { mapById[String(item.id)] = item; });

      (body.records || []).forEach(function(rawRec) {
        if (!rawRec || !rawRec.id) return;
        const rec = Object.assign({}, rawRec);
        if (!rec.created_at) rec.created_at = new Date().toISOString();
        if (Array.isArray(rec.photos) && rec.photos.length > 0) {
          rec.photos = rec.photos.map(function(p, idx) {
            return saveDataUrlToDriveIfNeeded(p, dirs.pokelidsPhotos, 'lid_' + rec.lid_id + '_' + rec.id + '_' + idx);
          });
        } else {
          rec.photos = [];
        }
        mapById[String(rec.id)] = rec;
      });

      const merged = Object.keys(mapById).map(function(k) { return mapById[k]; });
      merged.sort(function(a, b) {
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
      db.records = merged;
      writeJsonDb(CONFIG.POKELIDS_DB_FILE, db);

      return jsonResponse({ ok: true, records: db.records });
    }

    // ---------------- Poké Centers: Upsert Check-in ----------------
    if (action === 'pokecenters_upsert') {
      const db = readJsonDb(CONFIG.POKECENTERS_DB_FILE, { records: [] });
      const rec = Object.assign({}, body.record);
      if (!rec.id) rec.id = 'pc-' + (rec.center_id || '0') + '-' + Date.now();
      if (!rec.created_at) rec.created_at = new Date().toISOString();

      if (Array.isArray(rec.photos) && rec.photos.length > 0) {
        rec.photos = rec.photos.map(function(p, idx) {
          return saveDataUrlToDriveIfNeeded(p, dirs.pokecentersPhotos, 'center_' + rec.center_id + '_' + rec.id + '_' + idx);
        });
      } else {
        rec.photos = [];
      }

      let found = false;
      db.records = (db.records || []).map(function(item) {
        if (String(item.id) === String(rec.id)) {
          found = true;
          return Object.assign({}, item, rec);
        }
        return item;
      });
      if (!found) {
        db.records.unshift(rec);
      }

      writeJsonDb(CONFIG.POKECENTERS_DB_FILE, db);
      return jsonResponse({ ok: true, record: rec });
    }

    // ---------------- Poké Centers: Delete Record ----------------
    if (action === 'pokecenters_delete') {
      const db = readJsonDb(CONFIG.POKECENTERS_DB_FILE, { records: [] });
      const targetId = String(body.id || '');

      const removed = (db.records || []).find(function(item) { return String(item.id) === targetId; });
      db.records = (db.records || []).filter(function(item) { return String(item.id) !== targetId; });
      writeJsonDb(CONFIG.POKECENTERS_DB_FILE, db);

      if (removed && Array.isArray(removed.photos)) {
        removed.photos.forEach(function(p) { trashDriveUrlIfOwned(p, dirs.pokecentersPhotos); });
      }

      return jsonResponse({ ok: true });
    }

    // ---------------- Poké Centers: Bulk Upsert (Offline Queue Sync) ----------------
    if (action === 'pokecenters_bulk_upsert') {
      const db = readJsonDb(CONFIG.POKECENTERS_DB_FILE, { records: [] });
      const mapById = {};
      (db.records || []).forEach(function(item) { mapById[String(item.id)] = item; });

      (body.records || []).forEach(function(rawRec) {
        if (!rawRec || !rawRec.id) return;
        const rec = Object.assign({}, rawRec);
        if (!rec.created_at) rec.created_at = new Date().toISOString();
        if (Array.isArray(rec.photos) && rec.photos.length > 0) {
          rec.photos = rec.photos.map(function(p, idx) {
            return saveDataUrlToDriveIfNeeded(p, dirs.pokecentersPhotos, 'center_' + rec.center_id + '_' + rec.id + '_' + idx);
          });
        } else {
          rec.photos = [];
        }
        mapById[String(rec.id)] = rec;
      });

      const merged = Object.keys(mapById).map(function(k) { return mapById[k]; });
      merged.sort(function(a, b) {
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
      db.records = merged;
      writeJsonDb(CONFIG.POKECENTERS_DB_FILE, db);

      return jsonResponse({ ok: true, records: db.records });
    }

    // ---------------- Users: Upsert Google Signed-in Member ----------------
    if (action === 'users_upsert') {
      const rawUser = body.user || {};
      const gid = String(rawUser.googleId || '').trim();
      if (!gid) {
        return jsonResponse({ ok: false, error: 'Missing googleId' });
      }

      const db = readJsonDb(CONFIG.USERS_DB_FILE, { users: [] });
      const nowIso = new Date().toISOString();
      const cleanUser = {
        googleId: gid,
        name: String(rawUser.name || rawUser.nickname || '成員').trim(),
        nickname: String(rawUser.nickname || rawUser.name || '成員').trim(),
        avatar: String(rawUser.avatar || '').trim(),
        email: String(rawUser.email || '').trim(),
        updatedAt: nowIso
      };

      let found = false;
      db.users = (db.users || []).map(function(u) {
        if (String(u.googleId) === gid) {
          found = true;
          return Object.assign({}, u, cleanUser, {
            nickname: (rawUser.keepExistingNickname && u.nickname) ? u.nickname : cleanUser.nickname,
            email: cleanUser.email || u.email || ''
          });
        }
        return u;
      });
      if (!found) {
        db.users.push(cleanUser);
      }

      writeJsonDb(CONFIG.USERS_DB_FILE, db);
      const savedUser = db.users.find(function(u) { return String(u.googleId) === gid; }) || cleanUser;
      return jsonResponse({ ok: true, user: savedUser, users: db.users });
    }

    // ---------------- Whitelist: Admin-Only Save ----------------
    if (action === 'whitelist_save') {
      const adminId = String(body.adminGoogleId || '').trim();
      if (CONFIG.ADMIN_GOOGLE_IDS.indexOf(adminId) === -1) {
        return jsonResponse({ ok: false, error: 'Forbidden: 僅限管理員（Patrick）修改白名單設定' });
      }

      const normalized = normalizeWhitelistDb(body.whitelist || {});
      normalized.updatedAt = new Date().toISOString();
      writeJsonDb(CONFIG.WHITELIST_DB_FILE, normalized);
      return jsonResponse({ ok: true, whitelist: normalized });
    }

    // ---------------- Hidden Word: AI Semantic Similarity (POST) ----------------
    if (action === 'hiddenword_similarity') {
      const secret = String(body.secret || '').trim();
      const guess = String(body.guess || '').trim();
      if (!secret || !guess) {
        return jsonResponse({ ok: false, error: 'Missing secret or guess word' });
      }
      const result = computeHiddenWordSimilarity(secret, guess);
      return jsonResponse(result);
    }

    return jsonResponse({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

// ============================================================================
// Google Drive Helpers
// ============================================================================

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateFolder(parent, name) {
  const iter = parent.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent.createFolder(name);
}

function ensureDriveStructure() {
  // Strictly scope ONLY to MyApp_Cloud_Data directly under Google Drive root folder
  const driveRoot = DriveApp.getRootFolder();
  const rootIter = driveRoot.getFoldersByName(CONFIG.ROOT_FOLDER_NAME);
  const root = rootIter.hasNext() ? rootIter.next() : driveRoot.createFolder(CONFIG.ROOT_FOLDER_NAME);
  const larpPhotos = getOrCreateFolder(root, CONFIG.LARP_PHOTO_FOLDER);
  const pokelidsPhotos = getOrCreateFolder(root, CONFIG.POKELIDS_PHOTO_FOLDER);
  const pokecentersPhotos = getOrCreateFolder(root, CONFIG.POKECENTERS_PHOTO_FOLDER);
  return { root: root, larpPhotos: larpPhotos, pokelidsPhotos: pokelidsPhotos, pokecentersPhotos: pokecentersPhotos };
}

function readJsonDb(fileName, defaultObj) {
  const dirs = ensureDriveStructure();
  const iter = dirs.root.getFilesByName(fileName);
  if (!iter.hasNext()) {
    dirs.root.createFile(fileName, JSON.stringify(defaultObj), MimeType.PLAIN_TEXT);
    return defaultObj;
  }
  const file = iter.next();
  const content = file.getBlob().getDataAsString('UTF-8');
  if (!content || !content.trim()) return defaultObj;
  try {
    return JSON.parse(content);
  } catch (e) {
    return defaultObj;
  }
}

function writeJsonDb(fileName, dataObj) {
  const dirs = ensureDriveStructure();
  const iter = dirs.root.getFilesByName(fileName);
  const payload = JSON.stringify(dataObj);
  if (iter.hasNext()) {
    iter.next().setContent(payload);
  } else {
    dirs.root.createFile(fileName, payload, MimeType.PLAIN_TEXT);
  }
}

function saveDataUrlToDriveIfNeeded(imgStr, folder, filenamePrefix) {
  if (!imgStr || typeof imgStr !== 'string') return imgStr;
  // Keep SVG placeholder covers & already-hosted URLs intact
  if (imgStr.indexOf('data:image/svg+xml') === 0) return imgStr;
  if (imgStr.indexOf('http://') === 0 || imgStr.indexOf('https://') === 0) return imgStr;

  const match = imgStr.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return imgStr;

  const mimeType = match[1];
  const base64Data = match[2];
  let ext = 'jpg';
  if (mimeType.indexOf('webp') !== -1) ext = 'webp';
  else if (mimeType.indexOf('png') !== -1) ext = 'png';
  else if (mimeType.indexOf('gif') !== -1) ext = 'gif';

  const bytes = Utilities.base64Decode(base64Data);
  const safePrefix = String(filenamePrefix || 'img').replace(/[^a-zA-Z0-9_-]/g, '_');
  const blob = Utilities.newBlob(bytes, mimeType, safePrefix + '_' + Date.now() + '.' + ext);
  const file = folder.createFile(blob);

  // Make viewable by anyone with link so <img> renders smoothly for all friends
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  // Fast, reliable direct Google image URL (avoids drive.google.com/uc 403 cookie issues)
  return 'https://lh3.googleusercontent.com/d/' + file.getId() + '=w1200';
}

function trashDriveUrlIfOwned(url, allowedFolder) {
  if (!url || typeof url !== 'string' || !allowedFolder) return;
  const match = url.match(/lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) return;
  try {
    const file = DriveApp.getFileById(match[1]);
    const allowedId = allowedFolder.getId();
    // STRICT ISOLATION GUARD: Only allow trashing if this file lives DIRECTLY inside allowedFolder
    const parents = file.getParents();
    let isOwnedByAppFolder = false;
    while (parents.hasNext()) {
      if (parents.next().getId() === allowedId) {
        isOwnedByAppFolder = true;
        break;
      }
    }
    if (isOwnedByAppFolder) {
      file.setTrashed(true);
    }
  } catch (e) {
    // Ignore if already deleted or no permission
  }
}

// ============================================================================
// Hidden Word (魔鬼的計謀 3 關鍵字猜謎) — Gemini Embedding AI Similarity Engine
// Reads GEMINI_API_KEY strictly from Script Properties (never exposed to client)
// ============================================================================

function normalizeWordForMatch(w) {
  return String(w || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000\-_.,!?，。！？「」『』()（）]/g, '');
}

function getGeminiEmbeddingBatch(words, apiKey) {
  const cache = CacheService.getScriptCache();
  const vectors = {};
  const missing = [];

  words.forEach(function(w) {
    const clean = String(w || '').trim();
    if (!clean || vectors[clean]) return;
    const cached = cache.get('hw_emb_v1_' + clean);
    if (cached) {
      try {
        vectors[clean] = JSON.parse(cached);
        return;
      } catch (e) {}
    }
    if (missing.indexOf(clean) === -1) missing.push(clean);
  });

  if (missing.length > 0) {
    const models = ['gemini-embedding-001', 'text-embedding-004'];
    let lastErr = '';
    let succeeded = false;

    for (var m = 0; m < models.length; m++) {
      var modelName = models[m];
      try {
        var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + modelName + ':batchEmbedContents?key=' + encodeURIComponent(apiKey);
        var requests = missing.map(function(txt) {
          return {
            model: 'models/' + modelName,
            taskType: 'SEMANTIC_SIMILARITY',
            outputDimensionality: 768,
            content: { parts: [{ text: txt }] }
          };
        });
        var resp = UrlFetchApp.fetch(url, {
          method: 'post',
          contentType: 'application/json',
          payload: JSON.stringify({ requests: requests }),
          muteHttpExceptions: true
        });
        var code = resp.getResponseCode();
        var bodyText = resp.getContentText();
        if (code >= 200 && code < 300) {
          var parsed = JSON.parse(bodyText);
          var embs = parsed.embeddings || [];
          if (embs.length === missing.length) {
            for (var i = 0; i < missing.length; i++) {
              var vals = embs[i] && embs[i].values ? embs[i].values : null;
              if (!vals || !vals.length) throw new Error('Empty embedding vector');
              // Quantize slightly to 4 decimals so 768 floats stay well under CacheService 100KB limit
              var compact = vals.map(function(v) { return Math.round(v * 10000) / 10000; });
              vectors[missing[i]] = compact;
              try {
                cache.put('hw_emb_v1_' + missing[i], JSON.stringify(compact), 21600);
              } catch (ce) {}
            }
            succeeded = true;
            break;
          }
        }
        lastErr = 'Gemini HTTP ' + code + ': ' + bodyText.slice(0, 220);
      } catch (err) {
        lastErr = String(err && err.message ? err.message : err);
      }
    }

    if (!succeeded) {
      throw new Error(lastErr || 'Gemini Embedding API 呼叫失敗');
    }
  }

  return vectors;
}

function cosineSimilarity(vecA, vecB) {
  var len = Math.min(vecA.length, vecB.length);
  var dot = 0, normA = 0, normB = 0;
  for (var i = 0; i < len; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function computeHiddenWordSimilarity(secret, guess) {
  var apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey || !String(apiKey).trim()) {
    return { ok: false, error: '尚未在 Google Apps Script 指令碼屬性中設定 GEMINI_API_KEY' };
  }

  var normSecret = normalizeWordForMatch(secret);
  var normGuess = normalizeWordForMatch(guess);
  if (!normSecret || !normGuess) {
    return { ok: false, error: '請輸入有效的中文或英文詞彙' };
  }

  if (normSecret === normGuess) {
    return {
      ok: true,
      exact: true,
      score: 100,
      rawCos: 1
    };
  }

  var vectors = getGeminiEmbeddingBatch([secret, guess], String(apiKey).trim());
  var vecA = vectors[secret];
  var vecB = vectors[guess];
  if (!vecA || !vecB) {
    return { ok: false, error: '無法計算詞彙語意向量' };
  }

  var rawCos = cosineSimilarity(vecA, vecB);
  // Empirically calibrated for gemini-embedding-001 (SEMANTIC_SIMILARITY) on zh-TW nouns:
  // unrelated ~0.77-0.81 -> 4-17%, related ~0.86-0.89 -> 41-58%, strong ~0.92 -> 75%, near-synonym ~0.955+ -> 94-96%+
  var floor = 0.76;
  var ceil = 0.965;
  var t = Math.max(0, Math.min(1, (rawCos - floor) / (ceil - floor)));
  var calibrated = Math.round(Math.pow(t, 1.25) * 995) / 10;
  if (calibrated < 0.5) calibrated = 0.5;
  if (calibrated > 99.5) calibrated = 99.5;

  return {
    ok: true,
    exact: false,
    score: calibrated,
    rawCos: Math.round(rawCos * 10000) / 10000
  };
}
