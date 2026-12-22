// The number on the app's icon (the Badging API: navigator.setAppBadge / clearAppBadge). On the iPhone it shows for the
// app installed on the home screen once notifications are allowed (iOS 16.4 on); a browser without it does nothing.
// While the app is closed the service worker sets the same badge from a push (public/push-sw.js), within the same
// bounds. docs/features/notifications.md → Badge on the app icon.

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

/** Takes the number off the app's icon: nothing unread, notifications turned off on this device, signing out. */
export function clearAppIconBadge(): void {
  try {
    if (typeof navigator === 'undefined') return
    if ('clearAppBadge' in navigator) void navigator.clearAppBadge().catch(() => undefined)
    else if ('setAppBadge' in navigator) void (navigator as Navigator).setAppBadge(0).catch(() => undefined)
  } catch { /* no badge here */ }
}
