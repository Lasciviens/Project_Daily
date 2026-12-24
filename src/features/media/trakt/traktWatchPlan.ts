import type { TraktSnapshot } from './traktTypes'
import { isUnknownWatchedAt } from './traktDates'

// Every watch keeps its own date (migration 149, docs/features/media.md):
// Trakt's per-play history (GET /sync/history, one row per play with its own
// id) ⇄ media_watches (one row per watch here). Pure and import-free
// (scripts/verify-trakt-watch-plan.cjs), shared into the trakt-api edge
// function by scripts/sync-trakt-shared.mjs.
//
// A watch's time is a whole minute, as Trakt keeps it: since 01.03.2026 Trakt
// sets the seconds of every watched_at to zero, stored and newly sent
// (docs/integrations/trakt.md), and migration 241 stores a watch here the same
// way. So two times in the same minute are the same time everywhere below; a
// watch written before 241 may still carry seconds, and is matched by its
// minute like any other.
//
// Trakt → app: an item Trakt's watched summary lists is matched play by play
// — a watch linked to a Trakt play (trakt_history_id) keeps it; the rest pair
// up by the same time (to the minute), then in date order (Trakt's date
// wins); extra plays are added, extra watches removed. Placeholders (source
// 'backfill': the one kept date, copied once per play) are simply replaced
// and become 'trakt'; a watch added in the app stays 'app' (a rewatch round
// counts it by when it was added). Items with a change waiting in the outbox,
// and items Trakt's summary no longer lists (the summary plan removes those,
// with its held-back guard), are left alone — except an item whose only
// waiting change is a single-play remove waiting for the ids: its watches are
// linked by id and same minute (no date moved, nothing added or removed), so
// that remove can be told. An item whose history came back empty is left alone.
//
// App → Trakt: a removed watch removes ONE play, and never a guessed one
// (playToRemove): by its Trakt id, or a play in that same minute when Trakt
// has more plays there than the watches left here account for. None there at
// all: it is gone already. Otherwise the remove waits until a pull has linked
// the title's watches to their plays.

export type WatchSource = 'app' | 'trakt' | 'backfill'
export interface LocalWatch { id: string; watchedAt: string | null; historyId: number | null; source: WatchSource; createdAt?: string | null }
/** One play on Trakt: its history id and when (the epoch = unknown date). */
export interface TraktPlay { historyId: number; watchedAt: string }
export interface KeyedPlay extends TraktPlay { key: string; kind: 'movie' | 'episode'; tmdbId: number; season?: number; episode?: number }

export interface WatchUpdate { id: string; watchedAt: string | null; historyId: number; source: WatchSource }
export interface WatchInsert { key: string; watchedAt: string | null; historyId: number }
/** `held`: the watches a history that may not be whole would have removed. */
export interface ItemMatch { updates: WatchUpdate[]; inserts: { watchedAt: string | null; historyId: number }[]; removes: string[]; held?: string[] }
export interface WatchPlan {
  updates: WatchUpdate[]
  inserts: WatchInsert[]
  removes: string[]
  /** Items whose history came back without plays (left alone this run). */
  skipped: string[]
  /** The watches a history that may not be whole would have removed: they stay until the owner says so. */
  held: string[]
}

export const watchKey = {
  movie: (tmdb: number) => `movie:${tmdb}`,
  episode: (tmdb: number, season: number, episode: number) => `ep:${tmdb}:${season}:${episode}`,
}

const UNKNOWN = -1
const MINUTE_MS = 60_000
/** A time as its whole minute (Trakt's precision); every unknown date (NULL, the epoch) is the same. */
function minuteOf(iso: string | null | undefined): number {
  if (!iso || isUnknownWatchedAt(iso)) return UNKNOWN
  const t = Date.parse(iso)
  return Number.isFinite(t) ? Math.floor(t / MINUTE_MS) : UNKNOWN
}
/** Two times in the same minute are the same time: Trakt keeps no seconds, so seconds never tell two plays apart. */
export const sameMinute = (a: string | null | undefined, b: string | null | undefined) => minuteOf(a) === minuteOf(b)

