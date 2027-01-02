/* Offline dos apps locais servidos em http://127.0.0.1:8080.
   Página: rede primeiro (pega edições), cache como rede de segurança quando o servidor está desligado.
   O localStorage não é afetado: a origem continua sendo a mesma. */
const CACHE = 'rpg-local-v52';
const PAGES = [
  './index.html', './Fichas%20m%C3%BAltiplas.html', './Leitor%20pr%C3%A9%20sess%C3%A3o.html',
  './css/base.css', './css/sheet.css', './css/inventory.css', './css/overlays.css', './css/responsive.css', './css/map.css', './css/print.css', './css/gate.css',
  './js/map.js', './js/colorwheel.js', './js/core.js', './js/sheet.js', './js/stunts.js', './js/inventory.js', './js/view.js', './js/ui.js', './js/rolls.js', './js/data.js', './js/wire.js', './js/cloud.js', './js/gate.js', './js/init.js',
  './dice/style.css', './dice/css-dice-roller.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(PAGES.map((p) => c.add(p).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  /* CSS/JS/imagens: rede primeiro, cache só como reserva offline.
     Assim uma edição nova aparece na primeira recarga, sem ficar presa no cache. */
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
