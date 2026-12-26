// Personal → Month: what happened on the picked day besides its Day plan (owner, 11.12.2026: "if there is a dot on
// calendar it should also be on side so i see what i have done that day."). The rows the Day plan has none of: every
// film and episode watched, every purchase, cost and refund the day's Money line counts, the workouts no plan that day
// covered (a covered one is a Day plan row already — each thing once) and every Strava activity, as Training's day
// list shows them (DayDetailPanel; a plan done by one still says "Done on Strava" in the Day plan). Pure, over the
// month's own reads (useMonthLines) — no read of its own (scripts/verify-month-lines.cjs).

import { amountWords } from '../shop/components/shopFormat'
import { minus, ZERO, type Amount } from '../shop/ownModel'
import { CARDIO_EMOJI, EPISODE_EMOJI, FILM_EMOJI, MONTH_KIND, episodeCode, stripLeadEmoji, watchOrder, type MonthWatch } from './monthLines'

import type { HappenedOpen } from '../diary/happenedOpen'
import { partOfMinute, spanFrom, type DayPart, type RowSpan } from '../diary/happenedTimeline'
import { formatDurationMinutes } from '../../shared/utils/formatDuration'

export interface HappenedRow {
  key:    string
  /** "HH:MM", or '' when the thing has a day but no time (money). */
  when:   string
  emoji:  string
  /** What the emoji says, read aloud in its place. */
  what:   string
  title:  string
  detail: string | null
  /** What tapping the row opens (HappenedList); null: nothing (a Strava activity, a watch with no TMDB id). */
  open:   HappenedOpen | null
  /** The part of the day it is listed under (the Diary's rule, happenedTimeline). */
  part:   DayPart
  /** A workout or activity with its length: a block from its start ("07:05–07:57 · 52 min"), as in the Diary. */
  span:   RowSpan | null
}

/** A money event as the Money line counts it (Shop's moneyEvents: a sale is money in, never spent), with its thing's title. */
export interface HappenedMoney {
  key:    string
  /** The Shop thing it belongs to. */
  id:     string
  kind:   'bought' | 'cost' | 'refund' | 'sold'
  /** An extra cost's own label ("Wall mount"). */
  label:  string | null
  amount: Amount
  title:  string | null
}

/** "Desk lamp", "Desk lamp · Wall mount" (a cost), "Desk lamp · Refund". */
export function moneyName(e: Pick<HappenedMoney, 'kind' | 'label' | 'title'>): string {
  const title = e.title?.trim() || 'A thing'
  if (e.kind === 'cost') return `${title} · ${e.label?.trim() || 'Cost'}`
  if (e.kind === 'refund') return `${title} · Refund`
  return title
}

/** The amount as the day's sum counts it: a refund takes off. */
export function moneyAmountWords(e: Pick<HappenedMoney, 'kind' | 'amount'>): string {
  return amountWords(e.kind === 'refund' ? minus(ZERO, e.amount) : e.amount) ?? 'Amount unknown'
}

export interface HappenedInput {
  /** The day's watches (MonthWatch, each on this day). */
  watches?:    readonly MonthWatch[]
  money?:      readonly HappenedMoney[]
  /** The day's Hevy workouts no plan that day covered. */
  workouts?:   readonly { id: string; title: string; start_time: string | null; minutes: number | null }[]
  /** The day's Strava activities, every one. */
  activities?: readonly { id: string; title: string; start_date: string | null; minutes: number | null }[]
}

const pad = (n: number) => String(n).padStart(2, '0')
/** The device's clock time of an instant, and its minutes for sorting (the owner's phone is on Oslo time). */
function clock(iso: string | null | undefined): { hhmm: string; minutes: number } | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return { hhmm: `${pad(d.getHours())}:${pad(d.getMinutes())}`, minutes: d.getHours() * 60 + d.getMinutes() }
}

/** The day's rows by time; the money (a day, no time) last, in Shop's order. */
export function happenedRows(input: HappenedInput): HappenedRow[] {
  const rows: { row: Omit<HappenedRow, 'part'>; sort: number }[] = []
  const LAST = 24 * 60

  for (const w of input.workouts ?? []) {
    const t = clock(w.start_time)
    const span = spanFrom(w.start_time, w.minutes)
    rows.push({ row: { key: `workout:${w.id}`, when: t?.hhmm ?? '', emoji: MONTH_KIND.training.emoji, what: 'Trained', title: stripLeadEmoji(w.title),
      detail: !span && w.minutes ? formatDurationMinutes(w.minutes) : null, span, open: { kind: 'workout', id: w.id } }, sort: t?.minutes ?? LAST })
  }
  for (const a of input.activities ?? []) {
    const t = clock(a.start_date)
    const span = spanFrom(a.start_date, a.minutes)
    rows.push({ row: { key: `activity:${a.id}`, when: t?.hhmm ?? '', emoji: CARDIO_EMOJI, what: 'Trained on Strava', title: stripLeadEmoji(a.title),
      detail: !span && a.minutes ? formatDurationMinutes(a.minutes) : null, span, open: null }, sort: t?.minutes ?? LAST })
  }
  watchOrder(input.watches ?? []).forEach((w, i) => {
    const t = clock(w.at)
    const film = w.kind === 'movie'
    rows.push({ row: {
      key: `watch:${w.kind}:${w.tmdbId ?? 'x'}:${w.at}:${i}`, when: t?.hhmm ?? '', emoji: film ? FILM_EMOJI : EPISODE_EMOJI, what: film ? 'Watched a film' : 'Watched an episode',
      title: w.title ? stripLeadEmoji(w.title) : film ? 'A film' : 'A show', detail: film ? null : episodeCode(w.season, w.episode),
      open: w.tmdbId != null ? { kind: 'media', tmdbId: w.tmdbId, mediaType: film ? 'movie' : 'tv' } : null, span: null,
    }, sort: t?.minutes ?? LAST })
  })
  for (const e of input.money ?? []) {
    if (e.kind === 'sold') continue
    rows.push({ row: { key: `money:${e.key}`, when: '', emoji: MONTH_KIND.money.emoji, what: e.kind === 'refund' ? 'Refund' : 'Spent', title: moneyName(e),
      detail: moneyAmountWords(e), open: { kind: 'shop-item', id: e.id }, span: null }, sort: LAST + 1 })
  }
  return rows.map((r, i) => ({ ...r, i })).sort((a, b) => a.sort - b.sort || a.i - b.i).map(r => ({ ...r.row, part: partOfMinute(r.sort) }))
}

/** The day's Strava activities to list: a plan a Strava activity covered stands for that activity (the plan names it),
 *  so it is left out — each thing once. Any activity that day covers every plan of it (sessionState: activityOnDay),
 *  so which one can't be told: at most one a day. The Month's line and picked day and the Diary use this one rule. */
export function shownActivities<A>(data: { openPlans: readonly { session: { doneBy: string | null } }[]; activities: readonly A[] }): A[] {
  return data.activities.slice(data.openPlans.some(o => o.session.doneBy === 'activity') ? 1 : 0)
}
