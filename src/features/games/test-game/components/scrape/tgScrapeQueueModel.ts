// "Fix all" — the scrape queue's rules (owner, 23.12.2026: "If a game is not
// scrapped it's not easy to just quick button and fix them all by queue").
// Pure: what is sure and saves by itself, what waits for the owner's tap, what
// is skipped, when the run stops and what its counters say. The runner
// (useScrapeQueue.ts) only carries these decisions to the function; type
// imports and pure modules only, so scripts/verify-tg-scrape-queue.cjs loads
// this file through sucrase.

import { coverCandidates, type TgGame } from '../../testGameModel'
import type { ScrapeBatchState } from '../../testGameStore'
import type { ApplyResult, BatchItem, FindResult } from '../../../scraper/ssApi'
import type { MatchBasis, MediaEndpoint, SsCandidate, SsMediaEntry, SsStopped } from '../../../scraper/ssTypes'
import { MEDIA_TOKEN, isStopKind, pickMediaEntry } from '../../../scraper/ssRules'
import { isScraped, primaryVariant, scrapedId } from './tgScrapeModel'
import { num } from '../../../../../shared/utils/number'

export type BatchFilter = ScrapeBatchState['filter']

export const FILTER_LABEL: Record<BatchFilter, string> = { todo: 'Not scraped', old: 'Old matches', no_cover: 'No cover', no_desc: 'No description', all: 'All games' }

/** One round looks up this many games (the function's FIND_MAX)… */
export const FIND_CHUNK = 10
/** …and one save call takes this many (its APPLY_BATCH_MAX). */
export const APPLY_CHUNK = 5
/** The pick list shows this many at a time: each cover is a ScreenScraper request. */
export const PICKS_SHOWN = 10
/** The run's Undo goes to the function in parts this size (one call has 150 s). */
export const UNDO_CHUNK = 25
/** "None of these" answers kept on this device (ids only). */
export const REJECTED_MAX = 3000

/**
 * Found by the game's exact FILE: a hash of that file, or a file name the
 * function verified. A typed id, a serial and the previous match prove an
 * entry, not that it is this file — they wait for the owner's tap.
 */
export const SURE_BASES: readonly MatchBasis[] = ['hash', 'filename']

/** The function's words for a copy the storage budget refused (screenscraper-sync, `refuseNew`). */
export const BUDGET_REASON = 'over your storage budget'

// ─── Which games ─────────────────────────────────────────────────────────────

/** Does a game belong to one of Not scraped's filters? (The list and the queue ask the same question.) */
export function batchMatches(g: TgGame, f: BatchFilter): boolean {
  if (f === 'todo') return !isScraped(g)
  // Matched by the old scraper: an id, but never saved by this version.
  if (f === 'old') return isScraped(g) && !g.ss_scraped_at
  // No picture at all — the rule Data health's "Cover art" row counts (a handheld cover counts).
  if (f === 'no_cover') return coverCandidates(g).length === 0
  if (f === 'no_desc') return !g.description?.trim()
  return true
}

const systemOf = (g: TgGame) => primaryVariant(g)?.esde_system ?? null

/**
 * What a new run takes, in title order: the filter's games on the chosen
 * system, minus the ones a run must not ask about again by itself — those
 * ScreenScraper did not know last time (the journal) and those the owner
 * answered "None of these" for. `handled` are games already saved or being
 * worked on by hand in this session.
 */
export function queueScope(games: readonly TgGame[], o: {
  filter: BatchFilter; system: string; known: ReadonlySet<string>; rejected: ReadonlySet<string>; handled?: ReadonlySet<string>
}): { ids: string[]; skipped: string[] } {
  const list = games
    .filter(g => batchMatches(g, o.filter) && (!o.system || systemOf(g) === o.system) && !o.handled?.has(g.id))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
  const ids: string[] = []
  const skipped: string[] = []
  for (const g of list) (o.known.has(g.id) || o.rejected.has(g.id) ? skipped : ids).push(g.id)
  return { ids, skipped }
}

const WHICH: Record<BatchFilter, string> = { todo: '', old: ' with an old match', no_cover: ' without a cover', no_desc: ' without a description', all: '' }

/** What one tap on Fix all does, in one short line: "Looks up 41 games without a cover · SNES". */
export function scopeLine(n: number, filter: BatchFilter, system: string | null): string {
  return `Looks up ${filter === 'all' && n > 1 ? 'all ' : ''}${num(n)} game${n === 1 ? '' : 's'}${WHICH[filter]} · ${system ?? 'All systems'}`
}

/**
 * Is a lookup or save made by hand out right now? The run marks its own games in the same list (`inFlight`), and those
 * are not the owner's: a pick can be accepted while the run looks others up (it is saved with the run's next save).
 */
export function handBusy(inFlight: Readonly<Record<string, unknown>>, q: Pick<ScrapeQueue, 'step'> | null): boolean {
  const own = new Set(q?.step?.ids)
  return Object.keys(inFlight).some(id => !own.has(id))
}

// ─── What a lookup's answer means ────────────────────────────────────────────

export type FindClass = 'sure' | 'pick' | 'no_match' | 'unmatchable' | 'error'

/**
 * Sure = the function found the entry by the game's own file, nothing marks
 * it as the wrong thing (a hack, a beta, a demo, not a game), and the game is
 * not already matched to ANOTHER entry (`current`): the run never replaces a
 * match by itself. A hash is the surest proof of the file, but says nothing of
 * the console: it counts on the game's own system only (a verified name was
 * checked against it by the function). Everything else that was found waits for the owner.
 */