/** How a Trakt play's date is stored here: at its whole minute; a movie's unknown date is NULL, an episode's the epoch. */
export function storedWatchedAt(kind: 'movie' | 'episode', iso: string): string | null {
  if (isUnknownWatchedAt(iso)) return kind === 'movie' ? null : '1970-01-01T00:00:00.000Z'
  return new Date(Math.floor(Date.parse(iso) / MINUTE_MS) * MINUTE_MS).toISOString()
}

const isRec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/**
 * GET /sync/history rows → plays keyed like the outbox (movie:<tmdb>,
 * ep:<show tmdb>:<season>:<episode>). Row shape (API blueprint "Get watched
 * history" and trakt-api's contract): {id (64-bit), watched_at, action, type:
 * 'movie' | 'episode', movie | episode {season, number} + show}. A row
 * without a TMDB id, a valid id or date is counted, never guessed.
 */
export function parseHistory(rows: unknown): { plays: KeyedPlay[]; unreadable: number } {
  const plays: KeyedPlay[] = []
  let unreadable = 0
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!isRec(r)) { unreadable++; continue }
    const id = r.id
    const at = r.watched_at
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) { unreadable++; continue }
    const tmdbOf = (o: unknown) => (isRec(o) && isRec(o.ids) ? Number(o.ids.tmdb) || 0 : 0)
    if (r.type === 'movie') {
      const tmdb = tmdbOf(r.movie)
      if (!tmdb) { unreadable++; continue }
      plays.push({ key: watchKey.movie(tmdb), kind: 'movie', tmdbId: tmdb, historyId: id, watchedAt: at })
    } else if (r.type === 'episode') {
      const tmdb = tmdbOf(r.show)
      const ep = isRec(r.episode) ? r.episode : null
      const season = Number(ep?.season)
      const episode = Number(ep?.number)
      if (!tmdb || !Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 0) { unreadable++; continue }
      plays.push({ key: watchKey.episode(tmdb, season, episode), kind: 'episode', tmdbId: tmdb, season, episode, historyId: id, watchedAt: at })
    } else unreadable++
  }
  return { plays, unreadable }
}

/** Plays per item key. */
export function playsByKey(plays: KeyedPlay[]): Map<string, TraktPlay[]> {
  const out = new Map<string, TraktPlay[]>()
  for (const p of plays) {
    const list = out.get(p.key) ?? []
    if (!list.some(x => x.historyId === p.historyId)) list.push({ historyId: p.historyId, watchedAt: p.watchedAt })
    out.set(p.key, list)
  }
  return out
}

/** Date order, to the minute (the sort is stable: watches or plays in one minute keep the order they came in). */
const byMinute = (a: { watchedAt: string | null }, b: { watchedAt: string | null }) => minuteOf(a.watchedAt) - minuteOf(b.watchedAt)
const SOURCE_RANK: Record<WatchSource, number> = { app: 0, backfill: 1, trakt: 2 }

/**
 * One item: the watches here made to match Trakt's plays of it. `linkOnly`:
 * only link watches to plays by id and same minute — no date moves, nothing
 * added or removed (an item whose single-play remove waits for the ids).
 * `short`: the history may lack plays, so no date moves by the order of the
 * list and nothing is removed (`held` names what would have been); its plays
 * are added only when every watch here has its own.
 */
