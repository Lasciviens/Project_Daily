// Pure rules of the Diary's Notes card (Diary v2, `ai_day_stories`, migrations 226 and 229): reading the database's and
// the `claude` function's answers where they enter, which state a day's card is in, and what it says. The nightly job
// writes 2-4 short notes about the day (owner, 14.12.2026: "just a few notes about my day; criticizing, congrating
// etc.. It has to be natural"), names the meals (meal_names, recipes/mealNames.ts) and places the owner's own words on
// the day's rows (`placements`). A story written before Diary v2 is kept and still shown as it was. The notes are a
// model's text: read here as plain text and drawn as React text, never as HTML or a link. Import-free but the app's date
// format and the cost note, so scripts/verify-day-story-ui.cjs runs it through sucrase.

import { formatDate, formatDateTime } from '../../shared/utils/dateFormat'
import { costNote } from '../ai/claude/featureRules'

export type DayStoryStatus = 'queued' | 'ready' | 'failed' | 'skipped'

/** One story as the browser may read it: never `batch_id`, `claimed_at` or `push_due` (the database refuses those columns). */
export interface DayStory {
  id: string
  /** The Oslo day it tells, yyyy-MM-dd. */
  day: string
  made_by: 'schedule' | 'app'
  status: DayStoryStatus
  failure: string | null
  /** The story, in English. */
  content: string | null
  /** The text a rewrite replaced: nothing is lost, so a rewrite needs no Undo. */
  previous_content: string | null
  previous_ready_at: string | null
  /** What code worked out for the model; `sent_text` is exactly what it read; `shape: 'notes'` from Diary v2 on. */
  facts: Record<string, unknown>
  /** The owner's Diary words placed on the day's rows (229): a Diary row key and an exact piece of the owner's words. */
  placements: DayPlacement[]
  call_id: string | null
  created_at: string
  ready_at: string | null
  pushed_at: string | null
}

/** One of the owner's own words placed on a Diary row: the row's key (diaryTimeline's) and the words, never changed. */
export interface DayPlacement { row: string; text: string }

/** A day's read: `table: false` while migration 226 is not applied (the card shows nothing). */
export interface DayStoryRead {
  table: boolean
  story: DayStory | null
}

/** The columns the app asks for, by name (select * is refused by the database); 226's alone before 229 runs. */
export const DAY_STORY_COLUMNS_226 = 'id, day, made_by, status, failure, content, previous_content, previous_ready_at, facts, call_id, created_at, ready_at, pushed_at'
export const DAY_STORY_COLUMNS = `${DAY_STORY_COLUMNS_226}, placements`

/** The job's name in the `claude` function and the AI settings. */
export const DAY_STORY_JOB = 'day_story'

/** How far back a day's story can be written: the function takes [today − 30, today − 1] (today is not over). */
export const STORY_DAYS_BACK = 30

/** The card polls this often while its story is being written. */
export const STORY_POLL_MS = 60_000

/**
 * The most one story can cost, held before the batch is sent: `worstCostOf('claude-haiku-5-5', 16 000, 4 000, 'batch')`
 * (≤ 12 000 characters of facts plus the instructions and a retry's one sentence, every prompt token at the dearest
 * prompt price, the whole answer limit of 4 000 tokens since 14.12.2026, at half price) is about $0.0027.
 * verify-day-story-ui works it out again from prices.ts.
 */
export const STORY_WORST_USD = 0.003
export const STORY_WORST_TEXT = '≈ $0.003 at most'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES: readonly DayStoryStatus[] = ['queued', 'ready', 'failed', 'skipped']
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const textOrNull = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null)
const timeOrNull = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null)

/** A Diary row key as the function sends them (`food:dinner:18:30`, `training:<id>`, `sleep`). */
const ROW_KEY = /^[a-z]+(?::[A-Za-z0-9_-]{1,64})?(?::\d{2}:\d{2})?$/
// Control characters and the zero-width and text-direction marks: a placed text holding one is not shown.
// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

