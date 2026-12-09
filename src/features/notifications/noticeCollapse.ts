// The center's view rule for missed supplement doses (owner, 09.12.2026: "Collapse them to one. And allow to
// uncollapse. Than arhvive next day"): a list's unread supplement_due notices show as ONE row, at the newest one's
// place, which opens into the single rows; one dose stays a normal row. Only the view: the feed read is unchanged, and
// the next day's archive is the database's (223). Pure.

import { noticeDetail, type NoticeFacts } from './notificationKinds'

/** A line of the center: one notice, or the missed doses as one row (`n` is the newest of them, where the row sits). */
export type NoticeLine<T> = { n: T; doses: null } | { n: T; doses: T[] }

const isMissedDose = (n: { kind: string; read_at: string | null }) => n.kind === 'supplement_due' && !n.read_at

/** The lines of a list (newest first): every unread dose joins one line at the first (newest) one's place when there
 *  are two or more; everything else, a read dose too, keeps its own line and its order. */
export function collapseDoses<T extends { kind: string; read_at: string | null }>(rows: readonly T[]): NoticeLine<T>[] {
  const doses = rows.filter(isMissedDose)
  if (doses.length < 2) return rows.map(n => ({ n, doses: null }))
  const out: NoticeLine<T>[] = []
  for (const n of rows) {
    if (!isMissedDose(n)) out.push({ n, doses: null })
    else if (n === doses[0]) out.push({ n, doses })
  }
  return out
}

/** The collapsed row's title: "3 doses not taken yet". */
export function dosesTitle(count: number): string {
  return `${count} doses not taken yet`
}

/** The collapsed row's second line: the newest dose — its name and its time and amount ("Latest: Kreatin · 08:00 · 5
 *  g"; its day is the heading the row sits under, so one line holds it on the phone); without them, its own detail. */
export function dosesDetail(newest: NoticeFacts): string {
  const name = newest.subject ?? 'a supplement'
  if (newest.extra) return `Latest: ${name} · ${newest.extra}`
  const detail = noticeDetail(newest)
  return `Latest: ${name}${detail ? ` · ${detail}` : ''}`
}