export function matchItem(kind: 'movie' | 'episode', local: LocalWatch[], plays: TraktPlay[], opts: { linkOnly?: boolean; short?: boolean } = {}): ItemMatch {
  const updates: WatchUpdate[] = []
  const inserts: ItemMatch['inserts'] = []
  const removes: string[] = []
  const byId = new Map(plays.map(p => [p.historyId, p]))
  const used = new Set<number>()
  const pool: LocalWatch[] = []
  const link = (w: LocalWatch, p: TraktPlay) => {
    used.add(p.historyId)
    const at = opts.linkOnly ? w.watchedAt : storedWatchedAt(kind, p.watchedAt)
    // A placeholder becomes Trakt's play; a watch added here stays the app's.
    const source: WatchSource = w.source === 'backfill' ? 'trakt' : w.source
    if (w.historyId !== p.historyId || source !== w.source || !sameMinute(w.watchedAt, at) || (w.watchedAt === null) !== (at === null)) {
      updates.push({ id: w.id, watchedAt: at, historyId: p.historyId, source })
    }
  }

  // 1. A watch already linked to a play Trakt still has keeps it.
  for (const w of local) {
    const p = w.historyId != null ? byId.get(w.historyId) : undefined
    if (p && !used.has(p.historyId)) link(w, p)
    else pool.push(w)
  }
  let rest = plays.filter(p => !used.has(p.historyId)).sort(byMinute)
  // 2. Same minute: added here and sent (Trakt kept it at its minute), or a placeholder that happens to match.
  pool.sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || byMinute(a, b))
  const left: LocalWatch[] = []
  for (const w of pool) {
    const p = rest.find(x => sameMinute(x.watchedAt, w.watchedAt))
    if (p) { link(w, p); rest = rest.filter(x => x !== p) } else left.push(w)
  }
  if (opts.linkOnly) return { updates, inserts, removes }
  // 3. The rest in date order: Trakt's date wins.
  left.sort(byMinute)
  const add = (p: TraktPlay) => inserts.push({ watchedAt: storedWatchedAt(kind, p.watchedAt), historyId: p.historyId })
  if (opts.short) {
    if (!left.length) rest.forEach(add)
    return { updates, inserts, removes, held: left.slice(rest.length).map(w => w.id) }
  }
  const n = Math.min(left.length, rest.length)
  for (let i = 0; i < n; i++) link(left[i], rest[i])
  rest.slice(n).forEach(add)
  for (const w of left.slice(n)) removes.push(w.id)
  return { updates, inserts, removes }
}

export interface WatchPlanInput {
  /** Items Trakt's watched summary lists (only these are matched). */
  watched: Set<string>
  /** The watches here, per item key. */
  local: Map<string, LocalWatch[]>
  /** Trakt's plays per item key, for the items whose history was read. */
  plays: Map<string, TraktPlay[]>
  /** Item keys whose history was read this run. */
  read: Set<string>
  /** Of those, the ones whose history may lack plays (shortHistories). */
  short?: Set<string>
  /** Item keys with a change still waiting in the outbox (or just sent). */
  pending: Set<string>
  /** Of those, the items whose only waiting change is a single-play remove waiting for the ids: linked only. */
  linkOnly?: Set<string>
}

export function buildWatchPlan(input: WatchPlanInput): WatchPlan {
  const plan: WatchPlan = { updates: [], inserts: [], removes: [], skipped: [], held: [] }
  for (const key of [...input.watched].sort()) {
    if (!input.read.has(key)) continue
    const linkOnly = input.pending.has(key)
    if (linkOnly && !input.linkOnly?.has(key)) continue
    const plays = input.plays.get(key) ?? []
    if (!plays.length) { plan.skipped.push(key); continue }
    const kind = key.startsWith('movie:') ? 'movie' : 'episode'
    const m = matchItem(kind, input.local.get(key) ?? [], plays, { linkOnly, short: input.short?.has(key) })
    plan.updates.push(...m.updates)
    plan.inserts.push(...m.inserts.map(i => ({ ...i, key })))
    plan.removes.push(...m.removes)
    plan.held.push(...(m.held ?? []))
  }
  return plan
}

/**
 * The items of these titles whose history may lack plays: read from a list that was not whole (`cut`), or with fewer
 * plays than Trakt's own watched summary counts. The rest of an item's plays may still be on Trakt.
 */
