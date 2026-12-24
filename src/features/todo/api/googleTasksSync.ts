import { supabase } from '../../../integrations/supabase/client'
import { parseFunctionErrorBody } from '../../../shared/utils/functionError'
import type { GoogleTasksSyncSummary } from './googleTasksRules'

// Google → app runs on the server only: the google-tasks-sync edge function
// (every 20 minutes from pg_cron, and on demand from here with the signed-in
// user's JWT) sends the outbox, reads every list (in full once a day or when
// asked, otherwise what changed) and records the outcome in
// google_tasks_sync_state. The browser used to run its own second copy of the
// pull for the Import button; the two had drifted apart (dates, error
// handling), so there is now one.

// What the browser sends to Google itself (the outbox's drain, the lists) loads with its first use, not with the app —
// and from this one place: every file that loads on demand carries its own list of what to fetch with it, about 1 kB.
export const googleTasksOutbox = () => import('./googleTasksOutbox')
export const googleTaskListsApi = () => import('./googleTaskListsApi')

export interface GoogleTasksSyncOptions {
  /** Read every list in full, not only what changed. */
  full?:  boolean
  /** Also retry outbox rows that are waiting out a backoff. */
  force?: boolean
}

/** One run of google-tasks-sync for the signed-in user. Throws with the
 *  function's own error text (e.g. "token refresh failed: invalid_grant"). */
export async function runGoogleTasksSync(opts: GoogleTasksSyncOptions = {}): Promise<GoogleTasksSyncSummary> {
  const { data, error } = await supabase.functions.invoke('google-tasks-sync', { body: opts })
  if (error) {
    const body = await parseFunctionErrorBody(error)
    const message = typeof body?.error === 'string' ? body.error : error.message
    throw new Error(body?.reconnect_required ? `${message} (reconnect Google in Settings → Subscriptions)` : message)
  }
  return (data ?? {}) as GoogleTasksSyncSummary
}

/** google_tasks_sync_state (072, last_full_sync_at since 145): the server's
 *  last run. `updated_at` is the last attempt, whatever its outcome. */
export interface GoogleTasksSyncState {
  last_success_at:    string | null
  last_error:         string | null
  last_error_at:      string | null
  last_full_sync_at?: string | null
  updated_at:         string
}

export async function fetchGoogleTasksSyncState(): Promise<GoogleTasksSyncState | null> {
  // `*`, not a column list: last_full_sync_at only exists once 145 ran.
  const { data, error } = await supabase.from('google_tasks_sync_state').select('*').maybeSingle()
  if (error) throw error
  return (data ?? null) as GoogleTasksSyncState | null
}

/** The mirrored lists (google_task_lists): a read of our own database. What talks to Google is in googleTaskListsApi.ts. */
export interface GoogleTaskListRow {
  id:         string
  google_id:  string
  title:      string
  is_default: boolean
}

export async function fetchGoogleTaskListRows(): Promise<GoogleTaskListRow[]> {
  const { data, error } = await supabase
    .from('google_task_lists')
    .select('id, google_id, title, is_default')
    .order('is_default', { ascending: false })
    .order('title', { ascending: true })
  if (error) throw error
  return data ?? []
}
