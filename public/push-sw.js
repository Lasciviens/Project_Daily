// Web Push handlers, imported into the Workbox-generated service worker via
// vite.config's workbox.importScripts. Shows the notification on `push` and
// focuses/opens the app on click. Paths are resolved against the SW scope
// (…/Project_Daily/) so they work under the GitHub Pages base.

// The app icon's badge (the Badging API; on the iPhone the installed app with notifications allowed, iOS 16.4 on): a
// push may carry `unread` (in the declarative format: `notification.data.unread`), the bell's unread count as
// push-send counted it. The field is input: only a whole number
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
// `wait` false: the browser's answer is not waited for. While Safari hands a declarative push to the worker, its
// setAppBadge and clearAppBadge take the number at once and never answer (below).
async function showBadge(v, wait) {
  const n = badgeCount(v);
  const nav = self.navigator;
  if (n === null || !nav) return;
  try {
    if (!self.caches || !(await self.caches.has(BADGE_MARK))) return;
    const asked = n === 0 && typeof nav.clearAppBadge === 'function' ? nav.clearAppBadge()
      : typeof nav.setAppBadge === 'function' ? nav.setAppBadge(n) : null;
    if (wait) await asked;
    else if (asked && typeof asked.catch === 'function') asked.catch(() => { /* no badge here */ });
  } catch (_e) { /* no badge here */ }
}

// Where a push leads: an app route, `#/…`, in the characters the app's own routes use — letters, digits,
// `/ ? & = . _ ~ + -` and whole percent-escapes, with no `//` and no `..` anywhere (push-send's PUSH_ROUTE is the same
// pattern). The field is input: anything else opens Home, so the address a tap opens is always this app's own page
// (the scope) plus a route.
const ROUTE = /^(?!.*\/\/)(?!.*\.\.)#\/(?:[A-Za-z0-9/?&=._~+-]|%[0-9A-Fa-f]{2})*$/;
const HOME = '#/home';
function route(v) {
  return typeof v === 'string' && ROUTE.test(v) ? v : null;
}
// The route of an absolute address (a declarative push's `navigate`): only when it is exactly this app's page.
function routeOf(address) {
  if (typeof address !== 'string') return null;
  try {
    const u = new URL(address);
    const own = new URL(self.registration.scope);
    return u.origin === own.origin && u.pathname === own.pathname && !u.search ? route(u.hash) : null;
  } catch (_e) { return null; }
}
function routeIn(n) {
  const data = n && n.data && typeof n.data === 'object' ? n.data : {};
  return route(data.url) || routeOf(n && n.navigate) || HOME;
}

// What a push says, whichever shape arrived (docs/iphone-web-integration.md → Declarative Web Push):
// 1. Safari from iOS 18.4 hands a declarative push over as `event.notification`, the notification it is about to
//    show, with no `event.data`. It shows that one itself: `proposed` is true and the worker shows nothing.
// 2. Any other browser hands over the message: its `notification` member (the declarative format), or
// 3. the fields at the top (the shape from before that format).
function readPush(event) {
  const shown = event.notification;
  if (shown && typeof shown.title === 'string' && shown.title) {
    const data = shown.data && typeof shown.data === 'object' ? shown.data : {};
    return { proposed: true, title: shown.title, body: shown.body, tag: shown.tag, url: routeIn(shown), renotify: shown.renotify === true, unread: data.unread };
  }
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_e) { d = {}; }
  if (!d || typeof d !== 'object') d = {};
  const n = d.web_push === 8030 && d.notification && typeof d.notification === 'object' ? d.notification : null;
  if (n && typeof n.title === 'string' && n.title) {
    const data = n.data && typeof n.data === 'object' ? n.data : {};
    return { proposed: false, title: n.title, body: n.body, tag: n.tag, url: routeIn(n), renotify: n.renotify === true, unread: data.unread };
  }
  return { proposed: false, title: d.title, body: d.body, tag: d.tag, url: route(d.url) || HOME, renotify: d.renotify === true, unread: d.unread };
}

self.addEventListener('push', (event) => {
  const p = readPush(event);
  const title = typeof p.title === 'string' && p.title ? p.title : "Lasci's Board";
  // Each push names its tag (a notice's, a combined push's, the day's supplement reminder, morning push or digest);
  // the fallback is only for a payload without one.
  const tag = typeof p.tag === 'string' && p.tag ? p.tag : 'lascis';
  event.waitUntil((async () => {
    // A newer push with the same tag replaces the last: those still shown are closed first, where a tag alone may not
    // replace them (09.12.2026; getNotifications may be missing on the iPhone — then the tag alone).
    try { (await self.registration.getNotifications({ tag })).forEach((n) => n.close()); } catch (_e) { /* the tag alone */ }
    if (p.proposed) {
      // The browser shows the push's own notification once this ends, with the number set here — and it shows it also
      // when this worker fails or is gone. Nothing is shown from here (Safari would take it as a replacement and
      // refuse one without `navigate`), and the badge is not waited for (Safari never answers it here).
      await showBadge(p.unread, false);
      return;
    }
    await self.registration.showNotification(title, {
      body: typeof p.body === 'string' ? p.body : '',
      icon: self.registration.scope + 'logo.svg',
      badge: self.registration.scope + 'favicon.svg',
      data: { url: p.url },
      tag,
      // A reminder that replaces the last one with the same tag still alerts
      // (supplement reminders, migration 160); renotify needs a tag, which is set.
      renotify: p.renotify,
    });
    // After the notification is up (every push must show one on the iPhone): the icon's number.
    await showBadge(p.unread, true);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // A notification the browser showed from a declarative push opens its `navigate` by itself and never comes here;
  // one that does is read the same way.
  const rel = routeIn(event.notification);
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
