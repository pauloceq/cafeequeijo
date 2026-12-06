// Service worker do painel: permite instalar como aplicativo e abrir rápido.
// Dados (Supabase) sempre vêm da rede; só a "casca" do site fica guardada.
const CACHE = 'cafeequeijo-v1';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // página: tenta a rede (versão nova), cai no cache se estiver sem internet
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(req, c)); return r; })
      .catch(() => caches.match(req).then((r) => r || caches.match('./'))));
    return;
  }
  // arquivos com hash (js/css/ícones): cache primeiro
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(req, c)); }
    return r;
  })));
});
