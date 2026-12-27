import { repeatSummary, type RepeatRule } from '../daily/recurrence'
import { isRealDay, nextDay, yearsWords, type DateKind } from '../dates/dateRules'
import { fitOf, searchWords } from '../media/librarySearch'
import { formatDate, formatWeekdayDate, windowRangeLabel } from '../../shared/utils/dateFormat'
import type { EntityModalRequest } from '../../shared/modals/types'

// "Search everything" (the search at the top; 257's app_search finds, this words and opens what it found). Pure
// (scripts/verify-app-search.cjs). What the database answers is checked here, field by field.

/** From two letters on: one letter is the beginning of nearly everything. */
export const SEARCH_FROM = 2

export type SearchKind = 'task' | 'session' | 'repeat' | 'movie' | 'tv' | 'book' | 'game' | 'recipe' | 'food' | 'shop' | 'project' | 'wish' | 'date' | 'goal' | 'diary'
export type SearchGroup = Exclude<SearchKind, 'session'>

/** Each group's heading. */
export const GROUP_LABEL: Record<SearchGroup, string> = {
  task: 'Tasks', repeat: 'Repeats', movie: 'Movies', tv: 'Shows', book: 'Books', game: 'Games', recipe: 'Recipes', food: 'Foods',
  shop: 'Shop', project: 'Projects', wish: 'Wishes', date: 'Dates', goal: 'Goals', diary: 'Diary',
}
const isGroup = (k: string): k is SearchGroup => Object.hasOwn(GROUP_LABEL, k)
/** A planned training session is a task that opens as the session. */
export const groupOf = (k: SearchKind): SearchGroup => (k === 'session' ? 'task' : k)

/**
 * A status in the words its own page uses (the check compares them with taskTones, libraryModel, bookTones, gamesMeta, ownModel
 * and projectModel: importing six features for a word each would load them with the search). Left out: one that says nothing here
 * (an open task, an idea).
 */
export const STATE_WORDS: Record<Exclude<SearchGroup, 'repeat' | 'recipe' | 'food' | 'date' | 'goal' | 'diary'>, Record<string, string>> = {
  task: { in_progress: 'In progress', waiting: 'Waiting' },
  movie: { watching: 'Watching', wishlist: 'Wishlist', completed: 'Completed', dropped: 'Dropped', upcoming: 'Coming soon' },
  tv: { watching: 'Watching', wishlist: 'Wishlist', completed: 'Completed', dropped: 'Dropped', paused: 'Paused' },
  book: { want: 'Want to read', reading: 'Reading', finished: 'Finished', paused: 'Paused', dropped: 'Dropped' },
  game: { playing: 'Playing', completed: 'Completed', wishlist: 'Wishlist', backlog: 'Backlog', dropped: 'Dropped' },
  // How it left; of the rest, the view it is on.
  shop: { sold: 'Sold', traded_in: 'Traded in', returned: 'Returned', given: 'Given away', broken: 'Broke', lost: 'Lost', other: 'Gone', dropped: 'Not any more', fulfilled: 'Fulfilled' },
  project: { active: 'Active', on_hold: 'On hold', completed: 'Done', archived: 'Archived' },
  wish: { planned: 'Planned', done: 'Done', dropped: 'Dropped' },
}
export const DOMAIN_WORDS: Record<string, string> = { personal: 'Personal', work: 'Work', media: 'Media' }
export const GAME_LIBRARY_WORDS: Record<string, string> = { steam: 'Steam', playstation: 'PlayStation' }
/** ES-DE's folder names that aren't said as they are written (`snes` is SNES by itself): testGameModel's short names, which the check compares. */
export const SYSTEM_WORDS: Record<string, string> = {
  psx: 'PS1', psvita: 'Vita', gc: 'GameCube', wii: 'Wii', wiiu: 'Wii U', switch: 'Switch', n3ds: '3DS', nds: 'DS', snesna: 'SNES', gb: 'Game Boy', genesis: 'Genesis',
  megadrive: 'Mega Drive', segacd: 'Sega CD', saturn: 'Saturn', dreamcast: 'Dreamcast', xbox: 'Xbox', xbox360: 'Xbox 360', fbneo: 'Arcade', mame: 'Arcade',
  androidapps: 'Android', androidgames: 'Android', emulators: 'Emulators',
}
export const RECIPE_WORDS: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', supplement: 'Supplement' }

