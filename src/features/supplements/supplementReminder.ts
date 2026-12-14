// ─────────────────────────────────────────────────────────────────────────────
//  A supplement reminder's push (migration 160) and the link it opens. The part
//  between the markers is copied verbatim into supabase/functions/push-send
//  (Deno can't import it; scripts/verify-supplement-doses.cjs compares the two)
//  — change it here and paste it there.
//
//  One notification per job run, whatever is due: one dose names itself and
//  opens its dose sheet; several are listed and open the day's doses. The tag
//  is the dose day's (`supplements:<YYYY-MM-DD>`, Oslo): the newest reminder
//  replaces the last, so reminders never pile up and "Kreatin not taken yet"
//  never stacks with "2 supplements not taken yet" (09.12.2026, a lead
//  decision: one tag a day, not one a dose), and `renotify` asks the device to
//  sound and show it again instead of swapping it in silently
//  (public/push-sw.js passes both on; whether iOS honours the tag's replacing
//  and renotify is unconfirmed — docs/features/supplements.md). Because a
//  newer push replaces the last, it also lists the day's doses an earlier push
//  named that are still open (review, 14.12.2026): a newer push never hides an
//  unseen dose; push-send reads them (earlierOpenDoses).
//  iOS shows no buttons on a web push: Take / Skip / Snooze are in the sheet
//  the tap opens (docs/iphone-web-integration.md).
// ─────────────────────────────────────────────────────────────────────────────

// <supplement-reminders>
export interface ReminderDose {
  schedule_id: string
  title:       string
  dose_label:  string
  dose_date:   string
  dose_time:   string
}

/** The address a reminder opens: Food · Today with the dose sheet (one dose, or `due` = the day's open doses). */
export function doseLink(date: string, scheduleId?: string | null, time?: string | null): string {
  const q = new URLSearchParams({ dose: scheduleId || 'due', day: date })
  if (scheduleId && time) q.set('at', time.slice(0, 5))
  return `#/recipes?${q.toString()}`
}

/** The push for the doses due now, or null when none is. `earlier`: that day's doses an earlier push already reminded
 *  of and still open — listed too, because this push replaces that one under the day's tag (review, 14.12.2026: a
 *  newer push must never hide a dose not yet seen). Only doses of the first due dose's day count; each dose once, in
 *  time order. */
export function supplementReminder(doses: readonly ReminderDose[], earlier: readonly ReminderDose[] = []): { title: string; body: string; url: string; tag: string; renotify: true } | null {
  if (doses.length === 0) return null
  const at = (d: ReminderDose) => String(d.dose_time).slice(0, 5)
  const what = (d: ReminderDose) => `${d.title} ${d.dose_label}`
  const day = doses[0].dose_date
  const key = (d: ReminderDose) => `${d.schedule_id}|${d.dose_date}|${at(d)}`
  const seen = new Set<string>()
  const all = [...doses, ...earlier.filter(d => d.dose_date === day)]
    .filter(d => !seen.has(key(d)) && !!seen.add(key(d)))
    .sort((a, b) => (a.dose_date + at(a)).localeCompare(b.dose_date + at(b)))
  const tag = `supplements:${day}`
  if (all.length === 1) {
    const d = all[0]
    return {
      title: `💊 ${what(d)} not taken yet (${at(d)})`,
      body: 'Tap to take it, skip it or snooze it.',
      url: doseLink(d.dose_date, d.schedule_id, at(d)),
      tag,
      renotify: true,
    }
  }
  return {
    title: `💊 ${all.length} supplements not taken yet`,
    body: all.map(d => `${what(d)} (${at(d)})`).join(' · '),
    url: doseLink(day),
    tag,
    renotify: true,
  }
}
// </supplement-reminders>

export interface DoseLinkTarget {
  date:       string
  /** null: every open dose of the day. */
  scheduleId: string | null
  time:       string | null
}

/** Reads a reminder's address (`?dose=…&day=…&at=…`); null when it is not one. */
export function parseDoseLink(params: URLSearchParams): DoseLinkTarget | null {
  const dose = params.get('dose')
  const day = params.get('day') ?? ''
  if (!dose || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const at = params.get('at')
  return {
    date: day,
    scheduleId: dose === 'due' ? null : dose,
    time: at && /^\d{2}:\d{2}$/.test(at) ? at : null,
  }
}
