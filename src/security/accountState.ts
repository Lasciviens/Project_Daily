import { toast, useCalendarStore } from '../app/store'
import { forgetCalendarPrefs } from '../features/calendar/areas/calendarPrefsMemory'
import { forgetWeather } from '../features/home/api/weatherMemory'
import { forgetLayouts } from '../shared/hooks/useLayoutMemory'
import { forgetUnsavedText } from '../shared/utils/unsavedText'
import { forgetOutbox } from '../shared/outbox/door'
import { forgetKeptAnswers } from '../shared/query/persist'
import { fetchThisDeviceKind, forgetPushSubscription, readThisSubscription, savePushSubscription } from '../shared/push/pushApi'
import { clearAppIconBadge, forbidPushBadge } from '../shared/push/appBadge'

// What signing out must leave behind (security audit 10.10.2026). Before this,
// sign-out only ended the Supabase session: the Google token, the AI chat, the
// cached API answers and this device's morning-brief subscription all stayed,
// so the next account in this browser inherited them and the brief kept coming.
// Drafts (Dev Requests, a Shop chain being built, the Diary's unsaved words) stay on purpose — nothing
// typed is ever lost, and a session that expires lands here too.
// This install's push id (shared/push/pushApi.ts, 'lasci.push.deviceId', 223) stays too: it names the install, not the
// account — every row it marks is the signed-in account's own, and the next account here saves and lists its own.
// 'lasci.met.retiring' (home/api/metNotice.ts) stays as well: MET's product names and the day each was logged, nothing of the account.

// Kept here as text so the shell doesn't load the Games code; the verify script
// checks the stores still use these names.
const IGDB_BATCH_KEY = 'lasci.igdbBatch'
// Everything Games keeps under this prefix is the account's: the daily auto-sync marks ('lasci.games.autoSync.<library>'),
// Scrape → Fix all's run ('lasci.games.scrapeQueue': its place — this account's game ids — and the "None of these" answers)
// and the Duplicates list's remembered Keep / Take out ('lasci.games.dupChoices': it names the account's games).
const GAMES_PREFIX = 'lasci.games.'
const SHOP_HANDOVER_TICKS_KEY = 'lasci.shop.handover'
// Kept here as text too (useOwnedLayout's OWNED_LAYOUT_KEY): the shell never loads the Shop's code.
const SHOP_OWNED_VIEW_KEY = 'lasci.shop.ownedView'
// The same for Personal → Month's hidden kinds (useMonthKinds' MONTH_KINDS_KEY).
const MONTH_HIDDEN_KEY = 'lasci.daily.monthHidden'
// …and the Day plan's and the month's iPhone calendar filter (importCardRules' IMPORT_FILTER_KEY: it names a calendar).
const IPHONE_FILTER_KEY = 'lasci.daily.iphoneFilter'
// …and the Notifications page's collapsed types (useCollapsedNoticeGroups' COLLAPSED_NOTICE_GROUPS_KEY).
const COLLAPSED_NOTICE_GROUPS_KEY = 'lasci.notifications.collapsed'

// …and Media's last searches (recentSearches' RECENT_SEARCHES_KEY: titles this account looked for).
const MEDIA_SEARCHES_KEY = 'lasci.media.searches'

const PUSH_LOOKUP_MS = 3000

/** Stops the morning brief for this device. Runs while the session still works. */
export async function forgetThisDevicePush(): Promise<void> {
  try {
    const sub = await readThisSubscription(PUSH_LOOKUP_MS).catch(() => null)
    // The browser keeps its subscription, so signing in again re-registers it
    // (refreshThisDevicePush saves it on the next app start). This install's
    // rows go by its install id (223) — also when the browser has no
    // subscription any more — and by its address when it has one.
    await forgetPushSubscription(sub?.endpoint ?? null)
  } catch { /* never blocks sign-out */ }
}

/**
 * Saves this device's subscription on every app start (223: one row per
 * install; the login session and time are stamped by 140's trigger), so a
 * signed-in device keeps its brief and one that signs back in gets it again.
 * A device removed from Settings → Notifications' list is told so here: its
 * browser lets go of the subscription and the owner is told once, so every
 * switch reads off until notifications are turned on there again. Answers
 * whether the account's devices changed.
 */