export function shortHistories(snap: TraktSnapshot, titles: SummaryTitle[], plays: Map<string, TraktPlay[]>, cut: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  const films = new Map(snap.watchedMovies.map(m => [m.item.ids.tmdb, m]))
  const shows = new Map(snap.watchedShows.map(s => [s.item.ids.tmdb, s]))
  for (const t of titles) {
    const counts: [string, number][] = t.kind === 'movie'
      ? [[watchKey.movie(t.tmdb), films.get(t.tmdb)?.plays ?? 0]]
      : (shows.get(t.tmdb)?.episodes ?? []).map(([season, episode, n]) => [watchKey.episode(t.tmdb, season, episode), n])
    for (const [key, n] of counts) if (cut.has(t.key) || (plays.get(key)?.length ?? 0) < n) out.add(key)
  }
  return out
}

export const watchPlanSize = (p: WatchPlan) => p.updates.length + p.inserts.length + p.removes.length

/** Up to this many titles are read one by one; more, and the whole history is read at once. */
export const HISTORY_TARGET_MAX = 25

export interface HistoryTargets {
  /** TMDB id → Trakt id of the shows/movies whose history to read. */
  shows: Map<number, number>
  movies: Map<number, number>
  /** A title that needs reading has no Trakt id: only a full read can cover it. */
  needsFull: boolean
}

/** What the watches of one item here add up to: how many, the latest date, any not linked to a play yet. */
export interface LocalPlays { count: number; latest: string | null; unlinked: boolean }

/** The per-item summary of a set of watches (the cache columns give the same count and latest date). */
export function localPlays(watches: Map<string, LocalWatch[]>): Map<string, LocalPlays> {
  const out = new Map<string, LocalPlays>()
  for (const [key, ws] of watches) {
    const latest = ws.reduce<string | null>((x, w) => (minuteOf(w.watchedAt) > minuteOf(x) ? w.watchedAt : x), null)
    out.set(key, { count: ws.length, latest, unlinked: ws.some(w => w.historyId == null) })
  }
  return out
}

/**
 * The titles whose plays here differ from Trakt's watched summary (another
 * count, another latest date, or a watch not linked to a play yet) — their
 * history is read one by one when there are few. An item waiting in the
 * outbox is left out unless only a single-play remove waits there (`linkOnly`:
 * its watches get linked, so the remove can be told).
 */
export function historyTargets(snap: TraktSnapshot, local: Map<string, LocalPlays>, pending: Set<string>, linkOnly: Set<string> = new Set()): HistoryTargets {
  const out: HistoryTargets = { shows: new Map(), movies: new Map(), needsFull: false }
  const differs = (key: string, plays: number, at: string | null) => {
    if (pending.has(key) && !linkOnly.has(key)) return false
    const mine = local.get(key)
    if (!mine || mine.count !== plays || mine.unlinked) return true
    return !!at && !sameMinute(mine.latest, at)
  }
  const want = (map: Map<number, number>, tmdb: number, trakt: number) => {
    if (trakt > 0) map.set(tmdb, trakt)
    else out.needsFull = true
  }
  for (const m of snap.watchedMovies) {
    const tmdb = m.item.ids.tmdb
    if (tmdb && differs(watchKey.movie(tmdb), m.plays, m.lastWatchedAt)) want(out.movies, tmdb, m.item.ids.trakt)
  }
  for (const s of snap.watchedShows) {
    const tmdb = s.item.ids.tmdb
    if (!tmdb) continue
    if (s.episodes.some(([season, episode, plays, at]) => differs(watchKey.episode(tmdb, season, episode), plays, at))) want(out.shows, tmdb, s.item.ids.trakt)
  }
  return out
}

/** A title of Trakt's watched summary: its key ('movie:<tmdb>' | 'show:<tmdb>'), TMDB and Trakt ids. */
export interface SummaryTitle { key: string; kind: 'movie' | 'show'; tmdb: number; trakt: number }

