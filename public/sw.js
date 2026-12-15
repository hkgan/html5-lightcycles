/* LIGHTCYCLES 霓虹光轮 · Service Worker
 * 策略：/api/ 一律直连网络（登录、排行榜实时数据不进缓存）；
 *       页面导航 network-first（离线回落缓存壳）；静态资源 stale-while-revalidate。
 */
const CACHE = 'lightcycles-shell-v5';
const SHELL = [
  '/',
  '/index.html',
  '/sunset.html',
  '/classic.css',
  '/sunset.css',
  '/social.css',
  '/vendor/nacl.js',
  '/theme-classic.js',
  '/theme-sunset.js',
  '/app.js',
  '/manifest.webmanifest',
  '/manifest-sunset.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/sunset-192.png',
  '/icons/sunset-512.png',
  '/icons/sunset-maskable-512.png',
  '/icons/sunset-apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // 实时接口不经过 SW 缓存

  // 页面导航：网络优先，离线回落缓存
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          const alias = url.pathname === '/' ? '/index.html' : url.pathname === '/sunset' ? '/sunset.html' : url.pathname === '/classic' ? '/index.html' : url.pathname;
          const hit = (await cache.match(alias)) || (await cache.match('/index.html'));
          return hit || new Response('当前处于离线状态，请连接网络后重试。', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        })
    );
    return;
  }

  // 静态资源：先回缓存并后台更新
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req)
      .then((res) => {
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })
      .catch(() => null);
    if (hit) return hit;
    const res = await net;
    return res || new Response('', { status: 504, statusText: 'Offline' });
  })());
});