export function classifyFind(r: FindResult, current: string | null = null): FindClass {
  if (r.outcome === 'no_match' || r.outcome === 'unmatchable' || r.outcome === 'error') return r.outcome
  const c = r.candidate
  if (!c || !/^\d{1,10}$/.test(String(c.jeu_id ?? ''))) return 'error'
  const ownSystem = r.system?.id != null && c.system?.id === r.system.id
  const byFile = c.matched_by.some(b => SURE_BASES.includes(b) && (b !== 'hash' || ownSystem))
  const flagged = c.flags.some(f => f !== 'best dump')
  return byFile && !flagged && !replacesMatch(r, current) ? 'sure' : 'pick'
}

/** Would saving this answer swap the game's present match for another entry? */
const replacesMatch = (r: FindResult, current: string | null) => !!current && !!r.candidate && current !== String(r.candidate.jeu_id)

// ─── The queue ───────────────────────────────────────────────────────────────

/** What one save needs — exactly what "Save N ticked" sends. */
export interface QueueItem {
  game_id: string
  jeu_id: string
  system: number | null
  rom_filename: string | null
  matched_by: MatchBasis[]
}

/** A found entry waiting for the owner: the item plus what the row shows. Small on purpose — it is kept on the device. */
export interface QueuePick extends QueueItem {
  title: string
  system_name: string | null
  /** The entry's own console (green when it is the game's). */
  candidate_system: number | null
  year: number | null
  flags: string[]
  cover: { type: string; token: string; ep: MediaEndpoint } | null
  sig: string | null
  exp: number | null
  /** The game is matched to another entry now: accepting replaces that match. */
  replaces: boolean
  /** The owner tapped Accept; it is saved with the next save call. */
  accepted?: boolean
}

export type MissWhy = 'no_match' | 'unmatchable' | 'rejected'
export interface QueueMiss { id: string; why: MissWhy; reason?: string }

export interface QueueFail {
  id: string
  step: 'find' | 'save'
  reason: string
  /** A save call that never answered: the entry it sent and when — the library says whether it landed. */
  unknown?: { jeu_id: string; at: number }
}

export interface QueueSending { item: QueueItem; pick: QueuePick | null; at: number }

export type QueueStatus = 'running' | 'paused' | 'stopped' | 'done'
/**
 * Why a run is not running. `away` is the pause the run takes by itself —
 * Games left, the app in the background, One game open — and ends by itself;
 * `left` is what a reload or a restart of the app leaves behind, and like
 * every other reason it waits for a tap on Resume. `allowance` (the day's
 * requests or misses) and `refused` (closed, the login, this app's name) are
 * ScreenScraper's no: nothing at all is sent before Resume (`isHeld`).
 */
export type StopReason = 'owner' | 'away' | 'left' | 'allowance' | 'refused' | 'storage' | 'error'

export interface ScrapeQueue {
  v: 1
  /** One run id for every save of the run — its Undo. */
  runId: string
  filter: BatchFilter
  system: string
  startedAt: number
  total: number
  /** Not looked up yet, in order. */
  pending: string[]
  /** Found by file, not saved yet. */
  sure: QueueItem[]
  picks: QueuePick[]
  savedIds: string[]
  misses: QueueMiss[]
  failed: QueueFail[]
  /** Left the run without an answer: gone from the library, or no longer in the run's filter. */
  skipped: number
  /** Saved by the owner from One game while the run had them waiting — saved, though not by the run. */
  savedByHand: number
  /**
   * Saves a call was cut off from (the app went to the background, the page
   * closed): neither failed nor sent again. The library settles them; the
   * rest wait for the owner's "Check again".
   */
  limbo: QueueSending[]
  /** Saved by the run, then undone. */
  undone: number
  status: QueueStatus
  reason: StopReason | null
  message: string | null
  remainingToday: number | null
  /** The owner resumed past the storage warning: saves go on with pictures shown online. */
  storageOk: boolean
  /** Written before a save call leaves, cleared by its answer: after a reload these are the saves nobody heard back from. */
  sending: QueueSending[]
  /** The call in flight (never kept on the device). `away`: the run paused itself while it was out — if the system
   *  cuts it off, that is part of the pause, not an error (also when the owner is back before it fails). */
  step: { kind: 'find' | 'save'; ids: string[]; away?: boolean } | null
}

export function startQueue(ids: readonly string[], o: { runId: string; filter: BatchFilter; system: string; now: number }): ScrapeQueue {
  return {
    v: 1, runId: o.runId, filter: o.filter, system: o.system, startedAt: o.now, total: ids.length,
    pending: [...ids], sure: [], picks: [], savedIds: [], misses: [], failed: [], skipped: 0, savedByHand: 0, limbo: [], undone: 0,
    status: 'running', reason: null, message: null, remainingToday: null, storageOk: false, sending: [], step: null,
  }
}

export type QueueStep =
  | { kind: 'find'; ids: string[] }
  | { kind: 'save'; items: QueueSending[] }
  | { kind: 'done' }

/**
 * The next call, one at a time. Running: save what is ready (the sure ones,
 * then accepted picks, at most 5), else look up the next 10, else the run is
 * done. Not running: only a pick the owner accepted is saved — a pause starts
 * nothing by itself — and not even that while ScreenScraper refuses.
 */
export function nextStep(q: ScrapeQueue, now = 0): QueueStep | null {
  if (q.step || isHeld(q)) return null
  const accepted = q.picks.filter(p => p.accepted).map(p => ({ item: itemOf(p), pick: p, at: now }))
  if (q.status !== 'running') return accepted.length ? { kind: 'save', items: accepted.slice(0, APPLY_CHUNK) } : null
  const ready = [...q.sure.map(item => ({ item, pick: null, at: now })), ...accepted].slice(0, APPLY_CHUNK)
  if (ready.length) return { kind: 'save', items: ready }
  if (q.pending.length) return { kind: 'find', ids: q.pending.slice(0, FIND_CHUNK) }
  return { kind: 'done' }
}

