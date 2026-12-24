import { supabase } from '../../../integrations/supabase/client'
import type { GamePlatform, GameRecord } from '../types'

// Merges two retro copies of one game in ONE database transaction:
// `merge_games` (migration 131; 246 added its journal and `undo_game_merge`).
// The rules — and the preview the popup shows — live in
// test-game/tgMergeModel.ts; the function applies the same rules.

export interface MergeResult {
  kept: string
  removed: string
  moved_platforms: number
  took_screenscraper: boolean
  moved_scrape_record: boolean
  took_igdb: boolean
  /** The merge's journal row (246): what Undo takes back. Absent before 246. */
  journal_id?: string
}

/** Why an undo was refused (migration 246's header lists them). */
export type UndoRefusal = 'gone' | 'already_undone' | 'kept_gone' | 'removed_exists' | 'kept_changed' | 'variants_changed' | 'record_changed'
export type UndoAnswer =
  | { status: 'restored'; kept: string; removed: string; moved_platforms: number; relinked_tasks: number; reopened_plans?: number }
  | { status: 'refused'; reason: UndoRefusal; fields?: string[]; kept?: string; removed?: string }

/** A merge that can still be undone, as the browser may read it (never its snapshot). */
export interface MergeJournalRow {
  id: string
  run_id: string | null
  kept_id: string
  removed_id: string
  removed_title: string
  created_at: string
}

/** A copy as a merge reads it: the whole row with its variants. */
export type MergeCopy = Omit<GameRecord, 'platforms'> & { platforms: (GamePlatform & { esde_favorite?: boolean | null })[] }

const NOT_MIGRATED = 'Merging is not set up yet (migration 131 not applied)'
const NO_UNDO_YET = 'Merge with Undo is not set up yet (migration 246 not applied)'

/** PostgREST's "no such function" answers (before 131 / 246). */
function isMissingFunction(e: { code?: string; message?: string } | null): boolean {
  if (!e) return false
  return e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? '')
}
function isMissingTable(e: { code?: string; message?: string } | null): boolean {
  if (!e) return false
  return e.code === '42P01' || e.code === 'PGRST205' || /Could not find the table/i.test(e.message ?? '')
}

/** `runId`: the same id on every merge of one "Merge all" press (the journal groups them by it). */
export async function mergeGames(keepId: string, dropId: string, runId?: string): Promise<MergeResult> {
  const { data, error } = await supabase.rpc('merge_games', { keep_id: keepId, drop_id: dropId, ...(runId ? { run_id: runId } : {}) })
  if (error) throw isMissingFunction(error) ? new Error(runId ? NO_UNDO_YET : NOT_MIGRATED) : new Error(error.message.replace(/^merge_games:\s*/, ''))
  return data as MergeResult
}

/** Puts one merge back, or answers why not — a refusal is an answer, not an error (nothing was written). */
export async function undoGameMerge(journalId: string): Promise<UndoAnswer> {
  const { data, error } = await supabase.rpc('undo_game_merge', { p_journal: journalId })
  if (error) throw isMissingFunction(error) ? new Error(NO_UNDO_YET) : new Error(error.message.replace(/^undo_game_merge:\s*/, ''))
  return data as UndoAnswer
}

/**
 * The copies of a merge, whole: every column of each game and of its variants, read by id. The library list carries
 * only what the shelves show, so a merge's preview and its keeper rule never read list rows.
 */
export async function fetchMergeCopies(ids: readonly string[]): Promise<MergeCopy[]> {
  const out: MergeCopy[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50)
    const [games, platforms] = await Promise.all([
      supabase.from('games').select('*').in('id', chunk).overrideTypes<Omit<GameRecord, 'platforms'>[], { merge: false }>(),
      supabase.from('game_platforms').select('*').in('game_id', chunk).order('id', { ascending: true }).overrideTypes<MergeCopy['platforms'], { merge: false }>(),
    ])
    if (games.error) throw games.error
    if (platforms.error) throw platforms.error
    for (const g of games.data ?? []) out.push({ ...g, platforms: (platforms.data ?? []).filter(p => p.game_id === g.id) })
  }
  const order = new Map(ids.map((id, i) => [id, i]))
  return out.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/** How long a merge can be undone. The same 30 days as `undo_game_merge` (migration 246), which refuses an older one. */
export const MERGE_UNDO_DAYS = 30

/** The merges that can still be undone — not undone, not older than 30 days — newest first. Before 246 there are none. */
export async function fetchMergeJournal(): Promise<MergeJournalRow[]> {
  const since = new Date(Date.now() - MERGE_UNDO_DAYS * 86_400_000).toISOString()
  const { data, error } = await supabase.from('game_merge_journal')
    .select('id, run_id, kept_id, removed_id, removed_title, created_at')
    .is('undone_at', null).gte('created_at', since).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(200)
  if (error) { if (isMissingTable(error)) return []; throw error }
  return (data ?? []) as MergeJournalRow[]
}