export interface SearchRow {
  kind: SearchKind
  id: string
  title: string
  /** The second line: a few facts, or the diary's words around the find. */
  line: string
  /** What a tap opens: the thing's own popup, or a page. */
  opens: { popup: EntityModalRequest } | { path: string }
}

type Facts = Record<string, unknown>
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const clock = (v: unknown): string | null => (typeof v === 'string' && /^\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : null)
/** A platform the owner named stays as written. */
const system = (v: string | null) => v && (SYSTEM_WORDS[v] ?? (v === v.toLowerCase() ? v.toUpperCase() : v))
const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')

function ruleOf(v: unknown): RepeatRule | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Facts
  if (!Array.isArray(r.days_of_week)) return null
  return {
    days_of_week: r.days_of_week.filter((d): d is number => typeof d === 'number'),
    repeat_kind: text(r.repeat_kind) as RepeatRule['repeat_kind'], repeat_interval: count(r.repeat_interval), repeat_unit: text(r.repeat_unit) as RepeatRule['repeat_unit'],
    repeat_dates: Array.isArray(r.repeat_dates) ? r.repeat_dates.filter((d): d is string => day(d) !== null) : null,
    effective_from: day(r.effective_from),
  }
}

/** An important date's own facts, checked: null when they are no day. */
function yearlyOf(f: Facts) {
  const month = count(f.month), on = count(f.day), year = count(f.year), kind = f.type
  if (month === null || on === null || !isRealDay(on, month, year)) return null
  const type: DateKind = kind === 'birthday' || kind === 'anniversary' ? kind : 'other'
  return { kind: type, month, day: on, year }
}

function lineOf(kind: SearchKind, f: Facts, today: string): string {
  const group = groupOf(kind)
  const state = text(f.state)
  const word = state && group in STATE_WORDS ? STATE_WORDS[group as keyof typeof STATE_WORDS][state] : null
  const year = count(f.year)?.toString()
  switch (group) {
    case 'task': {
      const on = day(f.day)
      if (state === 'done') return join(`Done ${formatDate(text(f.done_at) ?? on)}`.trim(), DOMAIN_WORDS[text(f.domain) ?? ''])
      return join(word, on ? [formatDate(on), clock(f.time)].filter(Boolean).join(' ') : 'No date', DOMAIN_WORDS[text(f.domain) ?? ''])
    }
    case 'repeat': {
      const rule = ruleOf(f.rule), until = day((f.rule as Facts | undefined)?.repeat_until)
      if (until && until < today) return `Ended ${formatDate(until)}`
      return join(rule && repeatSummary(rule), clock(f.time))
    }
    case 'movie': case 'tv': return join(year, word)
    case 'book': return join(text(f.author), word)
    case 'game': return join(year, GAME_LIBRARY_WORDS[text(f.library) ?? ''] ?? system(text(f.system)), word)
    case 'recipe': return join(RECIPE_WORDS[text(f.category) ?? ''], count(f.kcal) !== null && `${count(f.kcal)} kcal`)
    case 'food': return count(f.kcal) === null ? '' : `${count(f.kcal)} kcal per 100 ${f.unit === 'ml' ? 'ml' : 'g'}`
    case 'shop': return join(
      STATE_WORDS.shop[text(f.disposal) ?? ''] ?? word ?? (f.list === 'quick' ? 'Quick list' : state !== 'bought' ? 'Wishlist' : f.kept === false ? 'Not mine to keep' : 'Owned'),
      text(f.category))
    case 'project': return join(word, DOMAIN_WORDS[text(f.area) ?? ''])
    case 'wish': return join(word, text(f.period) ?? windowRangeLabel(day(f.from), day(f.to)), [text(f.city), text(f.country)].filter(Boolean).join(', '))
    // As its own page says it: the next time it falls, and how many years it is then.
    case 'date': {
      const d = yearlyOf(f), next = d && nextDay(d, today)
      return d && next ? join(yearsWords(d, next), formatWeekdayDate(next)) : ''
    }
    case 'goal': return join(year, count(f.target) !== null && `${count(f.tally) ?? 0} of ${count(f.target)}`)
    case 'diary': return text(f.cut) ?? ''
  }
}