const itemOf = (p: QueueItem): QueueItem =>
  ({ game_id: p.game_id, jeu_id: p.jeu_id, system: p.system, rom_filename: p.rom_filename, matched_by: p.matched_by })

/** The body of one save call. */
export const batchItems = (items: readonly QueueSending[]): BatchItem[] => items.map(s => ({ ...s.item }))

/** Marks a call as in flight; a save's games move to `sending` first (what a reload must not send again). */
export function beginStep(q: ScrapeQueue, step: Exclude<QueueStep, { kind: 'done' }>): ScrapeQueue {
  if (step.kind === 'find') return { ...q, step: { kind: 'find', ids: [...step.ids] } }
  const ids = new Set(step.items.map(s => s.item.game_id))
  return {
    ...q,
    sure: q.sure.filter(i => !ids.has(i.game_id)),
    picks: q.picks.filter(p => !ids.has(p.game_id)),
    sending: [...q.sending, ...step.items],
    step: { kind: 'save', ids: [...ids] },
  }
}

const stop = (q: ScrapeQueue, reason: StopReason, message: string | null): ScrapeQueue =>
  ({ ...q, status: 'stopped', reason, message })

/** ScreenScraper said no: an accepted pick keeps its Accept, and is saved on Resume. */
export const isHeld = (q: Pick<ScrapeQueue, 'status' | 'reason'>): boolean =>
  q.status === 'stopped' && (q.reason === 'allowance' || q.reason === 'refused')

/** The function's `stopped`, checked like anything from outside; null = ScreenScraper refused nothing. */
export function readStopped(raw: unknown): SsStopped | null {
  if (!isRec(raw) || !isStopKind(raw.kind)) return null
  return { kind: raw.kind, message: clip(raw.message) || 'ScreenScraper refused the request' }
}

/**
 * ScreenScraper refused (the day's allowance, closed, the login, this app's
 * name): the run stops at once with its words, also one that had paused
 * itself — what waits, an accepted pick too, stays in its place for Resume.
 */
const refusedBy = (q: ScrapeQueue, s: SsStopped): ScrapeQueue =>
  stop(q, s.kind === 'quota' || s.kind === 'ko_quota' ? 'allowance' : 'refused', s.message)

/** A slim copy of a found entry for the pick list (no media list, no record). */
export function slimPick(r: FindResult, regions: readonly string[], current: string | null = null): QueuePick | null {
  const c = r.candidate
  if (!c) return null
  const entry = pickMediaEntry(c.media ?? [], 'box-2D', [...regions])
    ?? pickMediaEntry(c.media ?? [], 'box-3D', [...regions])
    ?? pickMediaEntry(c.media ?? [], 'ss', [...regions])
  const year = Number(c.values?.release_year)
  return {
    game_id: r.game_id, jeu_id: String(c.jeu_id), system: r.system?.id ?? null, rom_filename: r.rom_filename ?? null,
    matched_by: [...c.matched_by],
    title: String(c.values?.title ?? `#${c.jeu_id}`).slice(0, 200),
    system_name: c.system?.name ?? null, candidate_system: c.system?.id ?? null,
    year: Number.isFinite(year) && year > 0 ? year : null,
    flags: (c.flags ?? []).slice(0, 8),
    cover: entry ? { type: entry.type, token: entry.token, ep: entry.ep } : null,
    sig: c.media_sig ?? null, exp: c.media_exp ?? null,
    replaces: replacesMatch(r, current),
  }
}

/** What the pick's cover needs from a candidate, rebuilt from the slim copy. */
export function pickCoverRef(p: QueuePick): { candidate: Pick<SsCandidate, 'jeu_id' | 'system' | 'media_sig' | 'media_exp'>; entry: SsMediaEntry | null } {
  return {
    candidate: { jeu_id: p.jeu_id, system: { id: p.candidate_system, name: p.system_name }, media_sig: p.sig, media_exp: p.exp },
    entry: p.cover ? { ...p.cover, region: null, support: null, format: null, size: null, crc: null, md5: null, sha1: null } : null,
  }
}

/**
 * Files lookup answers into the run — only for games still waiting to be
 * looked up. `matched` says which entry each game is matched to today.
 */
export function absorbFinds(q: ScrapeQueue, results: readonly FindResult[], regions: readonly string[], matched: ReadonlyMap<string, string> = new Map()): ScrapeQueue {
  const waiting = new Set(q.pending)
  const sure = [...q.sure], picks = [...q.picks], misses = [...q.misses], failed = [...q.failed]
  const taken = new Set<string>()
  for (const r of results) {
    if (!waiting.has(r.game_id) || taken.has(r.game_id)) continue
    taken.add(r.game_id)
    const current = matched.get(r.game_id) ?? null
    const kind = classifyFind(r, current)
    const pick = kind === 'sure' || kind === 'pick' ? slimPick(r, regions, current) : null
    if (kind === 'sure' && pick) sure.push(itemOf(pick))
    else if (kind === 'pick' && pick) picks.push(pick)
    else if (kind === 'no_match') misses.push({ id: r.game_id, why: 'no_match' })
    else if (kind === 'unmatchable') misses.push({ id: r.game_id, why: 'unmatchable', reason: clip(r.reason) || 'nothing to search with' })
    else failed.push({ id: r.game_id, step: 'find', reason: clip(r.reason) || 'ScreenScraper did not answer for this game' })
  }
  return { ...q, pending: q.pending.filter(id => !taken.has(id)), sure, picks, misses, failed }
}

