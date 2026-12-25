// Service worker do painel — SÓ avisos no celular (do Jabá, 25/12/2026). Não intercepta nenhuma página nem guarda cache.
// O push chega vazio; o texto vem de /api/push/avisos (ver api/push.js). Escopo: /painel-gutto.html.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let avisos = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) {
        const r = await fetch('/api/push/avisos?endpoint=' + encodeURIComponent(sub.endpoint), { cache: 'no-store' });
        if (r.ok) avisos = await r.json();
      }
    } catch (e) { /* sem rede: cai no aviso genérico */ }
    // o navegador exige mostrar algo a cada push; sem texto (sem rede, login vencido) → um aviso genérico que se substitui sozinho
    if (!avisos.length) avisos = [{ id: 'geral', titulo: 'Painel da loja', corpo: 'Tem novidade no painel.', url: '/painel-gutto.html' }];
    await Promise.all(avisos.map((a, i) => self.registration.showNotification(a.titulo, {
      body: a.corpo || '', icon: '/icone-192.png', badge: '/icone-192.png', tag: 'loja-' + (a.id || Date.now() + '-' + i),
      requireInteraction: true, vibrate: [200, 100, 200], data: { url: a.url || '/painel-gutto.html' },
    })));
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/painel-gutto.html', self.location.origin).href;
  event.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const painel = abertas.find((c) => c.url.includes('/painel-gutto.html'));
    if (painel) { await painel.focus(); painel.postMessage({ tipo: 'abrir-url', url }); return; }
    await self.clients.openWindow(url);
  })());
});
