const CACHE_NAME = 'pvgas-pipeline-map-v1.6'; // v1.6: dừng GPS khi chạy nền để tiết kiệm pin – đổi tên để máy đã cài tải lại
const NAV_TIMEOUT_MS = 3500;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './pipelines-data.js',
  './basemap-data.js',
  './logo-pvgas.jpg',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-maskable-512.png'
];
const CDN_ASSETS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/leaflet@1.9.4/dist/images/layers.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/layers-2x.png',
  'https://unpkg.com/@turf/turf@6/turf.min.js'
];

function fetchWithTimeout(request, ms) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (controller) {
        try { controller.abort(); } catch (e) {}
      }
      reject(new Error('timeout'));
    }, ms);
    const opts = controller ? { signal: controller.signal } : undefined;
    fetch(request, opts)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_ASSETS);
      await Promise.allSettled(
        CDN_ASSETS.map((url) =>
          fetch(url, { mode: 'cors' })
            .then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch(() => {})
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME) // v1.5: xóa cả kho đệm ô phao tiêu cũ (pvgas-tiles-v1)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const reqUrl = event.request.url;
  if (
    event.request.method !== 'GET' ||
    reqUrl.includes('script.google.com') ||
    reqUrl.includes('script.googleusercontent.com')
  ) {
    return;
  }

  // Network-First kèm timeout 3.5s (AbortController) cho trang HTML chính: tránh treo khi sóng 4G ngoài khơi yếu (lie-fi)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(event.request, NAV_TIMEOUT_MS)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return networkRes;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // Cache-First cho dữ liệu tuyến ống, logo và thư viện cốt lõi
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((networkRes) => {
          if (
            networkRes &&
            networkRes.status === 200 &&
            (reqUrl.startsWith(self.location.origin) || reqUrl.includes('unpkg.com'))
          ) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
          }
          return networkRes;
        })
        .catch(() => new Response('', { status: 204 }));
    })
  );
});
