// What happened on one day, for Personal → Diary (owner, 29.10.2026: "what
// where with whom and when I have eaten, watched, played, trained, planned,
// done tasks… Like a diary"). Pure: every row comes from a feature's own
// data, read as that feature reads it — nothing here is stored or counted
// again (scripts/verify-diary-timeline.cjs).

import { mealsBySlot } from '../daily/foodGlance'
import { eatenTotals, splitTitleQty, type MacroAmounts } from '../recipes/foodIngredients'
import { MEAL_USUAL_TIME, eatenTimeLabel } from '../recipes/components/foodLogUtils'
import { episodeCode } from '../daily/monthLines'
import type { HappenedOpen } from './happenedOpen'

export type DiaryKind = 'food' | 'training' | 'watched' | 'reading' | 'game' | 'task' | 'planned'

export interface DiaryRow {
  key:    string
  kind:   DiaryKind
  /** "HH:MM"; a meal's is the time it was logged (181) — empty for a log from before that (it sits at its meal's usual hour). */
  when:   string
  title:  string
  /** Only what the icon doesn't already say: minutes, an episode, a plan's outcome. */
  detail: string | null
  /** What tapping the row opens — a watch's film or show, a Hevy workout's session — as on the Month tab's picked
   *  day (HappenedList). */
  open?:  HappenedOpen
}

export interface DiaryInput {
  /** yyyy-MM-dd */
  day: string
  /** Eaten lines only (Food's diary, never a planned row). */
  meals: readonly ({ id: string; source: 'plan' | 'log'; meal_slot: string; title: string; exact?: MacroAmounts; eaten_time?: string | null } & MacroAmounts)[]
  workouts: readonly { id: string; title: string; start_time: string | null; minutes: number | null }[]
  watches: readonly { at: string; day: string; kind: 'movie' | 'episode'; title: string; season?: number; episode?: number; tmdbId: number }[]
  reading: readonly { book_id: string; started_at: string; duration_seconds: number }[]
  bookTitles: ReadonlyMap<string, string>
  tasksDone: readonly { id: string; title: string; completed_at: string | null; source_type?: string | null; hevy_workout_id?: string | null }[]
  planned: readonly { id: string; title: string; start_time: string | null; task_id?: string | null; task_status?: string | null; task_closed_reason?: string | null; task_workout_id?: string | null }[]
  lastPlayed: { title: string; last_played_at: string } | null
}

const pad = (n: number) => String(n).padStart(2, '0')
/** The device's day and clock time of an instant (the owner's phone is on Oslo time). */
function local(iso: string): { day: string; hhmm: string; minutes: number } | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, hhmm: `${pad(d.getHours())}:${pad(d.getMinutes())}`, minutes: d.getHours() * 60 + d.getMinutes() }
}
const clockMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
/** Foods of one meal logged this close together are one sitting (one Diary row). */
const MEAL_GAP_MINUTES = 60
/** Where a meal with no clock time sits among the clock times: its usual hour (Food's MEAL_USUAL_TIME). */
const usualMinutes = (slot: string) => {
  const t = (MEAL_USUAL_TIME as Record<string, string | undefined>)[slot]
  return t ? clockMinutes(t) : 24 * 60
}
const MEDIA_TASK = new Set(['movie', 'tv_series', 'media'])

/** A plan's outcome, read as Daily reads it (dayItems: a passed repeat day is Missed, never Skipped). */
function plannedState(p: DiaryInput['planned'][number]): string | null {
  if (p.task_status === 'done') return 'done'
  if (p.task_status === 'cancelled') return p.task_closed_reason === 'missed' ? 'missed' : 'skipped'
  return null
}

/**
 * The day's rows in time order (a meal at its usual hour); a row with no time
 * sorts last. One thing is one row: a done task with its slot that day shows
 * once, at the slot; a training session that synced shows once, as Trained;
 * a done episode or film task that already shows as Watched doesn't show
 * again as Done.
 */