export async function refreshThisDevicePush(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) return false
  try {
    const sub = await readThisSubscription(PUSH_LOOKUP_MS)
    if (!sub) return false
    if (await savePushSubscription(sub, false) === 'removed') {
      // Only once the browser let go: until then the server keeps saying "removed". From then on the owner is told and
      // the devices refresh (the caller invalidates qk.pushDevices on true) whatever the forget does — it is best
      // effort (review, 14.12.2026: a failed forget skipped the toast and the refresh, so every switch still read on).
      if (await sub.unsubscribe()) {
        await forgetPushSubscription(sub.endpoint).catch(() => undefined)
        // A computer may have removed itself (it has no switch, only its row's Remove): no "another device" there.
        const kind = await fetchThisDeviceKind().catch(() => 'mobile' as const)
        toast.info(kind === 'desktop' ? 'Removed from the devices list — no pushes here.' : 'Removed on another device — notifications are off here.')
      }
    }
    return true
  } catch { return false /* best effort */ }
}

/** Clears state that belongs to the account that just signed out. */
export async function clearAccountState(): Promise<void> {
  // The answers the app keeps for a fast start (shared/query/persist.ts): the device copy and the memory behind it.
  // Started first (memory is emptied at once), awaited last: the reload after a sign-out must not cut the delete short.
  let answersGone: Promise<void> = Promise.resolve()
  try { answersGone = forgetKeptAnswers() } catch { /* */ }
  // The taps that waited for a connection (shared/outbox): this account's words. The sign-out's own button asked first (askSignOut).
  let tapsGone: Promise<void> = Promise.resolve()
  try { tapsGone = forgetOutbox() } catch { /* */ }
  // The weather's last answers, by position (where the phone was), and any forecast read still under way.
  try { forgetWeather() } catch { /* */ }
  // The Google token; the write also drops a Google calendar list an older version kept (store.ts → partialize).
  try { useCalendarStore.getState().setAccessToken(null) } catch { /* */ }
  try { localStorage.removeItem('lasci-ai-chat') } catch { /* */ }
  try { localStorage.removeItem('lasci.googleTasks.warnedError') } catch { /* */ }
  // Google Calendar's retry list of repeating plans (gone with Google Calendar, 25.11.2026; a device may still hold
  // one — it names this account's plans).
  try { localStorage.removeItem('lasci.calendarSeries.pending') } catch { /* */ }
  // Which areas are on Apple Calendar (the remembered copy of Settings → Calendar).
  try { forgetCalendarPrefs() } catch { /* */ }
  // What the pages looked like when their data last landed (row counts, heights): this account's.
  try { forgetLayouts() } catch { /* */ }
  try { forgetUnsavedText() } catch { /* */ }
  // Which weigh-in, workout and prices were last looked at here (arrivedMemory.ts), as marks; its memory goes with the reload.
  try { localStorage.removeItem('lasci.lastSeen') } catch { /* */ }
  // Shop: the hand-over steps ticked for this account's things (useShopSelling's HANDOVER_TICKS_KEY).
  try { localStorage.removeItem(SHOP_HANDOVER_TICKS_KEY) } catch { /* */ }
  // Shop: how Owned shows its things (rows, list, big pictures).
  try { localStorage.removeItem(SHOP_OWNED_VIEW_KEY) } catch { /* */ }
  // Personal → Month: which kinds of lines under the dates are hidden.
  try { localStorage.removeItem(MONTH_HIDDEN_KEY) } catch { /* */ }
  try { localStorage.removeItem(IPHONE_FILTER_KEY) } catch { /* */ }
  // Notifications: which types the page shows collapsed.
  try { localStorage.removeItem(COLLAPSED_NOTICE_GROUPS_KEY) } catch { /* */ }
  // Media: the last searches.
  try { localStorage.removeItem(MEDIA_SEARCHES_KEY) } catch { /* */ }
  // Games: the IGDB review list (this account's games), the daily auto-sync marks, the Fix all run and the duplicates' choices.
  try { localStorage.removeItem(IGDB_BATCH_KEY) } catch { /* */ }
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
    for (const k of keys) if (k?.startsWith(GAMES_PREFIX)) localStorage.removeItem(k)
  } catch { /* */ }
  // The device copy of the body goals stays: it can be the only copy until
  // they are saved to the account (DayTargetsEditor), and a session that just
  // expired also lands here.
  // The number on the app's icon: this account's unread notifications. First the mark that lets a push set it
  // (appBadge.ts) — this browser keeps its push subscription (forgetThisDevicePush), so a push still on its way must
  // find no mark —, then the number itself.
  await forbidPushBadge()
  try { clearAppIconBadge() } catch { /* */ }
  // The service worker's runtime caches (vite.config.ts): weather URLs carry
  // the location, transit URLs the stop searches. 'supabase-api' is gone from
  // the config but may linger on an older install.
  try {
    if (typeof caches !== 'undefined') {
      await Promise.all(['weather-api', 'transit-api', 'tmdb-images', 'supabase-api'].map(name => caches.delete(name)))
    }
  } catch { /* */ }
  try { await answersGone } catch { /* */ }
  try { await tapsGone } catch { /* */ }
}