const clip = (s: unknown) => (typeof s === 'string' ? s.trim().slice(0, 240) : '')

export interface FindAnswer { status: 'ok' | 'quota_exhausted'; results?: FindResult[]; remaining_today?: number | null; message?: string; stopped?: unknown }

/**
 * A lookup call answered. At the allowance floor nothing was looked up: the
 * games stay where they were and the run stops for the day. The same when
 * ScreenScraper refused part-way: the games it answered for are filed, the
 * ones that `waiting` stay waiting. A game the answer does not mention is no
 * longer in the library. A round in which no game got an answer stops the
 * run — the next one would fail the same way.
 */
export function findAnswered(q: ScrapeQueue, ids: readonly string[], r: FindAnswer, regions: readonly string[], matched: ReadonlyMap<string, string> = new Map()): ScrapeQueue {
  const base = { ...q, step: null, remainingToday: typeof r.remaining_today === 'number' ? r.remaining_today : q.remainingToday }
  if (r.status === 'quota_exhausted') return stop(base, 'allowance', clip(r.message) || null)
  const all = (r.results ?? []).filter(x => ids.includes(x.game_id))
  const results = all.filter(x => x.waiting !== true)
  let next = absorbFinds(base, results, regions, matched)
  const answered = new Set(all.map(x => x.game_id))
  const gone = ids.filter(id => !answered.has(id) && next.pending.includes(id))
  if (gone.length) next = { ...next, pending: next.pending.filter(id => !gone.includes(id)), skipped: next.skipped + gone.length }
  const stopped = readStopped(r.stopped)
  if (stopped) return refusedBy(next, stopped)
  const errors = all.filter(x => x.waiting === true || classifyFind(x) === 'error')
  if (all.length && errors.length === all.length && next.status === 'running') {
    return stop(next, 'error', clip(errors[0].reason) || 'ScreenScraper did not answer')
  }
  return next
}

/**
 * The lookup call itself failed: nothing was read, so nothing moves — the
 * games are looked up on Resume. A run already paused stays paused: a call
 * the browser cut off because the page was left is not an error to report.
 */
export function findFailed(q: ScrapeQueue, message: string): ScrapeQueue {
  const next = { ...q, step: null }
  return q.status === 'running' && !q.step?.away ? stop(next, 'error', clip(message) || 'The lookup did not answer') : next
}

/** Did a save leave a picture online because the storage budget is full? */
export const hitBudget = (r: ApplyResult) => (r.media ?? []).some(m => typeof m.reason === 'string' && m.reason.includes(BUDGET_REASON))

export interface SaveAnswer { results: ApplyResult[]; not_started?: string[]; remaining_today?: number | null; stopped?: unknown }

/**
 * A save call answered. Saved games are counted; a game the function did not
 * reach before its deadline, or that `waiting` because ScreenScraper refused
 * (nothing was written), goes back where it came from; any other answer is a
 * failure with its reason. A game the answer does not mention at all is a
 * failure too, never a silent retry.
 */
export function saveAnswered(q: ScrapeQueue, r: SaveAnswer): ScrapeQueue {
  const byId = new Map((r.results ?? []).map(x => [x.game_id, x]))
  const later = new Set([...(r.not_started ?? []), ...(r.results ?? []).filter(x => x.waiting === true).map(x => x.game_id)])
  const savedIds = [...q.savedIds], failed = [...q.failed]
  const backSure: QueueItem[] = [], backPicks: QueuePick[] = []
  let full = false
  for (const s of q.sending) {
    const id = s.item.game_id
    const res = byId.get(id)
    if (res?.outcome === 'applied') { savedIds.push(id); if (hitBudget(res)) full = true }
    else if (later.has(id)) { if (s.pick) backPicks.push({ ...s.pick, accepted: true }); else backSure.push(s.item) }
    else if (res) failed.push({ id, step: 'save', reason: clip(res.reason) || (res.outcome === 'stale' ? 'ScreenScraper answered with another entry' : res.outcome === 'no_match' ? 'the entry is gone from ScreenScraper' : 'not saved') })
    else failed.push({ id, step: 'save', reason: 'the save did not answer for this game' })
  }
  const next: ScrapeQueue = {
    ...q, savedIds, failed, sure: [...backSure, ...q.sure], picks: [...backPicks, ...q.picks], sending: [], step: null,
    remainingToday: typeof r.remaining_today === 'number' ? r.remaining_today : q.remainingToday,
  }
  const stopped = readStopped(r.stopped)
  if (stopped) return refusedBy(next, stopped)
  return full && !q.storageOk && q.status === 'running' ? stop(next, 'storage', null) : next
}

/** The function refused the save at the allowance floor: nothing was started, and every game goes back as it was — a pick with its Accept. */
export function saveRefused(q: ScrapeQueue, message: string): ScrapeQueue {
  const backSure = q.sending.filter(s => !s.pick).map(s => s.item)
  const backPicks = q.sending.filter(s => s.pick).map(s => ({ ...s.pick!, accepted: true }))
  return stop({ ...q, sure: [...backSure, ...q.sure], picks: [...backPicks, ...q.picks], sending: [], step: null }, 'allowance', clip(message) || null)
}

/**
 * The save call broke off without an answer: each of its games may or may not
 * be saved, and the run never sends them again by itself. While the owner is
 * watching it is an error: the run stops and they stand as failed with what
 * was sent. A run already paused — the app went to the background and the
 * system cut the call — stays paused, with nothing failed: the games wait in
 * `limbo`. Either way the library settles them (`reconcileSaves`).
 */
