import { supabase } from '../../../integrations/supabase/client'
import { parseFunctionErrorBody } from '../../../shared/utils/functionError'
import { ClaudeJobError } from '../../ai/claude/claudeApi'
import { DAY_STORY_COLUMNS, DAY_STORY_COLUMNS_226, readDayStories, readDayStory, storyMakeMessage, type DayStory, type DayStoryRead } from '../dayStoryRules'

// The Diary's Notes (Diary v2; migrations 226 and 229). `ai_day_stories` is written only by the `claude` function
// (service role); the browser reads the finished columns of its own rows (never batch_id, claimed_at or push_due: the
// database refuses them). Write / Rewrite asks the function (`story_make`), which checks the day, the switches, the
// budget and the day's limit itself. Before 226 runs ("migration 226 not applied"): a day's read says there is no table,
// so the card shows nothing, and the list is empty; remove the guard once 226 is live. Before 229 runs (no
// `placements`): the read asks again without it (no words placed); remove that fallback once 229 is live.

interface PgError { code?: string; message?: string }
const isMissing = (e: PgError | null): boolean =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /could not find the table/i.test(e.message ?? ''))
const isMissingPlacements = (e: PgError | null): boolean => !!e && (e.code === '42703' || e.code === 'PGRST204') && /placements/i.test(e.message ?? '')

/** A day's story (null: none yet). `table: false` before 226 runs: the card then shows nothing (no Write to a missing job). */
export async function fetchDayStory(day: string): Promise<DayStoryRead> {
  const ask = (cols: string) => supabase.from('ai_day_stories').select(cols).eq('day', day).maybeSingle()
  let { data, error } = await ask(DAY_STORY_COLUMNS)
  if (error && isMissingPlacements(error)) ({ data, error } = await ask(DAY_STORY_COLUMNS_226))
  if (error) {
    if (isMissing(error)) return { table: false, story: null }
    throw error
  }
  return { table: true, story: readDayStory(data) }
}

/** The newest stories, newest day first (Developer → AI → Batches). */
export async function fetchDayStories(limit = 14): Promise<DayStory[]> {
  const ask = (cols: string) => supabase.from('ai_day_stories').select(cols).order('day', { ascending: false }).limit(limit)
  let { data, error } = await ask(DAY_STORY_COLUMNS)
  if (error && isMissingPlacements(error)) ({ data, error } = await ask(DAY_STORY_COLUMNS_226))
  if (error) {
    if (isMissing(error)) return []
    throw error
  }
  return readDayStories(data)
}

/**
 * Write / Rewrite / Try again / Write anyway: queues the day's notes and meal names at half price. `anyway` (Write anyway only) writes a
 * day with too little recorded all the same. Answers the toast's sentence; throws the function's own sentence when
 * nothing was queued.
 */
export async function writeDayStory(day: string, anyway = false): Promise<string> {
  const { data, error } = await supabase.functions.invoke('claude', { body: { action: 'story_make', day, ...(anyway ? { anyway: true } : {}) } })
  if (error) {
    const status = (error as { context?: { status?: number } })?.context?.status
    if (status === 401 || status === 403) throw new ClaudeJobError('error', 'Session error — refresh the page and sign in again.')
    const body = await parseFunctionErrorBody(error)
    throw new ClaudeJobError('error', (typeof body?.message === 'string' && body.message.trim().slice(0, 300)) || 'The AI function didn’t answer — try again in a moment.')
  }
  const said = storyMakeMessage(data)
  if (!said.ok) throw new Error(said.message)
  return said.message
}
