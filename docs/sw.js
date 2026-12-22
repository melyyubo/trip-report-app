// Service Worker：手機 App 的「離線管家」
// 第一次打開時，把 App 本身（畫面、程式、圖示）存進手機；之後沒網路也打得開。
// 紀錄資料不在這裡存，是 app.js 按「存到手機」時存進 localStorage。
const CACHE = 'trip-helper-v10';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
               'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // 換新版本時，把舊的存檔清掉
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== CACHE + '-fonts').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // 字體（Google Fonts）：第一次用到就存起來，之後沒網路也是同樣的字
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(CACHE + '-fonts').then(c => c.match(e.request).then(hit => hit ||
      fetch(e.request).then(res => { c.put(e.request, res.clone()); return res; }))));
    return;
  }
  if (url.origin !== location.origin) return;          // 後端 API：不經過管家，直接上網
  // App 本身：先上網拿最新的，拿不到（沒網路）就用手機裡存的
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