function opensOf(kind: SearchKind, id: string, tmdbId: number | null, f: Facts): SearchRow['opens'] | null {
  switch (kind) {
    case 'task': return { popup: { kind: 'task', id } }
    case 'session': return { popup: { kind: 'training-session', taskId: id } }
    case 'repeat': return { popup: { kind: 'schedule-block', id } }
    case 'movie': case 'tv': return tmdbId === null ? null : { popup: { kind: 'media', tmdbId, mediaType: kind } }
    case 'book': return { popup: { kind: 'book', id } }
    case 'game': return { popup: { kind: 'game', id } }
    case 'recipe': return { popup: { kind: 'recipe-view', id } }
    // A food has no popup: the Food page opens it in Foods' own form (Edit entry's "Edit food" goes there too).
    case 'food': return { path: `/recipes?food=${id}` }
    case 'shop': return { popup: { kind: 'shop-item', id } }
    case 'project': return { path: `/projects/${id}` }
    case 'wish': return { popup: { kind: 'wish', id } }
    case 'date': return { popup: { kind: 'important-date', id } }
    case 'goal': { const year = count(f.year); return year === null ? null : { popup: { kind: 'goal', year, id } } }
    case 'diary': return day(f.day) ? { path: `/daily?date=${day(f.day)}&view=diary` } : null
  }
}

/** One answered row, or null when it isn't one this app can show (a kind of a newer database, a missing field). */
export function readRow(v: unknown, today: string): SearchRow | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as { kind?: unknown; id?: unknown; tmdb_id?: unknown; title?: unknown; facts?: unknown }
  if (typeof r.kind !== 'string' || typeof r.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.id) || !(isGroup(r.kind) || r.kind === 'session')) return null
  const kind: SearchKind = r.kind, facts = (typeof r.facts === 'object' && r.facts !== null ? r.facts : {}) as Facts
  const title = kind === 'diary' ? formatWeekdayDate(day(facts.day)) : text(r.title)
  const opens = opensOf(kind, r.id, count(r.tmdb_id), facts)
  return title && opens ? { kind, id: r.id, title, line: lineOf(kind, facts, today), opens } : null
}

/** The answer's rows under their headings, in the order the database gave them (the best group first). */
export function groupRows(rows: readonly SearchRow[]): { group: SearchGroup; rows: SearchRow[] }[] {
  const groups = new Map<SearchGroup, SearchRow[]>()
  for (const r of rows) groups.set(groupOf(r.kind), [...(groups.get(groupOf(r.kind)) ?? []), r])
  return [...groups].map(([group, of]) => ({ group, rows: of }))
}

/** A search as it is asked: its words apart by one space, at most what the database reads. */
export const asked = (typed: string) => typed.trim().replace(/\s+/g, ' ').slice(0, 200)

/** Whether an earlier search's answer may stay on screen until this one's is in: the same search, typed on or corrected. */
export const staysFor = (earlier: string | undefined, now: string) => !!earlier && earlier.slice(0, SEARCH_FROM).toLowerCase() === now.slice(0, SEARCH_FROM).toLowerCase()

/** A page's own name has the words, each at the beginning of one ("trai", "home"). */
export function namesPage(label: string, query: string): boolean {
  const words = searchWords(query)
  return words.length > 0 && fitOf({ title: label, year: null }, words) <= 2
}

/** What the search reads of a task the app already has. */
export interface KnownTask {
  id: string; title: string; status: string; domain: string; due_date: string | null; due_time?: string | null; completed_at?: string | null
  source_type?: string | null; hevy_routine_id?: string | null
}
/** The letters in this order somewhere in the title: how the search found the app's own tasks before it asked the database. */
function hasLetters(title: string, query: string): boolean {
  const t = title.toLowerCase(), q = query.toLowerCase()
  let at = 0
  for (let i = 0; i < t.length && at < q.length; i++) if (t[i] === q[at]) at++
  return at === q.length
}

/**
 * The tasks this device already has (Today and Inbox), for as long as the database hasn't answered: while its first answer is on
 * the way, without a connection, or when it found nothing. The ones with the words, the best first; none has them: the ones with
 * the letters in that order.
 */
export function knownTasks(tasks: readonly KnownTask[], query: string, today: string): SearchRow[] {
  const words = searchWords(query)
  if (!words.length) return []
  const fits = tasks.map(t => ({ t, fit: fitOf({ title: t.title, year: null }, words) })).filter(x => x.fit <= 3)
  const found = fits.length ? fits.sort((a, b) => a.fit - b.fit).map(x => x.t) : tasks.filter(t => hasLetters(t.title, query))
  return found.slice(0, 8).flatMap(t => readRow({
    kind: t.hevy_routine_id || t.source_type === 'training_session' ? 'session' : 'task', id: t.id, title: t.title,
    facts: { state: t.status, day: t.due_date, time: t.due_time, done_at: t.completed_at, domain: t.domain },
  }, today) ?? [])
}