export function buildDiary(input: DiaryInput): DiaryRow[] {
  const rows: { row: DiaryRow; sort: number }[] = []
  const push = (row: DiaryRow, sort: number) => rows.push({ row, sort })

  // Food's own grouping and eaten kcal (foodGlance.mealsBySlot), every food listed by name (no amounts). A meal sits
  // at the time it was logged (181 — owner, 31.10.2026: "log times … so I can see on my diary"): foods logged
  // within MEAL_GAP_MINUTES of each other are one sitting, one row at its first time (a breakfast tapped in over a
  // few minutes stays one row); a longer gap starts another (a 10:30 and a 16:05 snack). A log from before 181 has
  // no time and sits at its meal's usual hour.
  for (const g of mealsBySlot(input.meals)) {
    const sittings: { time: string; items: typeof g.items }[] = []
    const timed = g.items
      .map(m => ({ m, t: eatenTimeLabel(m.eaten_time) }))
      .filter((x): x is { m: typeof g.items[number]; t: string } => x.t !== null)
      .sort((a, b) => clockMinutes(a.t) - clockMinutes(b.t))
    let last = -Infinity
    for (const { m, t } of timed) {
      const at = clockMinutes(t)
      if (sittings.length && at - last <= MEAL_GAP_MINUTES) sittings[sittings.length - 1].items.push(m)
      else sittings.push({ time: t, items: [m] })
      last = at
    }
    const untimed = g.items.filter(m => eatenTimeLabel(m.eaten_time) === null)
    if (untimed.length) sittings.push({ time: '', items: untimed })
    for (const s of sittings) {
      const kcal = sittings.length === 1 ? g.kcal : eatenTotals(s.items).calories
      push({
        key: s.time ? `food:${g.slot}:${s.time}` : `food:${g.slot}`, kind: 'food', when: s.time,
        title: `${g.name} · ${s.items.map(m => splitTitleQty(m.title).name).join(', ')}`, detail: kcal > 0 ? `${kcal} kcal` : null,
      }, s.time ? clockMinutes(s.time) : usualMinutes(g.slot))
    }
  }

  const shownWorkouts = new Set<string>()
  for (const w of input.workouts) {
    const t = w.start_time ? local(w.start_time) : null
    if (t && t.day !== input.day) continue
    shownWorkouts.add(w.id)
    push({ key: `training:${w.id}`, kind: 'training', when: t?.hhmm ?? '–', title: w.title, detail: w.minutes ? `${w.minutes} min` : null, open: { kind: 'workout', id: w.id } }, t?.minutes ?? 24 * 60)
  }

  const watchedTitles: string[] = []
  input.watches.forEach((w, i) => {
    if (w.day !== input.day) return
    const t = local(w.at)
    watchedTitles.push(w.title)
    // The episode as the owner writes it, "S2E11" (owner, 11.12.2026) — the Month's own code (monthLines.episodeCode).
    push({ key: `watched:${w.kind}:${w.tmdbId}:${w.at}:${i}`, kind: 'watched', when: t?.hhmm ?? '–', title: w.title, detail: w.kind === 'episode' ? episodeCode(w.season, w.episode) : null,
      ...(Number.isInteger(w.tmdbId) ? { open: { kind: 'media' as const, tmdbId: w.tmdbId, mediaType: w.kind === 'movie' ? 'movie' as const : 'tv' as const } } : {}) }, t?.minutes ?? 24 * 60)
  })

  // Reading: one row per book, from its first page turn that day, with the day's minutes.
  const books = new Map<string, { first: number; hhmm: string; seconds: number }>()
  for (const r of input.reading) {
    const t = local(r.started_at)
    if (!t || t.day !== input.day) continue
    const b = books.get(r.book_id)
    if (!b) books.set(r.book_id, { first: t.minutes, hhmm: t.hhmm, seconds: r.duration_seconds })
    else {
      b.seconds += r.duration_seconds
      if (t.minutes < b.first) { b.first = t.minutes; b.hhmm = t.hhmm }
    }
  }
  for (const [id, b] of books) {
    const minutes = Math.round(b.seconds / 60)
    if (minutes < 1) continue
    push({ key: `reading:${id}`, kind: 'reading', when: b.hhmm, title: input.bookTitles.get(id) ?? 'A book', detail: `${minutes} min` }, b.first)
  }

  if (input.lastPlayed) {
    const t = local(input.lastPlayed.last_played_at)
    if (t && t.day === input.day) push({ key: 'game:last', kind: 'game', when: t.hhmm, title: input.lastPlayed.title, detail: null }, t.minutes)
  }

  const slotted = new Set<string>()
  for (const p of input.planned) {
    if (!p.start_time) continue
    if (p.task_id) slotted.add(p.task_id)
    // A training slot whose session synced shows as its workout (Trained), once.
    if (p.task_workout_id && shownWorkouts.has(p.task_workout_id)) continue
    const hhmm = p.start_time.slice(0, 5)
    push({ key: `planned:${p.id}`, kind: p.task_status === 'done' ? 'task' : 'planned', when: hhmm, title: p.title, detail: p.task_status === 'done' ? null : plannedState(p) }, clockMinutes(hhmm))
  }

  for (const task of input.tasksDone) {
    if (slotted.has(task.id)) continue
    if (task.source_type === 'training_session' && task.hevy_workout_id && shownWorkouts.has(task.hevy_workout_id)) continue
    if (task.source_type && MEDIA_TASK.has(task.source_type) && watchedTitles.some(w => task.title.includes(w))) continue
    const t = task.completed_at ? local(task.completed_at) : null
    if (t && t.day !== input.day) continue
    push({ key: `task:${task.id}`, kind: 'task', when: t?.hhmm ?? '–', title: task.title, detail: null }, t?.minutes ?? 24 * 60)
  }

  return rows.sort((a, b) => a.sort - b.sort).map(r => r.row)
}
