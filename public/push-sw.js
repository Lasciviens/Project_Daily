// Web Push handlers, imported into the Workbox-generated service worker via
// vite.config's workbox.importScripts. Shows the notification on `push` and
// focuses/opens the app on click. Paths are resolved against the SW scope
// (…/Project_Daily/) so they work under the GitHub Pages base.

// The app icon's badge (the Badging API; on the iPhone the installed app with notifications allowed, iOS 16.4 on): a
// push may carry `unread`, the bell's unread count as push-send counted it. The field is input: only a whole number
// from 0 to 9999 is taken (0 clears the badge); a payload without one, or with anything else, leaves the badge as it
// is. Where the browser has no badge, nothing happens; a badge that fails never stops the notification.
// A push sets the badge only while the signed-in app has left its mark: an empty cache of this name in Cache Storage
// (src/shared/push/appBadge.ts makes it while notifications are on, and sign-out deletes it). Sign-out keeps the
// browser's subscription, so without the mark a push that arrives afterwards would put a number back on the icon.
const BADGE_MARK = 'lasci-app-badge';
const BADGE_MAX = 9999;
function badgeCount(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= BADGE_MAX ? v : null;
}
async function showBadge(v) {
  const n = badgeCount(v);
  const nav = self.navigator;
  if (n === null || !nav) return;
  try {
    if (!self.caches || !(await self.caches.has(BADGE_MARK))) return;
    if (n === 0 && typeof nav.clearAppBadge === 'function') await nav.clearAppBadge();
    else if (typeof nav.setAppBadge === 'function') await nav.setAppBadge(n);
  } catch (_e) { /* no badge here */ }
}

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_e) { d = {}; }
  const title = d.title || "Lasci's Board";
  // Each push names its tag (a notice's, a combined push's, the day's supplement reminder, morning push or digest);
  // the fallback is only for a payload without one.
  const tag = d.tag || 'lascis';
  event.waitUntil((async () => {
    // A newer push with the same tag replaces the last: those still shown are closed first, where a tag alone may not
    // replace them (09.12.2026; getNotifications may be missing on the iPhone — then the tag alone).
    try { (await self.registration.getNotifications({ tag })).forEach((n) => n.close()); } catch (_e) { /* the tag alone */ }
    await self.registration.showNotification(title, {
      body: d.body || '',
      icon: self.registration.scope + 'logo.svg',
      badge: self.registration.scope + 'favicon.svg',
      data: { url: d.url || '#/home' },
      tag,
      // A reminder that replaces the last one with the same tag still alerts
      // (supplement reminders, migration 160); renotify needs a tag, which is set.
      renotify: d.renotify === true,
    });
    // After the notification is up (every push must show one on the iPhone): the icon's number.
    await showBadge(d.unread);
  })());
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
