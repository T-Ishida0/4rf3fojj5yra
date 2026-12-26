// 画面の部品だけを端末に保存し、電波がなくても開けるようにする。
// 予報（api.open-meteo.com）は保存せず、毎回取りに行く。
const VERSION = 'wkidx-v11';
const SHELL = ['./', 'index.html', 'score.js?v=11', 'forecast.js?v=11', 'manifest.webmanifest',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // 予報APIなどはそのまま通す
  // 画面の部品: まず通信で最新を取り、だめなら保存してある物を使う
  // ブラウザの一時保存（GitHub Pagesは10分）を使わず、毎回サーバーに確かめる
  e.respondWith(fetch(e.request.url, {cache: 'no-cache', credentials: 'same-origin'}).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(m => m || caches.match('index.html'))));
});
