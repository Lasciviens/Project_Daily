// Release reminders (migration 122): the marks the owner can choose. Since 217 a due reminder is a release_reminder
// notice: the rule (the nearest chosen mark not sent yet, every passed one written down) is the database's
// (notifications_release_due, scripts/db-tests/notification-center), its words the notifications registry's
// (notificationKinds.ts). Verified by scripts/verify-media-reminders.cjs.

/** Days before release a reminder can go out: a month, a week, a day, the day itself. */
export const REMINDER_OFFSETS = [30, 7, 1, 0] as const
export type ReminderOffset = (typeof REMINDER_OFFSETS)[number]

export const OFFSET_LABEL: Record<ReminderOffset, string> = { 30: '1 month before', 7: '1 week before', 1: '1 day before', 0: 'On release day' }
export const OFFSET_SHORT: Record<ReminderOffset, string> = { 30: '1m', 7: '1w', 1: '1d', 0: 'day' }
