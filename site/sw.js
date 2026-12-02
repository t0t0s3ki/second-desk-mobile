const key = 'second-desk-mobile-v12:' + self.registration.scope;
const files = ['./', './index.html', './app.js?v=12', './model.mjs', './calendar.js', './style.css?v=12', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(key).then((cache) => cache.addAll(files.map(file => new Request(new URL(file, self.registration.scope), { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((name) =>
    name.startsWith('second-desk-mobile-') && name.endsWith(':' + self.registration.scope) && name !== key
  ).map((name) => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (!files.some((file) => new URL(file, self.registration.scope).href === url.href)) return;
  event.respondWith(caches.open(key).then(async cache =>
    (await cache.match(event.request)) ?? fetch(event.request)
  ));
});
