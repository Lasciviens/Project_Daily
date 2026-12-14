// ─────────────────────────────────────────────────────────────────────────────
//  The `claude` function · the day stories' table (migration 226, `ai_day_stories`)
//
//  Every call here is made with the service-role client and names the verified user id in the query: the browser reads
//  the stories (never `batch_id`, the claim or `push_due`) and writes none. `batch_id` is a link to an outside service:
//  it is only ever read here, from this table, for the user id main.ts verified, and used for one thing (to ask
//  Anthropic about that batch); no browser-writable table can supply it (AGENTS.md, the boxed warning). The claims make
//  "once" true when two checks overlap, and a push is stamped before it is sent. One row per (user, day): the unique key
//  stops two makes of one day; a rewrite moves the earlier text to `previous_content`, so nothing is lost.
// ─────────────────────────────────────────────────────────────────────────────

import type { Db } from './ledger.ts'

export type StoryStatus = 'queued' | 'ready' | 'failed' | 'skipped'

/** The columns of one story as the make and the checks read them. */
export interface StoryRow {
  id: string
  user_id: string
  day: string
  made_by: 'schedule' | 'app'
  status: StoryStatus
  content: string | null
  ready_at: string | null
  batch_id: string | null
  call_id: string | null
  claimed_at: string | null
  created_at: string
  pushed_at: string | null
  push_due: boolean
  /** The exact text the model read (`facts.sent_text`), for the answer's checks; '' when there is none. */
  sent_text: string
  /** The saved facts as they are (a retry keeps them and adds `retried`). */
  facts: Record<string, unknown>
  /** The scheduled story's one automatic retry was already used. */
  retried: boolean
}

const STORY_COLUMNS = 'id, user_id, day, made_by, status, content, ready_at, batch_id, call_id, claimed_at, created_at, pushed_at, push_due, facts'
const TABLE = 'ai_day_stories'
const STORY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES: readonly StoryStatus[] = ['queued', 'ready', 'failed', 'skipped']

