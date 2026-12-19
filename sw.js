const CACHE_NAME = 'pvgas-pipeline-map-v1.9.2'; // v1.9.2: hiệu chỉnh đường bờ khu tiếp bờ theo Sentinel-2 – đổi tên để máy đã cài tải lại
const S2_CACHE_NAME = 'pvgas-s2-tiles-v1'; // kho đệm ô ảnh vệ tinh (giữ qua các lần cập nhật)
const MAX_S2_TILES = 600;                  // ~600 ô x 15–30 KB ≈ 10–18 MB
let s2CorsBlocked = false;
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

async function trimS2Cache() {
  try {
    const cache = await caches.open(S2_CACHE_NAME);
    const keys = await cache.keys();
    if (keys.length > MAX_S2_TILES) {
      await Promise.all(keys.slice(0, keys.length - MAX_S2_TILES).map((k) => cache.delete(k)));
    }
  } catch (e) {}
}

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
          .filter((k) => k !== CACHE_NAME && k !== S2_CACHE_NAME) // xóa bộ đệm bản cũ và kho ô phao tiêu cũ (pvgas-tiles-v1)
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

  // v1.7: Ô ảnh vệ tinh Sentinel-2 (EOX): ưu tiên bộ đệm trên máy; tải mới bằng CORS để lưu được (tối đa 600 ô).
  // Bỏ tham số "?r=1" (tải lại khi lỗi) khỏi khóa lưu đệm. Lỗi mạng -> trả lỗi để ứng dụng biết mà xử lý.
  if (reqUrl.includes('tiles.maps.eox.at/')) {
    const key = reqUrl.replace(/[?&]r=1$/, '');
    event.respondWith(
      caches.open(S2_CACHE_NAME).then((c) =>
        c.match(key).then((cached) => {
          if (cached) return cached;
          if (s2CorsBlocked) return fetch(event.request);
          return fetchWithTimeout(new Request(reqUrl, { mode: 'cors', credentials: 'omit' }), 15000)
            .then((res) => {
              if (res && res.ok) {
                c.put(key, res.clone()).then(trimS2Cache).catch(() => {});
                return res;
              }
              return fetch(event.request);
            })
            .catch(() => {
              if (self.navigator && self.navigator.onLine) s2CorsBlocked = true;
              return fetch(event.request);
            });
        })
      )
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
