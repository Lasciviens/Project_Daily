import { useEffect } from 'react'
import { useThisDeviceSubscribed } from '../../../shared/hooks/usePushNotifications'
import { allowPushBadge, forbidPushBadge, setAppIconBadge } from '../../../shared/push/appBadge'

// The app icon's badge while the app is open (the owner's choice of 22.12.2026, docs/features/notifications.md → Badge
// on the app icon): it says what the bell says. While the app is closed, a push sets it (public/push-sw.js).

/** When this page opened: an answer read before it is a copy kept from an earlier visit (shared/query/persist.ts). */
const PAGE_OPENED_AT = typeof performance !== 'undefined' && performance.timeOrigin ? performance.timeOrigin : Date.now()

/**
 * What the app's icon says: a number (0 takes the badge off), or null to leave it as it is.
 * - Notifications off on this device (`pushOn` false — the push switch's own state): no badge. No push would keep it
 *   right while the app is closed, so a number left there would only be an old one.
 * - No count yet, or only a copy kept from an earlier visit (`readAt` before the page opened): left as it is — a push
 *   may have set a newer number than that copy.
 * - While the switch's state is still being read, only "nothing unread" is acted on.
 */
export function appIconBadgeFor(unread: number | undefined, readAt: number, pushOn: boolean | undefined, openedAt = PAGE_OPENED_AT): number | null {
  if (pushOn === false) return 0
  if (unread === undefined || readAt < openedAt) return null
  return pushOn || unread === 0 ? unread : null
}

/** The app's icon follows the bell's unread count: `unread` and `readAt` are the bell's own query's answer and when it
 *  was read, so nothing is read twice. Set again after every read — a push may have changed the icon in between — and
 *  when notifications are turned on or off here. Called once, by the bell. */
export function useAppIconBadge(unread: number | undefined, readAt: number) {
  const pushOn = useThisDeviceSubscribed()
  // The mark that lets a push set the badge while the app is closed (appBadge.ts): made while notifications are on
  // here — at every start, should the browser have dropped it —, deleted when they are off. Signing out deletes it too.
  useEffect(() => {
    if (pushOn === true) void allowPushBadge()
    else if (pushOn === false) void forbidPushBadge()
  }, [pushOn])
  useEffect(() => {
    const badge = appIconBadgeFor(unread, readAt, pushOn)
    if (badge !== null) setAppIconBadge(badge)
  }, [unread, readAt, pushOn])
}