/**
 * Every title Trakt's watched summary lists, in one fixed order — a whole
 * history read goes through them title by title and keeps its place
 * (trakt_sync_state.history_cursor = the last key done), so it resumes in the
 * next run instead of depending on one run's time.
 */
export function summaryTitles(snap: TraktSnapshot): SummaryTitle[] {
  const out: SummaryTitle[] = []
  for (const m of snap.watchedMovies) if (m.item.ids.tmdb) out.push({ key: `movie:${m.item.ids.tmdb}`, kind: 'movie', tmdb: m.item.ids.tmdb, trakt: m.item.ids.trakt })
  for (const sh of snap.watchedShows) if (sh.item.ids.tmdb) out.push({ key: `show:${sh.item.ids.tmdb}`, kind: 'show', tmdb: sh.item.ids.tmdb, trakt: sh.item.ids.trakt })
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** The titles still to read after `cursor` ('' = from the start). */
export const titlesAfter = (titles: SummaryTitle[], cursor: string) => titles.filter(t => t.key > cursor)

/** The item keys of one title in Trakt's summary (a movie's own key, a show's episodes). */
export function titleItemKeys(snap: TraktSnapshot, title: SummaryTitle): string[] {
  if (title.kind === 'movie') return [watchKey.movie(title.tmdb)]
  const sh = snap.watchedShows.find(x => x.item.ids.tmdb === title.tmdb)
  return (sh?.episodes ?? []).map(([season, episode]) => watchKey.episode(title.tmdb, season, episode))
}

/**
 * A pull never removes a big part of the watches here by itself: more than
 * max(10, 10 %) of them at once waits for the owner's confirm (the Trakt
 * card's Review), like the library's own removals.
 */
export function watchRemovalsNeedConfirm(removes: number, localCount: number): boolean {
  return removes > Math.max(10, Math.floor(localCount * 0.1))
}

/** The title ('movie:<tmdb>' | 'show:<tmdb>') of an item key. */
export const titleOfItem = (key: string) => (key.startsWith('ep:') ? `show:${key.split(':')[1]}` : key)
/** A held-back or kept watch, as it is remembered: its item, then its Trakt play (its own id when it has none). */
export const heldWatchId = (item: string, w: { id: string; historyId: number | null }) => `${item}|${w.historyId ?? w.id}`
export const heldWatchItem = (id: string) => id.slice(0, id.indexOf('|'))
export const heldWatchTitle = (id: string) => titleOfItem(heldWatchItem(id))

/** Every item Trakt's watched summary lists, by key. */
export function summaryKeys(snap: TraktSnapshot): Set<string> {
  const out = new Set<string>()
  for (const m of snap.watchedMovies) if (m.item.ids.tmdb) out.add(watchKey.movie(m.item.ids.tmdb))
  for (const s of snap.watchedShows) {
    const tmdb = s.item.ids.tmdb
    if (tmdb) for (const [season, episode] of s.episodes) out.add(watchKey.episode(tmdb, season, episode))
  }
  return out
}

/** What to do with a removed watch's play: remove this one, nothing (it is gone), or wait for the ids. */
export type PlayRemoval = { kind: 'remove'; historyId: number } | { kind: 'gone' } | { kind: 'wait' }

/**
 * The Trakt play a removed watch was — never a guess, and at most one. By its
 * own Trakt id (gone when Trakt no longer has it); without one, only a play in
 * that same minute (Trakt keeps a play at its whole minute, so a watch added
 * here at 20:15:37 is its play at 20:15) when Trakt has more plays there than
 * the watches left here account for (their linked plays — never touched — and
 * one each for the unlinked ones in that minute). No play there that a watch
 * left here doesn't hold: gone already (never added, or removed with the
 * whole item). Anything else waits until a pull has linked the title's
 * watches.
 */
export function playToRemove(removed: { historyId: number | null; watchedAt: string | null }, plays: TraktPlay[], keep: { historyId: number | null; watchedAt: string | null }[]): PlayRemoval {
  if (removed.historyId != null) return plays.some(p => p.historyId === removed.historyId) ? { kind: 'remove', historyId: removed.historyId } : { kind: 'gone' }
  const minute = minuteOf(removed.watchedAt)
  const keptIds = new Set(keep.filter(k => k.historyId != null).map(k => k.historyId!))
  const open = plays.filter(p => minuteOf(p.watchedAt) === minute && !keptIds.has(p.historyId)).sort((a, b) => b.historyId - a.historyId)
  if (!open.length) return { kind: 'gone' }
  const claimed = keep.filter(k => k.historyId == null && minuteOf(k.watchedAt) === minute).length
  return open.length > claimed ? { kind: 'remove', historyId: open[0].historyId } : { kind: 'wait' }
}

const OSLO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' })
/** The Oslo day (YYYY-MM-DD) a play or watch falls on; '' for an unknown date. */
export function osloWatchDay(iso: string | null | undefined): string {
  if (!iso || isUnknownWatchedAt(iso)) return ''
  const t = Date.parse(iso)
  return Number.isFinite(t) ? OSLO_DAY.format(t) : ''
}

/**
 * A done movie or episode plan's watch (migration 216) that Trakt already has: a play of that item on the watch's day
 * (Oslo) that the other watches here don't account for (their linked plays, and one each for the unlinked ones that
 * day) — the owner marked it on Trakt, then ticked the plan before a pull brought that play in. Its add is then not
 * sent (Trakt doesn't check duplicates); the next pull links the watch to that play (same item, Trakt's date wins).
 * `others` are the item's watches here without the tick's own.
 */
export function tickPlayOnTrakt(tick: { watchedAt: string | null }, plays: TraktPlay[], others: { historyId: number | null; watchedAt: string | null }[]): boolean {
  const day = osloWatchDay(tick.watchedAt)
  if (!day) return false
  const keptIds = new Set(others.filter(k => k.historyId != null).map(k => k.historyId!))
  const open = plays.filter(p => osloWatchDay(p.watchedAt) === day && !keptIds.has(p.historyId)).length
  const claimed = others.filter(k => k.historyId == null && osloWatchDay(k.watchedAt) === day).length
  return open > claimed
}

/**
 * An add sent before whose answer never came (a limit, a lost connection, a stopped run): Trakt has it already when it
 * holds a play of the item in the add's own minute that the other watches here don't account for (playToRemove's
 * count). It is then not sent again — Trakt doesn't check duplicates. `others` are the item's watches here without the
 * add's own.
 */
export function sentAddOnTrakt(add: { watchedAt: string | null }, plays: TraktPlay[], others: { historyId: number | null; watchedAt: string | null }[]): boolean {
  const keptIds = new Set(others.filter(k => k.historyId != null).map(k => k.historyId!))
  const open = plays.filter(p => sameMinute(p.watchedAt, add.watchedAt) && !keptIds.has(p.historyId)).length
  const claimed = others.filter(k => k.historyId == null && sameMinute(k.watchedAt, add.watchedAt)).length
  return open > claimed
}

/**
 * Outbox rows that cancel out before anything is sent — every waiting row,
 * whatever its next_retry_at, in send order (seq):
 *   · an add not sent yet, then a remove of that watch (removed, or re-dated):
 *     both go, Trakt never gets that play;
 *   · a remove, then an add of the same watch in the same minute (deleted,
 *     then Undo before the drain): both go, Trakt keeps the play it has.
 * Never across a whole-item remove (history_remove) of that item between the
 * two: it removes every play of the item, so what came before it and what
 * comes after it are both still needed. And never a row that may have reached
 * Trakt (`sent`: it went out and no answer said what became of it): dropped,
 * that play would come back with the next pull — or be missed there for good.
 */
export function cancelledOutboxRows(rows: { id: string; op: string; item_key?: string | null; payload?: Record<string, unknown> | null; sent?: boolean }[]): string[] {
  const out: string[] = []
  const adds = new Map<string, { id: string; key: string }>()
  const removes = new Map<string, { id: string; at: string | null; key: string }>()
  for (const r of rows) {
    const key = r.item_key ?? ''
    if (r.op === 'history_remove') {
      for (const [w, a] of adds) if (a.key === key) adds.delete(w)
      for (const [w, x] of removes) if (x.key === key) removes.delete(w)
      continue
    }
    const watch = typeof r.payload?.watch_id === 'string' ? r.payload.watch_id : null
    if (!watch) continue
    const at = typeof r.payload?.watched_at === 'string' ? r.payload.watched_at : null
    if (r.op === 'history_add') {
      const rem = removes.get(watch)
      if (rem && sameMinute(rem.at, at)) { out.push(rem.id, r.id); removes.delete(watch); continue }
      if (!r.sent) adds.set(watch, { id: r.id, key })
    } else if (r.op === 'history_remove_play') {
      const add = adds.get(watch)
      if (add) { out.push(add.id, r.id); adds.delete(watch); continue }
      if (!r.sent) removes.set(watch, { id: r.id, at, key })
    }
  }
  return out
}

export interface OutboxChange { id: string; op: string; item_key?: string | null; payload?: Record<string, unknown> | null }

/** What a change is about: `history`, `rating`, `watchlist`, `dropped`, `favorite`. Two families never wait for each other. */
export const changeFamily = (op: string) => op.split('_')[0]

/** Whether `later` must stay behind `earlier`: both change one item's plays, and they are about the same watch, or one of
 *  them is about every play of it. Another watch of the same film is its own play. */
export function mustFollow(earlier: OutboxChange, later: OutboxChange): boolean {
  if (earlier.item_key !== later.item_key || changeFamily(earlier.op) !== 'history' || changeFamily(later.op) !== 'history') return false
  return earlier.op === 'history_remove' || later.op === 'history_remove' || earlier.payload?.watch_id === later.payload?.watch_id
}

/** The changes that wait behind one that must go first: `stuck` itself, and what follows it (in send order). */
export function waitBehind(rows: OutboxChange[], isStuck: (r: OutboxChange) => boolean): Set<string> {
  const stuck: OutboxChange[] = []
  for (const r of rows) if (isStuck(r) || stuck.some(s => mustFollow(s, r))) stuck.push(r)
  return new Set(stuck.map(r => r.id))
}

/**
 * Of everything but plays, only the last change of an item counts: a rating, a place on the watch list, a dropped show or
 * a heart is one state, not a count. The earlier ones go unsent — also one Trakt refuses for good (the account's
 * limit), which would otherwise be tried for ever, and one whose answer was lost: the last change says it all again.
 */
export function supersededRows(rows: OutboxChange[]): string[] {
  const last = new Map<string, string>()
  const state = rows.filter(r => ['rating', 'watchlist', 'dropped', 'favorite'].includes(changeFamily(r.op)))
  for (const r of state) last.set(`${r.item_key}|${changeFamily(r.op)}`, r.id)
  return state.filter(r => last.get(`${r.item_key}|${changeFamily(r.op)}`) !== r.id).map(r => r.id)
}

/**
 * The items whose only waiting outbox rows are single-play removes (waiting
 * for Trakt's play ids): the pull links their watches instead of leaving
 * them alone, so those removes can be told. Items just sent this run (`sent`)
 * stay left alone.
 */
export function linkOnlyKeys(rows: { op: string; item_key: string }[], sent: Iterable<string> = []): Set<string> {
  const other = new Set<string>(sent)
  const out = new Set<string>()
  for (const r of rows) if (r.op !== 'history_remove_play') other.add(r.item_key)
  for (const r of rows) if (r.op === 'history_remove_play' && !other.has(r.item_key)) out.add(r.item_key)
  return out
}
