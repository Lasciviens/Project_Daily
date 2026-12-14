// The item screen's words and rules that the lists use too — the D11 question and its answers, a read-only event's
// line, where "Move to list…" opens — kept apart from itemScreenRules.ts (which re-exports them) so a page that only
// ticks or moves a task (Work, Today) doesn't load the whole item screen's rules.
import type { GoogleTarget } from '../../../features/items/itemTypes'

export const READ_ONLY_TEXT = 'Read-only · change it on the iPhone'

/**
 * D11, the owner's words: "This event has N invitees. iCloud will send them an update in your name. Send?" —
 * `earlier`: a change made elsewhere (another device, the assistant) already waits for its Send on this event, and a
 * Send now sends it too, so the question says so (guardian review, 08.12.2026: a Send never sweeps in a change the
 * owner wasn't told of).
 */
export function inviteeQuestion(n: number, opts: { earlier?: boolean } = {}): string {
  const who = `This event has ${n} ${n === 1 ? 'invitee' : 'invitees'}.`
  return [who, opts.earlier ? EARLIER_TEXT : null, 'iCloud will send them an update in your name. Send?'].filter(Boolean).join(' ')
}

/** Said in D11's question when another change already waits on the event (it goes with this Send). */
export const EARLIER_TEXT = 'An earlier change made elsewhere waits too and is sent with this one.'

/** The confirm answered `changed`: the waiting change moved on after the owner was asked (nothing was sent). */
export const CHANGED_TEXT = 'It changed again elsewhere after you were asked · nothing sent yet.'

/** Undo of an invited event's delete: it goes back on the iPhone only on the owner's Send. */
export const UNDO_SEND_TITLE = 'Put it back on the iPhone?'

/** What a No to D11's question leaves: nothing sent, nothing changed on the iPhone (the app keeps what it had). */
export const NOT_SENT_TEXT = 'Not sent · nothing changed on the iPhone'

// ── Opening the screen at a row ──────────────────────────────────────────────

/**
 * "Move to list…" on a task opens the item screen at its List row when the screen shows that row: the task goes to
 * Google Tasks (its saved choice, or — an older row — while it syncs there) and this device can show the Google
 * choice. Otherwise the list sheet stays (a task not on Google Tasks still picks the list its first copy will use).
 */
export function opensListRow(task: { google_target?: GoogleTarget | null; google_sync_enabled?: boolean | null }, googleConnected: boolean): boolean {
  const target = task.google_target ?? (task.google_sync_enabled ? 'tasks' : 'none')
  return googleConnected && (target === 'tasks' || target === 'both')
}