function storyOf(value: unknown): StoryRow | null {
  if (value === null || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  const text = (k: string): string | null => (typeof r[k] === 'string' ? (r[k] as string) : null)
  const id = text('id'), userId = text('user_id'), day = text('day')
  const madeBy = r.made_by === 'schedule' || r.made_by === 'app' ? r.made_by : null
  const status = STATUSES.find(s => s === r.status) ?? null
  if (!id || !STORY_UUID.test(id) || !userId || !day || !madeBy || !status) return null
  const facts = r.facts !== null && typeof r.facts === 'object' && !Array.isArray(r.facts) ? r.facts as Record<string, unknown> : {}
  return {
    id, user_id: userId, day, made_by: madeBy, status, content: text('content'), ready_at: text('ready_at'), batch_id: text('batch_id'), call_id: text('call_id'),
    claimed_at: text('claimed_at'), created_at: text('created_at') ?? '', pushed_at: text('pushed_at'), push_due: r.push_due === true,
    sent_text: typeof facts.sent_text === 'string' ? facts.sent_text.slice(0, 20_000) : '', facts, retried: facts.retried === true,
  }
}

/** The story of a day: the row, null when there is none, undefined when it could not be read. */
export async function findStory(db: Db, userId: string, day: string): Promise<StoryRow | null | undefined> {
  try {
    const { data, error } = await db.from(TABLE).select(STORY_COLUMNS).eq('user_id', userId).eq('day', day).maybeSingle()
    if (error) return undefined
    return data ? storyOf(data) ?? undefined : null
  } catch {
    return undefined
  }
}

/** Adds a story row. `exists`: the (user, day) row is already there (the unique key refused it). */
export async function insertStory(db: Db, row: { id: string; user_id: string; day: string; made_by: 'schedule' | 'app'; status: StoryStatus; facts: Record<string, unknown>; failure?: string | null; ready_at?: string | null }): Promise<'ok' | 'exists' | 'error'> {
  try {
    const { error } = await db.from(TABLE).insert({ push_due: false, ...row })
    if (!error) return 'ok'
    return error.code === '23505' ? 'exists' : 'error'
  } catch {
    return 'error'
  }
}

/**
 * Makes an existing (not queued) story the new one: queued, or skipped, with fresh facts and a new `created_at`, so a
 * check that read the old row can never write into this one. The story's text, its time and the earlier text stay as
 * they are (review, 14.12.2026): a rewrite that fails or is skipped never hides the good story; only a NEW ready text
 * moves the old one to `previous_content` (the check). True when the row changed.
 */
export async function remakeStory(db: Db, userId: string, row: StoryRow, patch: { made_by: 'schedule' | 'app'; status: 'queued' | 'skipped'; facts: Record<string, unknown>; failure: string | null; nowIso: string }): Promise<boolean> {
  try {
    const { data, error } = await db.from(TABLE).update({
      made_by: patch.made_by, status: patch.status, failure: patch.failure, facts: patch.facts, batch_id: null, call_id: null,
      claimed_at: null, push_due: false, pushed_at: null, created_at: patch.nowIso, ...(row.content ? {} : { ready_at: patch.status === 'skipped' ? patch.nowIso : null }),
    }).eq('id', row.id).eq('user_id', userId).eq('created_at', row.created_at).neq('status', 'queued').select('id')
    return !error && Array.isArray(data) && data.length === 1
  } catch {
    return false
  }
}

/**
 * Changes a story; with `onlyQueued` only while it is still queued, and with `createdAt` only while it is still the story
 * the caller read (a remade story has a new `created_at`). True when a row changed.
 */
export async function patchStory(db: Db, userId: string, id: string, patch: Record<string, unknown>, onlyQueued = false, createdAt: string | null = null): Promise<boolean> {
  try {
    let q = db.from(TABLE).update(patch).eq('id', id).eq('user_id', userId)
    if (onlyQueued) q = q.eq('status', 'queued')
    if (createdAt !== null) q = q.eq('created_at', createdAt)
    const { data, error } = await q.select('id')
    return !error && Array.isArray(data) && data.length === 1
  } catch {
    return false
  }
}

/** Removes a story row this run made, before anything was reserved or sent (a scheduled run's brief database error):
 *  the next tick of the window then tries the day again. Only while it is queued with no ledger row and no batch. */
export async function dropUnsentStory(db: Db, userId: string, id: string): Promise<boolean> {
  try {
    const { data, error } = await db.from(TABLE).delete().eq('id', id).eq('user_id', userId).eq('status', 'queued').is('batch_id', null).is('call_id', null).select('id')
    return !error && Array.isArray(data) && data.length === 1
  } catch {
    return false
  }
}

/** The queued stories, oldest first (at most five). Null when they can't be read. */
export async function queuedStories(db: Db, userId: string): Promise<StoryRow[] | null> {
  try {
    const { data, error } = await db.from(TABLE).select(STORY_COLUMNS).eq('user_id', userId).eq('status', 'queued').order('created_at', { ascending: true }).limit(5)
    if (error || !Array.isArray(data)) return null
    return data.map(storyOf).filter((r): r is StoryRow => r !== null)
  } catch {
    return null
  }
}

/** The ready stories whose notice is owed and not yet written (at most five). Null when they can't be read. */
export async function pendingStoryPushes(db: Db, userId: string): Promise<StoryRow[] | null> {
  try {
    const { data, error } = await db.from(TABLE).select(STORY_COLUMNS).eq('user_id', userId).eq('push_due', true).is('pushed_at', null).eq('status', 'ready').order('created_at', { ascending: true }).limit(5)
    if (error || !Array.isArray(data)) return null
    return data.map(storyOf).filter((r): r is StoryRow => r !== null)
  } catch {
    return null
  }
}

/** A check that died holds its claim for ten minutes; then another may take the story. */
export async function releaseStaleStoryClaims(db: Db, userId: string, olderThanIso: string): Promise<void> {
  try {
    await db.from(TABLE).update({ claimed_at: null }).eq('user_id', userId).eq('status', 'queued').lt('claimed_at', olderThanIso)
  } catch { /* the next check tries again */ }
}

/** Takes the story for this check: true for exactly one of two overlapping checks. */
export async function claimStory(db: Db, userId: string, id: string, createdAt: string, nowIso: string): Promise<boolean> {
  try {
    const { data, error } = await db.from(TABLE).update({ claimed_at: nowIso }).eq('id', id).eq('user_id', userId).eq('created_at', createdAt).eq('status', 'queued').is('claimed_at', null).select('id')
    return !error && Array.isArray(data) && data.length === 1
  } catch {
    return false
  }
}

/** Stamps the notice before it is written: true for exactly one check, so a story is announced once at most. */
export async function claimStoryPush(db: Db, userId: string, id: string, createdAt: string, nowIso: string): Promise<boolean> {
  try {
    const { data, error } = await db.from(TABLE).update({ pushed_at: nowIso }).eq('id', id).eq('user_id', userId).eq('created_at', createdAt).eq('push_due', true).is('pushed_at', null).eq('status', 'ready').select('id')
    return !error && Array.isArray(data) && data.length === 1
  } catch {
    return false
  }
}

/**
 * The night's meal names for a day, through 229's `meal_names_put_ai` (service role only): each name is the AI's
 * (`ai_name`) and becomes the shown name only where the owner gave none — a name the owner typed is never replaced. The
 * keys and names were checked by readDayAnswer; the database checks them again. A failure is reported, never thrown:
 * the notes are their own part.
 */
export async function putAiMealNames(db: Db, userId: string, day: string, meals: readonly { key: string; name: string }[], report: (message: string) => void): Promise<void> {
  try {
    const { error } = await db.rpc('meal_names_put_ai', { p_user: userId, p_day: day, p_names: meals.map(m => ({ sitting: m.key, name: m.name })) })
    if (error) report(`the meal names were not saved: ${error.code ?? 'error'}`)
  } catch {
    report('the meal names were not saved')
  }
}

/** How many stories the app asked for since `sinceIso` (the ledger's day_story rows by caller app): the 5-a-day wall. Null when unread. */
export async function countAppMakes(db: Db, userId: string, sinceIso: string): Promise<number | null> {
  try {
    const { count, error } = await db.from('ai_calls').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('job', 'day_story').eq('caller', 'app').gte('created_at', sinceIso)
    return error || typeof count !== 'number' ? null : count
  } catch {
    return null
  }
}