export function saveFailed(q: ScrapeQueue, message: string): ScrapeQueue {
  if (q.status !== 'running' || q.step?.away) return { ...q, limbo: [...q.limbo, ...q.sending], sending: [], step: null }
  const reason = clip(message) || 'The save did not answer'
  const failed = [...q.failed, ...q.sending.map(s => ({ id: s.item.game_id, step: 'save' as const, reason, unknown: { jeu_id: s.item.jeu_id, at: s.at } }))]
  return stop({ ...q, failed, sending: [], step: null }, 'error', reason)
}

/** Clocks differ between the device and the server; a save this much "before" its call still counts as that call's. */
const CLOCK_SKEW_MS = 10 * 60_000

/** Which entry each game is matched to today (unmatched games are left out). */
export function currentMatches(games: readonly TgGame[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const g of games) { const id = scrapedId(g); if (id) out.set(g.id, String(id)) }
  return out
}

/** A save nobody heard back from did land when the library shows the game on that entry, saved since the call. */
export function reconcileSaves(q: ScrapeQueue, games: readonly TgGame[]): ScrapeQueue {
  if (!q.limbo.length && !q.failed.some(f => f.unknown)) return q
  const byId = new Map(games.map(g => [g.id, g]))
  const landedAs = (id: string, sent: { jeu_id: string; at: number }) => {
    const g = byId.get(id)
    const at = g?.ss_scraped_at ? Date.parse(g.ss_scraped_at) : NaN
    return !!g && scrapedId(g) === sent.jeu_id && Number.isFinite(at) && at >= sent.at - CLOCK_SKEW_MS
  }
  const failed = q.failed.filter(f => f.unknown && landedAs(f.id, f.unknown)).map(f => f.id)
  const limbo = q.limbo.filter(s => landedAs(s.item.game_id, { jeu_id: s.item.jeu_id, at: s.at })).map(s => s.item.game_id)
  if (!failed.length && !limbo.length) return q
  return {
    ...q, failed: q.failed.filter(f => !failed.includes(f.id)), limbo: q.limbo.filter(s => !limbo.includes(s.item.game_id)),
    savedIds: [...q.savedIds, ...failed, ...limbo],
  }
}

/** The owner's "Check again" for saves that were cut off and the library does not show: looked up afresh, first. */
export function recheckLimbo(q: ScrapeQueue): ScrapeQueue {
  if (!q.limbo.length) return q
  const ids = q.limbo.map(s => s.item.game_id)
  return { ...q, limbo: [], pending: [...ids, ...q.pending.filter(id => !ids.includes(id))], status: 'running', reason: null, message: null }
}

/**
 * Before a lookup: a game that left the library, no longer belongs to the
 * run's filter (scraped by hand meanwhile) or was saved by hand in this
 * session is dropped, not looked up.
 */
export function dropUnwanted(q: ScrapeQueue, ids: readonly string[], games: readonly TgGame[], savedByHand: ReadonlySet<string>): { queue: ScrapeQueue; ids: string[] } {
  const byId = new Map(games.map(g => [g.id, g]))
  const keep = ids.filter(id => { const g = byId.get(id); return !!g && !savedByHand.has(id) && batchMatches(g, q.filter) })
  if (keep.length === ids.length) return { queue: q, ids: keep }
  const drop = new Set(ids.filter(id => !keep.includes(id)))
  return { queue: { ...q, pending: q.pending.filter(id => !drop.has(id)), skipped: q.skipped + drop.size }, ids: keep }
}

/**
 * When the library changes, and before every save: games that are gone leave
 * the run, and a game scraped since the run began — by hand, from One game —
 * is no longer the run's to save: neither a waiting pick nor a sure match
 * found before the owner chose another entry. `byHand` are saves made by hand
 * the library may not show yet. Those count as saved (by the owner). Returns
 * the same object when nothing changed.
 */
export function pruneQueue(q: ScrapeQueue, games: readonly TgGame[], byHand: ReadonlySet<string> = new Set()): ScrapeQueue {
  if (q.step) return q
  const byId = new Map(games.map(g => [g.id, g]))
  const settled = (id: string) => { const at = Date.parse(byId.get(id)?.ss_scraped_at ?? ''); return byHand.has(id) || (Number.isFinite(at) && at > q.startedAt) }
  const pending = q.pending.filter(id => byId.has(id))
  const here = <T extends QueueItem>(list: T[]) => list.filter(i => byId.has(i.game_id))
  const sureHere = here(q.sure), picksHere = here(q.picks)
  const sure = sureHere.filter(i => !settled(i.game_id)), picks = picksHere.filter(p => !settled(p.game_id))
  const gone = (q.pending.length - pending.length) + (q.sure.length - sureHere.length) + (q.picks.length - picksHere.length)
  const hand = (sureHere.length - sure.length) + (picksHere.length - picks.length)
  return gone || hand ? { ...q, pending, sure, picks, skipped: q.skipped + gone, savedByHand: q.savedByHand + hand } : q
}

// ─── The owner's buttons ─────────────────────────────────────────────────────

/** `away` (with why, for the card) is the run's own pause; `owner` is a press on Pause, which wins over it. */
export function pauseQueue(q: ScrapeQueue, reason: 'owner' | 'away', message: string | null = null): ScrapeQueue {
  if (q.status === 'running') return { ...q, status: 'paused', reason, message, step: q.step && reason === 'away' ? { ...q.step, away: true } : q.step }
  return reason === 'owner' && q.status === 'paused' && q.reason === 'away' ? { ...q, reason: 'owner', message: null } : q
}

/** The run paused itself and may go on by itself: back on Games, the app visible again, One game closed. */
export const canContinue = (q: ScrapeQueue) => q.status === 'paused' && q.reason === 'away'

