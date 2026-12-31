const CACHE_NAME = 'my-app-v84';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './css/tailwind.min.css',
  './css/styles.css',
  './js/vendor/lucide.min.js',
  './js/vendor/mqtt.min.js',
  './js/vendor/qrcode.min.js',
  './js/vendor/leaflet.css',
  './js/vendor/MarkerCluster.css',
  './js/vendor/leaflet.js',
  './js/vendor/leaflet.markercluster.js',
  './js/mp-helper.js',
  './js/storage.js',
  './js/cloud.js',
  './js/auth.js',
  './js/app.js',
  './js/modules/dashboard.js',
  './js/modules/werewolf.js',
  './js/modules/codenames.js',
  './js/modules/arthur.js',
  './js/modules/colortone.js',
  './js/data/colortone-data.json',
  './js/modules/hiddenword.js',
  './js/data/hiddenword-data.json',
  './js/modules/larp.js',
  './js/modules/pokelids.js',
  './js/data/pokelids-data.json',
  './js/modules/pokecenters.js',
  './js/data/pokecenters-data.json',
  './js/modules/pokopia.js',
  './js/data/pokopia-data.json',
  './js/modules/whitelist.js',
  './js/modules/settings.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/pikachu_lid.png',
  './icons/pokecenter_icon.svg',
  './icons/pokopia_icon.svg',
  './icons/colortone_icon.svg',
  './icons/hiddenword_icon.svg',
  './icons/roles/card_icon.svg',
  './icons/roles/card_back.svg',
  './icons/roles/werewolf.svg',
  './icons/roles/minion.svg',
  './icons/roles/mason.svg',
  './icons/roles/seer.svg',
  './icons/roles/robber.svg',
  './icons/roles/troublemaker.svg',
  './icons/roles/drunk.svg',
  './icons/roles/insomniac.svg',
  './icons/roles/hunter.svg',
  './icons/roles/villager.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[ServiceWorker] Caching app shell');
      return cache.addAll(ASSETS_TO_CACHE);
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keyList) => {
      return Promise.all(
        keyList.map((key) => {
          if (key !== CACHE_NAME) {
            console.log('[ServiceWorker] Removing old cache', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Do not intercept or cache cloud API requests, Google Auth, or live map tiles
  if (
    event.request.url.includes('accounts.google.com') ||
    event.request.url.includes('script.google.com') ||
    event.request.url.includes('script.googleusercontent.com') ||
    event.request.url.includes('tile.openstreetmap.org') ||
    event.request.url.includes('cyberjapandata.gsi.go.jp')
  ) return;

  // Network-first for HTML/JS/CSS so mobile PWA always gets the latest update immediately;
  // falls back cleanly to offline cache when network is unavailable.
  const url = event.request.url;
  const isCodeAsset =
    event.request.mode === 'navigate' ||
    url.endsWith('/') ||
    url.includes('.html') ||
    url.includes('.js') ||
    url.includes('.css');

  if (isCodeAsset) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true }))
    );
    return;
  }

  // Cache-first for static assets (icons, JSON dataset, images)
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
      const fetchPromise = fetch(event.request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      }).catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