/** The placements as the database holds them (input): a list of { row, text }, at most 8, each checked; the rest dropped. */
export function readPlacements(raw: unknown): DayPlacement[] {
  const out: DayPlacement[] = []
  for (const p of Array.isArray(raw) ? raw.slice(0, 8) : []) {
    const r = rec(p)
    if (typeof r.row !== 'string' || !ROW_KEY.test(r.row) || typeof r.text !== 'string') continue
    const text = r.text.trim()
    if (!text || [...text].length > 300 || HIDDEN.test(text)) continue
    out.push({ row: r.row, text })
  }
  return out
}

/**
 * The owner's words by the Diary row they are about: the contract the Diary's rows read (a row's `note` is
 * `byRow.get(row.key)?.join(' · ')`). A placement whose row the Diary does not show is not shown (the words stay in
 * "Your day", where the owner wrote them).
 */
export function placementsByRow(story: Pick<DayStory, 'placements'> | null | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const p of story?.placements ?? []) out.set(p.row, [...(out.get(p.row) ?? []), p.text])
  return out
}

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false
  const t = Date.parse(`${value}T12:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value
}

/** One row of the database's answer, or null when it is not one. The texts are cut to what the table holds. */
export function readDayStory(raw: unknown): DayStory | null {
  const r = rec(raw)
  const status = STATUSES.find(s => s === r.status) ?? null
  if (typeof r.id !== 'string' || !UUID.test(r.id) || !isDay(r.day) || !status) return null
  const content = textOrNull(r.content, 4000)
  return {
    id: r.id, day: r.day, made_by: r.made_by === 'app' ? 'app' : 'schedule', status,
    failure: textOrNull(r.failure, 300), content: status === 'ready' && !content ? null : content,
    previous_content: textOrNull(r.previous_content, 4000), previous_ready_at: timeOrNull(r.previous_ready_at),
    facts: rec(r.facts), placements: readPlacements(r.placements), call_id: typeof r.call_id === 'string' && UUID.test(r.call_id) ? r.call_id : null,
    created_at: typeof r.created_at === 'string' ? r.created_at : '', ready_at: timeOrNull(r.ready_at), pushed_at: timeOrNull(r.pushed_at),
  }
}

export function readDayStories(raw: unknown): DayStory[] {
  return (Array.isArray(raw) ? raw : []).map(readDayStory).filter((s): s is DayStory => s !== null)
}

/** yyyy-MM-dd shifted by whole days (noon UTC, so no clock change moves it). */
export function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Whether a story of `day` can be written now: a past day, at most 30 days back. */
export function storyWritable(day: string, today: string): boolean {
  if (!isDay(day) || !isDay(today)) return false
  return day <= shiftDay(today, -1) && day >= shiftDay(today, -STORY_DAYS_BACK)
}

/**
 * What the card shows for a day: `hidden` (no card: today, a future day, or an older day with no story), `none` (a past
 * day in reach with no story yet: Write), or the story's own status. A day's story shows whenever one exists.
 */
export type DayStoryView = 'hidden' | 'none' | DayStoryStatus

export function dayStoryView(day: string, today: string, story: DayStory | null | undefined): DayStoryView {
  if (story && story.day === day) return story.status
  return storyWritable(day, today) ? 'none' : 'hidden'
}

/**
 * The card's second line: when it was written and what it cost, or how far it is. "Written each night" only for
 * yesterday: the timer writes yesterday alone, so an older day with no story will never get one by itself.
 */
export function dayStorySubtitle(view: DayStoryView, story: DayStory | null | undefined, costUsd: number | null | undefined, yesterday = false): string {
  const when = story?.ready_at ? `Written ${formatDateTime(story.ready_at)}` : 'Written'
  if (view === 'ready' && story) {
    const cost = costNote(costUsd)
    return cost ? `${when} · ${cost}` : when
  }
  // A rewrite keeps the story on screen until its new text is ready (review, 14.12.2026): the line says what is going on.
  const kept = !!story?.content
  // A thin day with eaten meals: only its meals are being named (no notes); Write anyway comes when they are.
  if (view === 'queued' && story?.facts.meals_only === true) return 'Naming the meals… usually within an hour'
  if (view === 'queued') return kept ? 'Rewriting… usually within an hour' : 'Writing… usually within an hour'
  if (view === 'failed') return kept ? `${when} · the rewrite failed` : 'Not written'
  if (view === 'skipped') return kept ? `${when} · the rewrite was skipped` : 'Skipped'
  return yesterday ? 'Not written yet · written each night' : 'Not written'
}

/** The line under the title of a day with no notes: why, in one sentence. */
export function dayStoryNote(view: DayStoryView, story: DayStory | null | undefined): string | null {
  if (view === 'failed') return story?.failure ?? 'The notes could not be written.'
  // A thin day: no notes, though its meals may have been named (Food and What happened show them).
  if (view === 'skipped') return typeof story?.facts.named === 'number' && story.facts.named > 0 ? 'Too little recorded for notes. The meals were named.' : 'Too little recorded for notes.'
  if (view === 'queued' && story?.facts.meals_only === true) return 'Too little recorded for notes.'
  return null
}

/** Whether a text is Diary v2's notes (`facts.shape: 'notes'`), or a story written before (kept and shown as it was). */
export function isNotes(story: Pick<DayStory, 'facts'> | null | undefined): boolean {
  return story?.facts.shape === 'notes'
}

/** The notes as lines (one note a line, at most 6), Windows line ends folded; '' when there are none. */
export function dayNotes(content: string | null | undefined): string[] {
  if (typeof content !== 'string') return []
  return content.replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 6)
}

/**
 * Whether Write / Rewrite / Try again sends `anyway: true`: Write anyway on a skipped day, and every rewrite of a story
 * that was written short (`facts.short`, a thin day written anyway) — else the rewrite would be skipped as too little
 * (review, 14.12.2026).
 */
export function storyAnyway(view: DayStoryView, story: DayStory | null | undefined): boolean {
  return view === 'skipped' || story?.facts.short === true
}

const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The ledger rows a story cost: its own call, and a retried story's first call (`facts.earlier_call_ids`, at most 3). */
export function storyCallIds(story: DayStory | null | undefined): string[] {
  if (!story?.call_id) return []
  const earlier = Array.isArray(story.facts.earlier_call_ids) ? story.facts.earlier_call_ids.filter((x): x is string => typeof x === 'string' && CALL_ID.test(x)) : []
  return [story.call_id, ...earlier.slice(0, 3).filter(x => x !== story.call_id)]
}

/** What a ready story cost in all: its own answer (finished, `ok`) and every earlier try of it (billed too). Null until the own row is in. */
export function storyCostUsd(story: DayStory | null | undefined, rows: Record<string, { outcome?: unknown; cost_usd?: unknown } | undefined> | undefined): number | null {
  const ids = storyCallIds(story)
  const own = ids[0] ? rows?.[ids[0]] : undefined
  if (!own || own.outcome !== 'ok' || typeof own.cost_usd !== 'number') return null
  return ids.reduce((sum, id) => { const c = rows?.[id]?.cost_usd; return sum + (typeof c === 'number' && Number.isFinite(c) && c >= 0 ? c : 0) }, 0)
}

/** The button the card offers, by state: none while it is being written or hidden. */
export function dayStoryButton(view: DayStoryView): { label: string; tip: string } | null {
  const worst = STORY_WORST_TEXT
  if (view === 'ready') return { label: 'Rewrite', tip: `Rewrite — write the notes and the meal names again from the latest data — ${worst}` }
  if (view === 'failed') return { label: 'Try again', tip: `Try again — write this day’s notes and meal names now — ${worst}` }
  if (view === 'skipped') return { label: 'Write anyway', tip: `Write anyway — write notes from the little that was recorded — ${worst}` }
  if (view === 'none') return { label: 'Write', tip: `Write — write this day’s notes and meal names now — ${worst}` }
  return null
}

/** A no-break space: a number stays on the line of its thousands and its unit. */
const NBSP = '\u00a0'

/**
 * The story as plain paragraphs: Windows line ends folded, split on blank lines (one or more), each paragraph one line
 * of text. A number keeps its thousands ("2 200") and its unit ("7 h 12 min", "512 kcal", "100 kg", "142 g") on one line:
 * the spaces between them become no-break spaces (display only; the stored text is unchanged).
 */
export function storyParagraphs(content: string | null | undefined): string[] {
  if (typeof content !== 'string') return []
  return content.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(p => p.split('\n').map(l => l.trim()).filter(Boolean).join(' '))
    .filter(Boolean)
    .map(p => p.replace(/(\d) (?=\d{3}(?!\d))/g, `$1${NBSP}`).replace(/(\d) (?=(?:h|min|kcal|kg|g)\b)/g, `$1${NBSP}`)
      // A duration's hours and minutes are one: "7 h 12 min".
      .replace(/(\d\u00a0h) (?=\d+\u00a0min\b)/g, `$1${NBSP}`))
}

/** The facts the model read, as saved with the story: exactly the text sent. '' when there is none. */
export function storySentText(facts: Record<string, unknown>): string {
  return typeof facts.sent_text === 'string' ? facts.sent_text.slice(0, 20_000) : ''
}

/** "Earlier version · 12.12.2026 06:12": the text a rewrite replaced. */
export function earlierLabel(story: Pick<DayStory, 'previous_ready_at'>): string {
  return story.previous_ready_at ? `Earlier version · ${formatDateTime(story.previous_ready_at)}` : 'Earlier version'
}

/**
 * The toast after Write / Rewrite / Try again / Write anyway. The function answers `{ ok, queued, skipped?, story_id?, day }`
 * (supabase/claude-src/day-story-batch.ts); a refusal is `{ ok: false, queued: false, reason, message }` and its own
 * sentence is shown. `too_little` is a result, not a failure: the card then offers Write anyway.
 */
export const STORY_QUEUED_MESSAGE = 'Notes queued · ready within the hour'

export function storyMakeMessage(answer: unknown): { ok: boolean; message: string } {
  const a = rec(answer)
  if (a.ok === true && a.queued === true) return { ok: true, message: STORY_QUEUED_MESSAGE }
  if (a.ok === true && typeof a.skipped === 'string') {
    const said = STORY_SKIP_SENTENCE[a.skipped]
    return said ?? { ok: false, message: 'Nothing was queued.' }
  }
  if (a.ok === true) return { ok: false, message: 'Nothing was queued.' }
  return { ok: false, message: typeof a.message === 'string' && a.message.trim() ? a.message.trim().slice(0, 300) : 'The notes could not be queued.' }
}

/** The function's five skips (`StoryMakeReply`); the last three are the morning timer's, said plainly if they ever reach the app. */
const STORY_SKIP_SENTENCE: Record<string, { ok: boolean; message: string }> = {
  already_queued: { ok: true, message: 'Already being written · ready within the hour' },
  too_little: { ok: true, message: 'Too little recorded for notes · Write anyway writes them all the same' },
  already_made: { ok: false, message: 'This day already has its notes.' },
  waiting_for_sync: { ok: false, message: 'Waiting for the phone to sync the day.' },
  not_the_time: { ok: false, message: 'Notes are written between 04:00 and 10:00.' },
}

/** Developer → AI → Batches: a story row's label, "Sat 12.12.2026". */
export function storyDayLabel(day: string): string {
  if (!isDay(day)) return day
  const d = new Date(`${day}T12:00:00Z`).getUTCDay()
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]} ${formatDate(day)}`
}

export const STORY_STATUS_LABEL: Record<DayStoryStatus, string> = { queued: 'Writing', ready: 'Ready', failed: 'Failed', skipped: 'Skipped' }
export const STORY_STATUS_TONE: Record<DayStoryStatus, 'info' | 'success' | 'danger' | 'neutral'> = { queued: 'info', ready: 'success', failed: 'danger', skipped: 'neutral' }