/** Resume from the same place. Past the storage warning the run goes on with pictures online. */
export function resumeQueue(q: ScrapeQueue): ScrapeQueue {
  if (q.status === 'running') return q
  return { ...q, status: 'running', reason: null, message: null, storageOk: q.storageOk || q.reason === 'storage' }
}

export const finishQueue = (q: ScrapeQueue): ScrapeQueue => ({ ...q, status: 'done', reason: null, message: null })

export function acceptPick(q: ScrapeQueue, gameId: string): ScrapeQueue {
  return q.picks.some(p => p.game_id === gameId && !p.accepted)
    ? { ...q, picks: q.picks.map(p => (p.game_id === gameId ? { ...p, accepted: true } : p)) }
    : q
}

/** "None of these": out of the list, counted with the games without a match. */
export function rejectPick(q: ScrapeQueue, gameId: string): ScrapeQueue {
  if (!q.picks.some(p => p.game_id === gameId)) return q
  return { ...q, picks: q.picks.filter(p => p.game_id !== gameId), misses: [...q.misses, { id: gameId, why: 'rejected' }] }
}

/** Undo of "None of these": the pick is a question again. */
export function restorePick(q: ScrapeQueue, pick: QueuePick): ScrapeQueue {
  if (!q.misses.some(m => m.id === pick.game_id && m.why === 'rejected')) return q
  return { ...q, misses: q.misses.filter(m => !(m.id === pick.game_id && m.why === 'rejected')), picks: [{ ...pick, accepted: false }, ...q.picks] }
}

/** The owner asks again for the failed games: they are looked up afresh, first. */
export function retryFailed(q: ScrapeQueue): ScrapeQueue {
  if (!q.failed.length) return q
  const ids = [...new Set(q.failed.map(f => f.id))]
  return { ...q, failed: [], pending: [...ids, ...q.pending.filter(id => !ids.includes(id))], status: 'running', reason: null, message: null }
}

export function afterUndo(q: ScrapeQueue, revertedIds: readonly string[]): ScrapeQueue {
  const back = new Set(revertedIds)
  const savedIds = q.savedIds.filter(id => !back.has(id))
  return { ...q, savedIds, undone: q.undone + (q.savedIds.length - savedIds.length) }
}

/** The "None of these" list with one more id, newest last, never unbounded. */
export const withRejected = (list: readonly string[], id: string): string[] =>
  [...list.filter(x => x !== id), id].slice(-REJECTED_MAX)

// ─── What the card says ──────────────────────────────────────────────────────

export interface QueueCounters {
  total: number
  /** Looked up and settled one way or another. */
  done: number
  /** Saved by the run or, meanwhile, by the owner. */
  saved: number
  /** Saved by the run: what its Undo puts back. */
  undoable: number
  /** Waiting for the owner's pick. */
  waiting: number
  noMatch: number
  failed: number
  skipped: number
  /** Saves a call was cut off from, not shown by the library yet. */
  unconfirmed: number
  /** Not settled yet: not looked up, found but not saved, or being saved. */
  left: number
}

export function queueCounters(q: ScrapeQueue): QueueCounters {
  const waiting = q.picks.filter(p => !p.accepted).length
  const saved = q.savedIds.length + q.savedByHand
  const done = saved + waiting + q.misses.length + q.failed.length + q.skipped + q.undone
  return {
    total: q.total, done, saved, undoable: q.savedIds.length, waiting, noMatch: q.misses.length, failed: q.failed.length,
    skipped: q.skipped + q.undone, unconfirmed: q.limbo.length, left: Math.max(0, q.total - done),
  }
}

/** Every game of the run is in exactly one place. */
export function queueAccounted(q: ScrapeQueue): number {
  return q.pending.length + q.sure.length + q.picks.length + q.sending.length + q.limbo.length + q.savedIds.length + q.savedByHand
    + q.misses.length + q.failed.length + q.skipped + q.undone
}

/** The run on the Fix tab: "86/214" while it runs (`short`, for a phone's narrow tab: "40%"), the same with a paused mark otherwise; a finished run shows the picks that wait. */
export function queueBadge(q: ScrapeQueue | null): { text: string; short: string; label: string; paused: boolean } | null {
  if (!q) return null
  const c = queueCounters(q)
  if (q.status === 'done') return c.waiting ? { text: String(c.waiting), short: String(c.waiting), label: `Fix all finished — ${c.waiting} wait for your pick`, paused: false } : null
  const at = `${c.done}/${c.total}`, part = `${Math.floor((c.done / Math.max(1, c.total)) * 100)}%`
  return q.status === 'running'
    ? { text: at, short: part, label: `Fix all is running: ${c.done} of ${c.total}`, paused: false }
    : { text: `‖ ${at}`, short: `‖ ${part}`, label: `Fix all is paused at ${c.done} of ${c.total}`, paused: true }
}

/** A finished run says what is left for the owner to do. */
function finishedLine(q: ScrapeQueue): string {
  const waiting = q.picks.filter(p => !p.accepted).length
  const parts = [
    waiting ? `${waiting} ${waiting === 1 ? 'waits' : 'wait'} for your pick` : null,
    q.failed.length ? `${q.failed.length} failed` : null,
    q.limbo.length ? `${q.limbo.length} not confirmed` : null,
  ].filter(Boolean)
  return parts.length ? `Finished — ${parts.join(', ')}.` : 'Finished.'
}

