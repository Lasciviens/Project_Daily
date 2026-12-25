import type { ApplyBatchAnswer, ApplyResult, FindResult, SearchResponse } from './ssApi'
import type { SsCandidate, SsStopped } from './ssTypes'

// `screenscraper-sync`'s answers, checked where they enter: an answer without its list (a half-deployed function, a
// proxy's empty body) is an error said in plain words, never a crash of the page and never "nothing found". Pure
// (scripts/verify-tg-scrape-model.cjs).

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Everything a result's row and its review read without asking. */
const isCandidate = (c: unknown): c is SsCandidate => isRec(c) && (typeof c.jeu_id === 'string' || typeof c.jeu_id === 'number')
  && isRec(c.values) && isRec(c.system) && [c.matched_by, c.flags, c.media, c.names, c.synopses].every(Array.isArray)

const unreadable = (what: string) => new Error(`ScreenScraper’s function answered ${what}. Nothing was saved — try again.`)

export function readSearchAnswer(raw: unknown): SearchResponse {
  if (!isRec(raw) || (!Array.isArray(raw.candidates) && !isRec(raw.stopped))) throw unreadable('without a list of results')
  const all = Array.isArray(raw.candidates) ? raw.candidates : []
  const candidates = all.filter(isCandidate)
  if (all.length && !candidates.length) throw unreadable('in a form the app does not know')
  return {
    ...(raw as unknown as SearchResponse), candidates, outcomes: Array.isArray(raw.outcomes) ? raw.outcomes : [],
    system: isRec(raw.system) ? raw.system as unknown as SearchResponse['system'] : null, remaining_today: typeof raw.remaining_today === 'number' ? raw.remaining_today : null,
  }
}

export interface FindBatchAnswer { status: 'ok' | 'quota_exhausted'; results?: FindResult[]; remaining_today?: number | null; message?: string; stopped?: SsStopped }

/** Without a list no game was decided: it must not read as ten games gone from the library. */
export function readFindAnswer(raw: unknown): FindBatchAnswer {
  if (!isRec(raw) || (raw.status !== 'quota_exhausted' && !Array.isArray(raw.results) && !isRec(raw.stopped))) throw unreadable('without a list of results')
  const list = Array.isArray(raw.results) ? raw.results.filter((r): r is FindResult => isRec(r) && typeof r.game_id === 'string') : []
  return {
    ...(raw as unknown as FindBatchAnswer),
    results: list.map(r => (r.outcome === 'match' && !isCandidate(r.candidate) ? { game_id: r.game_id, outcome: 'error' as const, reason: 'ScreenScraper’s answer for this game could not be read' } : r)),
  }
}

const savedMaybe = () => new Error('ScreenScraper’s function did not say what was saved. Look at the game before you save it again.')

export function readApplyBatchAnswer(raw: unknown): ApplyBatchAnswer {
  if (!isRec(raw) || (raw.status !== 'quota_exhausted' && !Array.isArray(raw.results))) throw savedMaybe()
  return { ...(raw as unknown as ApplyBatchAnswer), results: Array.isArray(raw.results) ? raw.results as ApplyResult[] : [] }
}

export function readApplyAnswer(raw: unknown): { status: 'ok' | 'quota_exhausted'; run_id: string; result: ApplyResult; message?: string } {
  if (!isRec(raw) || (raw.status !== 'quota_exhausted' && (!isRec(raw.result) || typeof raw.result.outcome !== 'string'))) throw savedMaybe()
  return raw as unknown as { status: 'ok'; run_id: string; result: ApplyResult }
}
