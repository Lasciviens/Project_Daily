// The number on the app's icon (the Badging API: navigator.setAppBadge / clearAppBadge). On the iPhone it shows for the
// app installed on the home screen once notifications are allowed (iOS 16.4 on); a browser without it does nothing.
// While the app is closed the service worker sets the same badge from a push (public/push-sw.js), within the same
// bounds — and only while this app has left its mark (below). docs/features/notifications.md → Badge on the app icon.

/** The most the badge says (push-send and the service worker keep the same bound). */
export const APP_BADGE_MAX = 9999

/** Shows `count` on the app's icon; 0 clears it. Anything but a whole number from 0 up is ignored, and a browser
 *  without the badge does nothing. Never throws. */
export function setAppIconBadge(count: number): void {
  if (!Number.isInteger(count) || count < 0) return
  if (count === 0) { clearAppIconBadge(); return }
  try {
    if (typeof navigator !== 'undefined' && 'setAppBadge' in navigator) void navigator.setAppBadge(Math.min(count, APP_BADGE_MAX)).catch(() => undefined)
  } catch { /* no badge here */ }
}

/** The mark that lets a push set the badge: an empty cache of this name in Cache Storage, the one store the page and
 *  the service worker both read (public/push-sw.js keeps the same name and asks `caches.has`). The signed-in app makes
 *  it while notifications are on here; signing out deletes it. Why: sign-out keeps the browser's push subscription on
 *  purpose, so a push that arrives afterwards must find nothing that lets it put a number back on the icon. */
export const APP_BADGE_MARK = 'lasci-app-badge'

/** From now on a push may set the badge on this device. Never throws; without Cache Storage no push sets one. */
export async function allowPushBadge(): Promise<void> {
  try { if (typeof caches !== 'undefined') await caches.open(APP_BADGE_MARK) } catch { /* no mark: no badge from a push */ }
}

/** No push may set the badge on this device any more (notifications turned off here, signing out). Never throws. */
export async function forbidPushBadge(): Promise<void> {
  try { if (typeof caches !== 'undefined') await caches.delete(APP_BADGE_MARK) } catch { /* nothing to delete here */ }
}

/** Takes the number off the app's icon: nothing unread, notifications turned off on this device, signing out. */
export function clearAppIconBadge(): void {
  try {
    if (typeof navigator === 'undefined') return
    if ('clearAppBadge' in navigator) void navigator.clearAppBadge().catch(() => undefined)
    else if ('setAppBadge' in navigator) void (navigator as Navigator).setAppBadge(0).catch(() => undefined)
  } catch { /* no badge here */ }
}
