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
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Focus first, while the tap still allows bringing a window forward (awaiting navigate() first could spend that
    // permission); then go to the push's address. A window this worker doesn't control can't be navigated (navigate()
    // throws), so the next window is tried, and last a new one opens at the address.
    for (const c of wins) {
      if (!('focus' in c)) continue;
      try {
        const w = (await c.focus()) || c;
        await w.navigate(target);
        return;
      } catch (_e) { /* not this window */ }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
