// Web Push handlers, imported into the Workbox-generated service worker via
// vite.config's workbox.importScripts. Shows the notification on `push` and
// focuses/opens the app on click. Paths are resolved against the SW scope
// (…/Project_Daily/) so they work under the GitHub Pages base.
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_e) { d = {}; }
  const title = d.title || "Lasci's Board";
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: self.registration.scope + 'logo.svg',
    badge: self.registration.scope + 'favicon.svg',
    data: { url: d.url || '#/home' },
    // Each push names its own tag (a notice, a dose, the day's morning push or digest), so a newer push never
    // replaces an unseen older one; the fallback is only for a payload without one.
    tag: d.tag || 'lascis',
    // A reminder that replaces the last one with the same tag still alerts
    // (supplement reminders, migration 160); renotify needs a tag, which is set.
    renotify: d.renotify === true,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rel = (event.notification.data && event.notification.data.url) || '#/home';
  const target = self.registration.scope + rel;
  event.waitUntil((async () => {
    // Only this app's own windows — the ones this worker controls. Another project on the same github.io origin is
    // never brought forward (guardian, 09.12.2026: its navigate() would throw after the focus spent the tap's
    // permission), and an app window can always be navigated.
    const wins = await self.clients.matchAll({ type: 'window' });
    const own = wins.find((c) => 'focus' in c);
    if (own) {
      // Focus first, while the tap still allows bringing a window forward (awaiting navigate() first could spend that
      // permission); then go to the push's address. If navigating fails, the window stays as it is, in front: never a
      // second window.
      let w = own;
      try { w = (await own.focus()) || own; } catch (_e) { /* not allowed: still try to go there */ }
      try { await w.navigate(target); } catch (_e) { /* the app stays where it was */ }
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
