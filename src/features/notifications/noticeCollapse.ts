// The center's view rule for missed supplement doses (owner, 09.12.2026: "Collapse them to one. And allow to
// uncollapse. Than arhvive next day"): a list's unread supplement_due notices show as ONE row, at the newest loaded
// one's place, which opens into the single rows; one dose stays a normal row. Only the view: the feed read is
// unchanged. The row's count and its Archive all cover every unread dose, loaded or not (the count of the kind, and
// Read all of the kind); the next day's archive is the database's (223). Pure.

/** A line of the center: one notice, or the missed doses as one row (`n` is the newest of them, where the row sits). */
export type NoticeLine<T> = { n: T; doses: null } | { n: T; doses: T[] }

/** The kind that collapses. */
export const DOSE_KIND = 'supplement_due'

const isMissedDose = (n: { kind: string; read_at: string | null }) => n.kind === DOSE_KIND && !n.read_at

/** The lines of a list (newest first): the unread doses join one line at the first (newest) one's place when there are
 *  two or more — loaded, or unread in all (`total`, the kind's count); everything else, a read dose too, keeps its own
 *  line and its order. */
export function collapseDoses<T extends { kind: string; read_at: string | null }>(rows: readonly T[], total = 0): NoticeLine<T>[] {
  const doses = rows.filter(isMissedDose)
  if (doses.length === 0 || Math.max(doses.length, total) < 2) return rows.map(n => ({ n, doses: null }))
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

/** The collapsed row's second line: each supplement once, newest first, with its newest dose's time — the first two,
 *  then how many more ("Creatine 08:00 · Omega-3 07:00 +1"). */
export function dosesDetail(doses: readonly { subject: string | null; extra?: string | null }[]): string {
  const seen = new Map<string, string>()
  for (const d of doses) {
    const name = d.subject ?? 'A supplement'
    if (seen.has(name)) continue
    const at = /^(\d{2}:\d{2})\b/.exec(d.extra ?? '')?.[1]
    seen.set(name, at ? `${name} ${at}` : name)
  }
  const names = [...seen.values()]
  return `${names.slice(0, 2).join(' · ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`
}
