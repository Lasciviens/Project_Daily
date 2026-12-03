// Release reminders (migration 122): the marks the owner can choose. Since 217 a due reminder is a release_reminder
// notice: the rule (the nearest chosen mark not sent yet, every passed one written down) is the database's
// (notifications_release_due, scripts/db-tests/notification-center), its words the notifications registry's
// (notificationKinds.ts). Verified by scripts/verify-media-reminders.cjs.

/** Days before release a reminder can go out: a month, a week, a day, the day itself. */
export const REMINDER_OFFSETS = [30, 7, 1, 0] as const
export type ReminderOffset = (typeof REMINDER_OFFSETS)[number]

export const OFFSET_LABEL: Record<ReminderOffset, string> = { 30: '1 month before', 7: '1 week before', 1: '1 day before', 0: 'On release day' }
export const OFFSET_SHORT: Record<ReminderOffset, string> = { 30: '1m', 7: '1w', 1: '1d', 0: 'day' }

// One date per title (218, owner-critic 03.12.2026): the daily check moves a reminder to a film's Norwegian cinema date and
// to a returning show's season premiere; the bell reads the same date, so opening the page never writes TMDB's main
// date back over it (two writers fighting over one reminder).

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (v: string | null | undefined) => (v && ISO_DAY.test(v) ? v : null)

/** The daily check's dates for a title (media_title_state); null before it has looked. */
export interface ReminderTitleState { no_cinema_date?: string | null; next_air_date?: string | null; next_episode?: number | null }

export type ReminderDateSource = 'norway' | 'premiere' | 'tmdb'

/**
 * The date a title's bell uses. A film: its Norwegian cinema date once the daily check found one (tickets, the usual
 * case: out abroad, still ahead here), else TMDB's. A show: its next season's premiere when the next episode is an
 * episode 1 still ahead (the date 218's premiere reminder follows), else TMDB's first air date.
 */
export function reminderDate(type: 'movie' | 'tv', tmdbDate: string | null | undefined, state: ReminderTitleState | null | undefined, today: string): { date: string; source: ReminderDateSource } | null {
  if (type === 'movie') {
    const norway = day(state?.no_cinema_date)
    if (norway) return { date: norway, source: 'norway' }
  } else {
    const next = day(state?.next_air_date)
    if (next && state?.next_episode === 1 && next >= today) return { date: next, source: 'premiere' }
  }
  const tmdb = day(tmdbDate)
  return tmdb ? { date: tmdb, source: 'tmdb' } : null
}

/**
 * What opening the page writes to a stored reminder: the bell's date, only when it is still ahead and differs from the
 * stored one — and only once the daily check's dates have answered (a page still loading them would see TMDB's date).
 */
export function reminderDateToSync(stored: { release_date: string } | null | undefined, date: string | null, statesReady: boolean, today: string): string | null {
  if (!statesReady || !stored || !date || date <= today || stored.release_date === date) return null
  return date
}
