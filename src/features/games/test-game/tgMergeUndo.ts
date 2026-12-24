import type { UndoAnswer } from '../api/gameMerge'

// What an undo of a merge says. Pure (scripts/verify-tg-sure-duplicates.cjs). The reasons are migration 246's:
// the database refuses an undo that would overwrite something newer, and names why.

const GROUPS: [RegExp, string][] = [
  [/^(esde_playcount|esde_playtime_seconds|esde_last_played|play_count|play_seconds|last_played_at|first_played_at)$/, 'play figures'],
  [/^(ss_jeu_id|ss_scraped_at|provider_data|media)$/, 'ScreenScraper match'],
  [/^(igdb_|ttb_)/, 'IGDB match'],
]
const WORDS: Record<string, string> = {
  play_status: 'status', play_notes: 'notes', game_log: 'log', play_order: 'queue place', primary_cover_url: 'cover',
  screenshot_url: 'screenshot', fanart_url: 'fan art', release_year: 'year', series_name: 'series', age_rating: 'age rating',
  coop_notes: 'co-op notes', is_coop: 'co-op', is_iconic: 'iconic', started_at: 'start date', finished_at: 'finish date',
  created_at: 'added date', external_source: 'source', external_ref: 'source', provider_kind: 'kind',
}

/** The changed columns as a few plain words, each once: ["rating", "play figures"]. */
export function changedWords(fields: readonly string[] | undefined): string[] {
  const out: string[] = []
  for (const f of fields ?? []) {
    const word = GROUPS.find(([re]) => re.test(f))?.[1] ?? WORDS[f] ?? f.replace(/_/g, ' ')
    if (!out.includes(word)) out.push(word)
  }
  return out
}

/** Why one undo was refused, as a sentence without its subject ("changed since the merge (rating)"). */
export function refusalText(answer: Extract<UndoAnswer, { status: 'refused' }>): string {
  switch (answer.reason) {
    case 'kept_changed': {
      const words = changedWords(answer.fields)
      return `the kept game changed since the merge${words.length ? ` (${words.join(', ')})` : ''} — undo would overwrite that`
    }
    case 'kept_gone': return 'the kept game was deleted since'
    case 'removed_exists': return 'the removed copy is in the library again'
    case 'variants_changed': return 'a file of the removed copy was changed or removed since the merge'
    case 'record_changed': return 'the game was scraped again since the merge'
    case 'already_undone': return 'it was undone before'
    default: return 'it is too old to undo (30 days) or no longer there'
  }
}

export interface UndoOutcome { title: string; answer: UndoAnswer | { status: 'failed'; error: string } }

/** One line for a finished undo of one or many merges, and whether everything came back. */
export function undoSummary(outcomes: readonly UndoOutcome[]): { ok: boolean; text: string } {
  const restored = outcomes.filter(o => o.answer.status === 'restored').length
  const not = outcomes.filter(o => o.answer.status !== 'restored')
  if (not.length === 0) return { ok: true, text: restored === 1 ? 'Merge undone' : `${restored} merges undone` }
  const why = (o: UndoOutcome) => `${o.title}: ${o.answer.status === 'failed' ? o.answer.error : o.answer.status === 'refused' ? refusalText(o.answer) : ''}`
  const named = not.slice(0, 2).map(why).join('; ')
  const more = not.length > 2 ? `; +${not.length - 2} more` : ''
  const head = outcomes.length === 1 ? 'Not undone' : `${restored} undone · ${not.length} not`
  return { ok: false, text: `${head} — ${named}${more}` }
}

export interface MergeOutcome { title: string; journalId?: string; error?: string }

/** One line for a finished "Merge all" run. */
export function runSummary(outcomes: readonly MergeOutcome[]): { ok: boolean; text: string } {
  const failed = outcomes.filter(o => o.error != null)
  const merged = outcomes.length - failed.length
  if (failed.length === 0) return { ok: true, text: merged === 1 ? '1 duplicate merged' : `${merged} duplicates merged` }
  const named = failed.slice(0, 2).map(o => `${o.title}: ${o.error}`).join('; ')
  const more = failed.length > 2 ? `; +${failed.length - 2} more` : ''
  return { ok: false, text: `${merged} merged · ${failed.length} failed — ${named}${more}` }
}
