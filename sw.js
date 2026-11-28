// Service worker: permite instalar la app y abrir la interfaz sin conexión.
// Los datos siempre van a la red: nunca se cachean.
const VERSION = 'arm-v1';
const SHELL = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('arm-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com')) return;
  // página y configuración: red primero (así se actualiza sola), caché si no hay conexión
  if (req.mode === 'navigate' || url.pathname.endsWith('config.js')) {
    const clave = req.mode === 'navigate' ? 'index.html' : req;
    e.respondWith(fetch(req, { cache: 'no-store' }).then(r => { const c2 = r.clone(); caches.open(VERSION).then(c => c.put(clave, c2)); return r; }).catch(() => caches.match(clave)));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && (r.status === 200 || r.type === 'opaque')) { const c2 = r.clone(); caches.open(VERSION).then(c => c.put(req, c2)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