/** Why the run is not running, in the owner's words. */
export function stopLine(q: ScrapeQueue): string | null {
  if (q.status === 'running') return null
  if (q.status === 'done') return finishedLine(q)
  // Paused on the very last call: there is nothing left to resume.
  if (q.status === 'paused' && !q.pending.length && !q.sure.length && !q.sending.length && !q.picks.some(p => p.accepted)) return finishedLine(q)
  if (q.reason === 'away') return q.message ?? 'Paused while you are away — it goes on when you are back.'
  if (q.reason === 'left') return 'Paused: the app was closed or reloaded.'
  if (q.reason === 'allowance') return 'Today’s ScreenScraper allowance is used — continue tomorrow.'
  if (q.reason === 'storage') return 'The storage budget is full — new pictures are shown online only. Free space under “What to save”, or resume without copies.'
  if (q.reason === 'error' || q.reason === 'refused') return `Stopped: ${q.message ?? 'something went wrong'}`
  return 'Paused.'
}

/** Why the run pauses itself, as the card says it. */
export const AWAY = {
  games: 'Paused while you are away from Games — it goes on when you are back.',
  hidden: 'Paused while the app is in the background — it goes on when you are back.',
  oneGame: 'Paused while you scrape one game — it goes on when you leave that.',
} as const

export const MISS_LABEL: Record<MissWhy, string> = {
  no_match: 'ScreenScraper does not know this game',
  unmatchable: 'Cannot be looked up',
  rejected: 'You answered “None of these”',
}

/** What the call in flight is about: its verb, its first game and how many more go with it. */
export function stepNow(q: ScrapeQueue, title: (id: string) => string): { verb: 'Looking up' | 'Saving'; first: string; more: number } | null {
  if (!q.step?.ids.length) return null
  return { verb: q.step.kind === 'find' ? 'Looking up' : 'Saving', first: title(q.step.ids[0]), more: q.step.ids.length - 1 }
}

export type QueueTone = 'success' | 'warn' | 'neutral' | 'danger' | 'info'

/** The run's state in one word. A paused run whose last call is still out is "Pausing". */
export function runState(q: ScrapeQueue): { label: string; tone: QueueTone } {
  if (q.status === 'running') return { label: 'Running', tone: 'info' }
  if (q.status === 'done') return { label: 'Finished', tone: 'success' }
  if (q.step) return { label: 'Pausing', tone: 'neutral' }
  if (q.status === 'paused') return { label: 'Paused', tone: 'neutral' }
  return { label: 'Stopped', tone: q.reason === 'allowance' || q.reason === 'storage' ? 'warn' : 'danger' }
}

/** The bar's parts, in the order of the figures under it; together they are the part that is done. */
export function runParts(c: QueueCounters): { key: string; label: string; n: number; tone: QueueTone; always: boolean }[] {
  return [
    { key: 'saved', label: 'Saved', n: c.saved, tone: 'success', always: true },
    { key: 'waiting', label: 'Waiting for your pick', n: c.waiting, tone: 'warn', always: true },
    { key: 'noMatch', label: 'Not found', n: c.noMatch, tone: 'neutral', always: true },
    { key: 'failed', label: 'Failed', n: c.failed, tone: 'danger', always: false },
    { key: 'skipped', label: 'Skipped', n: c.skipped, tone: 'neutral', always: false },
  ]
}

// ─── What is kept on the device ──────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const JEU = /^\d{1,10}$/
const BASES: readonly string[] = ['hash', 'filename', 'filename_guess', 'serial', 'id', 'previous', 'name']
const FILTERS: readonly string[] = ['todo', 'no_cover', 'no_desc', 'old', 'all']
const EPS: readonly string[] = ['img', 'video', 'manual']

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const idList = (v: unknown, max: number): string[] | null =>
  (Array.isArray(v) && v.length <= max && v.every(x => typeof x === 'string' && UUID.test(x)) ? [...new Set(v as string[])] : null)
const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000 ? v : null)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null)

function readItem(v: unknown): QueueItem | null {
  if (!isRec(v) || typeof v.game_id !== 'string' || !UUID.test(v.game_id) || typeof v.jeu_id !== 'string' || !JEU.test(v.jeu_id)) return null
  if (!Array.isArray(v.matched_by) || !v.matched_by.every(b => BASES.includes(b as string))) return null
  return {
    game_id: v.game_id, jeu_id: v.jeu_id,
    system: typeof v.system === 'number' && Number.isInteger(v.system) ? v.system : null,
    rom_filename: text(v.rom_filename, 400),
    matched_by: v.matched_by as MatchBasis[],
  }
}

function readPick(v: unknown): QueuePick | null {
  const item = readItem(v)
  if (!item || !isRec(v)) return null
  const c = v.cover
  const cover = isRec(c) && typeof c.type === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(c.type) && typeof c.token === 'string' && MEDIA_TOKEN.test(c.token) && EPS.includes(c.ep as string)
    ? { type: c.type, token: c.token, ep: c.ep as MediaEndpoint } : null
  return {
    ...item,
    title: text(v.title, 200) ?? `#${item.jeu_id}`,
    system_name: text(v.system_name, 120),
    candidate_system: typeof v.candidate_system === 'number' && Number.isInteger(v.candidate_system) ? v.candidate_system : null,
    year: typeof v.year === 'number' && Number.isInteger(v.year) && v.year > 1900 && v.year < 2200 ? v.year : null,
    flags: Array.isArray(v.flags) ? v.flags.filter((f): f is string => typeof f === 'string').map(f => f.slice(0, 40)).slice(0, 8) : [],
    cover,
    sig: typeof v.sig === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(v.sig) ? v.sig : null,
    exp: typeof v.exp === 'number' && Number.isFinite(v.exp) ? v.exp : null,
    replaces: v.replaces === true,
    accepted: v.accepted === true,
  }
}

