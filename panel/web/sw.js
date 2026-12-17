// Service worker del panel de Link: guarda la interfaz para que la app abra aunque el servidor esté apagado.
// Los datos (/api/) siempre se piden a la red: nunca se muestran datos viejos como si fueran actuales.
const CACHE = 'link-v39';
const BASE = ['/', '/index.html', '/estilos.css', '/tema.css', '/app.js', '/dom.js', '/util.js', '/avance.js', '/personaje.js', '/asomado.js', '/animacion.js', '/mando.js', '/pedido.js', '/proyectos.js', '/consola.js',
  '/consumo.js', '/encargos.js', '/memoria.js', '/graficas.js', '/jersey-10.woff2', '/icono-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Primero la red (siempre la versión nueva); la copia guardada solo si el servidor no responde.
  e.respondWith(fetch(e.request)
    .then((r) => {
      if (r.ok) {
        const copia = r.clone();
        caches.open(CACHE).then((c) => c.put(url.pathname === '/' ? '/index.html' : e.request, copia));
      }
      return r;
    })
    .catch(() => caches.match(url.pathname === '/' ? '/index.html' : e.request)));
});
