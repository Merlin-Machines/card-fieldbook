// Keeps the app itself opening without a connection. Card searches and prices still need one.
// With a connection it always asks for the newest version first. The photo reader in ocr/ is big and never changes
// under the same name, so it is fetched once, the first time a photo is used, and then kept.
const NAME = 'fieldbook-3', OCR = 'ocr-7.0.0', FILES = ['./', 'index.html', 'style.css', 'core.js', 'names.js', 'photo.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, {cache:'reload'})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => (n.startsWith('fieldbook-') && n !== NAME) || (n.startsWith('ocr-') && n !== OCR)).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = u.origin + u.pathname;
  if (u.pathname.includes('/ocr/')) return e.respondWith(caches.open(OCR).then(c => c.match(key).then(hit => hit || fetch(e.request.url).then(r => { if (r.ok) e.waitUntil(c.put(key, r.clone()).catch(() => {})); return r; }))));
  e.respondWith(fetch(e.request.url, {cache:'no-cache'}).then(r => { if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(NAME).then(c => c.put(key, copy))); } return r; }).catch(() => caches.match(key).then(r => r || Response.error())));
});