/** What goes to the device: everything but the call in flight. */
export function queueToKeep(q: ScrapeQueue | null): ScrapeQueue | null {
  return q ? { ...q, step: null } : null
}

/**
 * Reads a kept queue back — it is input like anything else on the device, so
 * every field is checked and a queue that does not add up is dropped. A run
 * that was running, or had paused itself, comes back paused for good (`left`:
 * a reload or restart waits for a tap on Resume); an accepted pick waits for
 * a new tap, unless the run is held by a refusal — then it sends nothing
 * before Resume anyway, and the Accept is kept; a save that was in flight is neither failed nor sent again — it
 * waits in `limbo` for the library to settle it.
 */
export function restoreQueue(raw: unknown): ScrapeQueue | null {
  if (!isRec(raw) || raw.v !== 1) return null
  if (typeof raw.runId !== 'string' || !UUID.test(raw.runId) || !FILTERS.includes(raw.filter as string)) return null
  const pending = idList(raw.pending, 20_000), savedIds = idList(raw.savedIds, 20_000)
  const total = count(raw.total), skipped = count(raw.skipped), undone = count(raw.undone), savedByHand = count(raw.savedByHand)
  if (!pending || !savedIds || total == null || skipped == null || undone == null || savedByHand == null) return null
  if (![raw.sure, raw.picks, raw.misses, raw.failed, raw.sending, raw.limbo].every(Array.isArray)) return null
  const sure = (raw.sure as unknown[]).map(readItem)
  const picks = (raw.picks as unknown[]).map(readPick)
  const sending = [...(raw.sending as unknown[]), ...(raw.limbo as unknown[])].map(s => (isRec(s) ? { item: readItem(s.item), at: typeof s.at === 'number' ? s.at : 0 } : null))
  const misses = (raw.misses as unknown[]).map(m => (isRec(m) && typeof m.id === 'string' && UUID.test(m.id) && (m.why === 'no_match' || m.why === 'unmatchable' || m.why === 'rejected')
    ? { id: m.id, why: m.why as MissWhy, ...(text(m.reason, 240) ? { reason: text(m.reason, 240)! } : {}) } : null))
  const failed = (raw.failed as unknown[]).map((f): QueueFail | null => {
    if (!isRec(f) || typeof f.id !== 'string' || !UUID.test(f.id) || (f.step !== 'find' && f.step !== 'save')) return null
    const u = f.unknown
    const unknown = isRec(u) && typeof u.jeu_id === 'string' && JEU.test(u.jeu_id) && typeof u.at === 'number' ? { jeu_id: u.jeu_id, at: u.at } : undefined
    return { id: f.id, step: f.step, reason: text(f.reason, 240) ?? 'failed', ...(unknown ? { unknown } : {}) }
  })
  if ([...sure, ...picks, ...sending, ...misses, ...failed].some(x => x === null) || sending.some(s => !s?.item)) return null
  const limbo: QueueSending[] = sending.map(s => ({ item: s!.item!, pick: null, at: s!.at }))
  const status: QueueStatus = raw.status === 'done' ? 'done' : raw.status === 'stopped' ? 'stopped' : 'paused'
  const reasons: readonly string[] = ['owner', 'left', 'allowance', 'refused', 'storage', 'error']
  const reason = raw.status === 'running' ? 'left' : status === 'done' ? null : reasons.includes(raw.reason as string) ? raw.reason as StopReason : 'left'
  const held = isHeld({ status, reason })
  const q: ScrapeQueue = {
    v: 1, runId: raw.runId, filter: raw.filter as BatchFilter, system: text(raw.system, 60) ?? '',
    startedAt: typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? raw.startedAt : 0,
    total, pending, sure: sure as QueueItem[], picks: (picks as QueuePick[]).map(p => ({ ...p, accepted: held && p.accepted === true })), savedIds,
    misses: misses as QueueMiss[], failed: failed as QueueFail[], skipped, savedByHand, limbo, undone,
    status, reason,
    message: raw.status === 'stopped' ? text(raw.message, 240) : null, remainingToday: count(raw.remainingToday), storageOk: raw.storageOk === true, sending: [], step: null,
  }
  // A game in two places, or a total that does not add up, is not a queue to resume.
  const all = [...q.pending, ...q.sure.map(i => i.game_id), ...q.picks.map(p => p.game_id), ...q.limbo.map(s => s.item.game_id), ...q.savedIds, ...q.misses.map(m => m.id), ...q.failed.map(f => f.id)]
  if (new Set(all).size !== all.length || queueAccounted(q) !== q.total) return null
  return q
}

/** The kept "None of these" ids, checked. */
export function restoreRejected(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && UUID.test(x)))].slice(-REJECTED_MAX) : []
}

export interface KeptQueue { owner: string; queue: ScrapeQueue | null; rejected: string[] }

/**
 * What the device keeps, stamped with the account it belongs to. Signed out
 * (no owner) nothing is kept: a call that fails after sign-out, or the pause
 * of a closing page, must not put the last account's games back on the device.
 */
export function toKeep(owner: string | null, queue: ScrapeQueue | null, rejected: readonly string[]): KeptQueue | null {
  return owner ? { owner, queue: queueToKeep(queue), rejected: [...rejected] } : null
}

/** Reads the device's copy for the signed-in account; another account's copy (or anyone's when signed out) is nothing. */
export function fromKept(raw: unknown, owner: string | null): { queue: ScrapeQueue | null; rejected: string[] } {
  if (!owner || !isRec(raw) || raw.owner !== owner) return { queue: null, rejected: [] }
  return { queue: restoreQueue(raw.queue), rejected: restoreRejected(raw.rejected) }
}
