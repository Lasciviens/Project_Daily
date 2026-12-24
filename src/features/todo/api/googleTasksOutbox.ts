import { supabase } from '../../../integrations/supabase/client'
import { logError } from '../../../shared/utils/logError'
import {
  createGoogleTask, updateGoogleTask, deleteGoogleTask, moveGoogleTask,
  getGoogleTask, completeGoogleTask, reopenGoogleTask, googleTasksSince, isGoogleTaskNotFound,
  GoogleTasksApiError, type GoogleRemoteTask,
} from './googleTasksApi'
import { shouldSkipPendingCreate } from './googleTasksOutboxRules'
import { createSentOf, createToSend, googleId, isJustSent, isSurelyOurs, isTaskSent, lookFrom, type CreateSent } from './googleTasksAnswers'

// Drains public.google_tasks_outbox — the queue migration 071's DB triggers
// populate atomically alongside every tasks INSERT/UPDATE/DELETE. This is
// the ONLY place that actually talks to Google for local→Google writes;
// the triggers only decide WHAT needs syncing, never call Google themselves
// (Postgres has no outbound HTTP).
//
// 'create'/'update' re-read the LIVE tasks row rather than trusting the
// outbox payload — avoids acting on a stale snapshot if the task was edited
// again after this row was enqueued. Only 'delete' relies on the payload,
// because by the time this runs the row may already be gone.

interface OutboxRow {
  id:         string
  user_id:    string
  task_id:    string
  operation:  'create' | 'update' | 'delete'
  payload:    Record<string, unknown>
  attempts:   number
  /** When this drain claimed it: a write to the row lands only while that claim stands. */
  claimed_at: string
}

// Both this browser drain and the cron drain (google-tasks-sync edge
// function) can run close enough in time to read the SAME pending row
// before either finishes processing it — a plain SELECT-then-process would
// let both call Google for the same 'create', producing a real duplicate
// task nothing cleans up. claim_google_tasks_outbox (migration 073, FIFO
// ordering added in 079) uses FOR UPDATE SKIP LOCKED so two concurrent
// claimers can never end up with the same row, AND never claims a newer row
// for a task while an older one for that SAME task is still outstanding.
//
// The drain after each save respects the backoff: a fresh row is due at once
// (next_retry_at defaults to now()), while a row that keeps failing waits its
// turn instead of being retried — and failing again — on every save. Only a
// manual Push passes force.
async function claimRows(force: boolean): Promise<OutboxRow[]> {
  const { data, error } = await supabase.rpc('claim_google_tasks_outbox', { p_respect_backoff: !force })
  if (error) throw error
  return (data ?? []) as OutboxRow[]
}

// A DB read error here used to be indistinguishable from "no row found" —
// both left `data` as null/undefined, and every caller treated that as a
// legitimate "nothing to resolve, fall back to the default" case. That's
// correct for an ACTUAL missing row, but silently wrong for a transient DB
// failure (a real bug: a task could get "no list found → @default" or a
// parent link could get dropped, purely because a read happened to fail,
// not because the referenced row doesn't exist).
async function resolveGoogleListId(googleTasklistId: string | null): Promise<string> {
  if (!googleTasklistId) return '@default'
  const { data, error } = await supabase.from('google_task_lists').select('google_id').eq('id', googleTasklistId).maybeSingle()
  if (error) throw error
  return googleId(data?.google_id ?? '@default')
}

async function resolveGoogleParentId(parentTaskId: string | null): Promise<string | undefined> {
  if (!parentTaskId) return undefined
  const { data, error } = await supabase.from('tasks').select('google_task_id').eq('id', parentTaskId).maybeSingle()
  if (error) throw error
  return data?.google_task_id ? googleId(data.google_task_id) : undefined
}

async function fetchTask(taskId: string) {
  const { data, error } = await supabase.from('tasks').select('*').eq('id', taskId).maybeSingle()
  if (error) throw error
  return data
}

async function applySnapshot(taskId: string, remote: GoogleRemoteTask) {
  const { error } = await supabase.rpc('apply_google_task_snapshot', {
    p_task_id:              taskId,
    p_google_task_id:       remote.id,
    p_google_updated_at:    remote.updated,
    p_google_etag:          remote.etag ?? null,
    p_google_position:      remote.position ?? null,
    p_google_web_view_link: remote.webViewLink ?? null,
    p_google_links:         remote.links ?? null,
    p_google_hidden:        remote.hidden ?? false,
    p_google_deleted:       remote.deleted ?? false,
  })
  if (error) throw error
}

// Migration 079's stale-delete-safety net — only clears tasks.google_task_id
// when it STILL equals what THIS delete targeted, so a delete that (despite
// the FIFO claim ordering) somehow still runs after a newer create can never
// wipe the new id out from under it.
async function clearGoogleTaskIdIfMatches(taskId: string, expectedGoogleTaskId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('clear_google_task_id_if_matches', {
    p_task_id: taskId, p_expected_google_task_id: expectedGoogleTaskId,
  })
  if (error) throw error
  return !!data
}

/** The row's claim ran out (5 minutes) and another drain took it over: that one finishes it, this one stops. */
class RowTaken extends Error {
  constructor() { super('Another sync took this change over') }
}

async function patchPayload(row: OutboxRow, payload: Record<string, unknown>): Promise<void> {
  const { data, error } = await supabase.from('google_tasks_outbox').update({ payload })
    .eq('id', row.id).eq('claimed_at', row.claimed_at).select('id')
  if (error) throw error
  if (!data?.length) throw new RowTaken()
}

// ─────────────────────────────────────────────────────────────────────────────
// processCreate — checkpoint-in-place, never a second outbox row.
//
// Real bug fixed (found reviewing this file again, independently of the
// earlier applySnapshot-failure fix): the ORIGINAL fix for "createGoogleTask
// succeeds but applySnapshot fails" compensated by calling
// enqueueOrphanCleanup — INSERTING A NEW 'delete' row — when the
// compensation delete itself also failed. Under migration 079's per-task
// FIFO claim (added in the SAME review pass as this fix), that new row
// always sorts AFTER the original (still-outstanding, still-retrying)
// 'create' row for the same task_id — and FIFO means the newer row can
// NEVER be claimed while the older one is still outstanding. The result:
// the stale 'create' row keeps retrying (each retry POSTing AGAIN, since
// nothing recorded that a remote task already exists) and compounds a new
// orphan on every attempt, while the cleanup row queued behind it can never
// even run. A second outbox row for the SAME task's own cleanup is a
// design bug, not a rare edge case — this rewrite never creates one.
//
// Fixed by keeping ALL of this row's own state — including "a remote task
// already exists, here it is" and "that remote task must be deleted, not
// adopted" — in THIS row's own `payload`, checkpointed via patchPayload
// before any state transition. A retry of this SAME row (which, being the
// oldest outstanding row for its task, is exactly what 079's FIFO claims
// next) always resumes from that checkpoint instead of re-POSTing blindly:
//   - payload.created_remote_task absent, payload.create_sent absent → no
//     attempt of this row was sent yet; POST fresh (after the normal
//     shouldSkipPendingCreate guard). The note that one is sent is written
//     only while this drain's claim on the row stands: two drains never POST.
//   - payload.create_sent present, created_remote_task absent → an attempt was
//     sent and its answer never came (a limit, a lost connection, a closed
//     tab): the task may be on Google. Google's insert takes no id of ours, so
//     the retry looks for that task first (findTaskSent) and POSTs only when it
//     isn't there (24.12.2026) — also when the task was deleted, cancelled or
//     opted out here since: the one on Google then goes, or the next pull would
//     bring it back. Not found within 2 minutes of the POST: waited for.
//   - payload.created_remote_task present, payload.abandon falsy → a
//     remote task already exists (created by an earlier attempt of THIS
//     row); reuse it, never re-POST.
//   - payload.abandon true → the existing remote task must be deleted (the
//     live tasks row opted out/cancelled while a create was in flight, or
//     checkpointing its id locally failed) and NOT adopted; retry only the
//     delete, never a create, until it lands.

/** The task an unanswered create of this row made on Google, or null: looked for in the list it was sent to, since then,
 *  and never one a task here is already linked to. A look that fails throws, so nothing is sent on a guess. */
async function findTaskSent(token: string, sent: CreateSent): Promise<GoogleRemoteTask | null> {
  let since: GoogleRemoteTask[]
  try { since = await googleTasksSince(token, sent.list, lookFrom(sent)) } catch (err) {
    if (isGoogleTaskNotFound(err)) return null // the list itself is gone, and its tasks with it
    throw err
  }
  for (const rt of since) {
    if (!isTaskSent(rt, sent)) continue
    const { data, error } = await supabase.from('tasks').select('id').eq('google_task_id', rt.id).maybeSingle()
    if (error) throw error
    if (!data) return rt
  }
  return null
}

export async function processCreate(token: string, row: OutboxRow): Promise<void> {
  let remote = row.payload.created_remote_task as GoogleRemoteTask | undefined
  // The list a checkpointed remote task actually lives in — resolved ONCE,
  // at create time, and checkpointed alongside created_remote_task (see
  // below). Real subtlety this avoids: re-resolving from either the
  // enqueue-time payload OR the task's LIVE google_tasklist_id on every
  // retry could point at a list the task has since MOVED to, which is not
  // where this already-created remote task lives until it is moved there
  // (placeTask, below).
  let listId = row.payload.created_remote_tasklist as string | undefined

  if (remote && row.payload.abandon) {
    // A previous attempt (this task opted out mid-flight, or the checkpoint
    // write below failed) already decided this remote task must go. Retry
    // ONLY the delete — never re-POST — until it's confirmed gone. This row
    // stays the oldest outstanding row for its task under 079's FIFO claim,
    // correctly blocking any newer create/update for the same task until
    // Google's side is confirmed clean.
    try {
      await deleteGoogleTask(token, listId!, remote.id)
    } catch (err) {
      if (!isGoogleTaskNotFound(err)) throw err
    }
    return // cleanup landed — the drain loop deletes this row, done.
  }

  // Whether `remote` is being REUSED from a prior attempt's checkpoint
  // (true) vs. about to be freshly POSTed right below (false) — a fresh
  // POST always uses the task's CURRENT fields, so it needs no follow-up
  // sync; a reused remote might not (see the in-flight-edit note below).
  let wasReused = !!remote

  if (!remote) {
    const sent = createSentOf(row.payload)
    const found = sent ? await findTaskSent(token, sent) : null
    if (sent && !found && isJustSent(sent, Date.now())) throw new Error('Google may still be taking this task in — it is looked for again in a moment')
    const task = await fetchTask(row.task_id)
    // Hard-deleted since this row was enqueued, or no longer wanted on Google (googleTasksOutboxRules.ts has the full
    // rationale on both guards): nothing to create — but one that an earlier try made is still settled below.
    if (!found && (!task || shouldSkipPendingCreate(task, !!row.payload.force_recreate))) return

    // Resolved LIVE (the task's CURRENT google_tasklist_id), not from the
    // enqueue-time payload — matches this function's pre-rewrite behavior
    // and reflects a list change that landed before this row happened to
    // drain (its own 'update' row, if any, still runs afterward per FIFO —
    // irrelevant here since a fresh create always uses wherever the task
    // is NOW).
    if (sent && found) {
      listId = sent.list
      remote = found
      wasReused = true // it holds the words of that try: the update below brings today's
    } else {
      if (!task) return
      listId = await resolveGoogleListId(task.google_tasklist_id)
      const parent = await resolveGoogleParentId(task.parent_task_id)
      // Written before the POST: whatever happens to the answer, the next try knows one was sent.
      await patchPayload(row, { ...row.payload, create_sent: createToSend(task, listId, parent, Date.now()) })
      try { remote = await createGoogleTask(token, listId, task, { parent }) } catch (err) {
        // Google said no: nothing was made, so the next try has nothing to look for, and says Google's reason again.
        if (err instanceof GoogleTasksApiError && err.status < 500 && err.status !== 408) {
          const { create_sent: _none, ...rest } = row.payload
          void _none
          await patchPayload(row, rest).catch(() => {})
        }
        throw err
      }
    }

    try {
      // Checkpoint immediately, INTO THIS SAME ROW — not a new one. If the
      // write itself fails, mark the remote task for abandonment (also in
      // THIS row) rather than deleting it synchronously here: the delete
      // gets its own dedicated, retried code path above instead of a
      // second failure mode inline in the happy path. created_remote_tasklist
      // is checkpointed alongside the remote task itself — the list a
      // retry must act against is wherever THIS remote task actually lives,
      // which is fixed at creation time, not re-derived later.
      await patchPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId })
    } catch (checkpointError) {
      // The drain that took this row over finds the task by create_sent; so does the next try of one that was found.
      if (checkpointError instanceof RowTaken || wasReused) throw checkpointError
      logError(`Failed to checkpoint Google Task create: ${(checkpointError as Error).message}`, { taskId: row.task_id })
      await patchPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId, abandon: true }).catch(() => {
        // Best-effort — if THIS also fails, the row still carries create_sent,
        // and the next retry finds the task by it instead of making a second.
      })
      throw checkpointError
    }
  }

  // The POST is a real network round trip — the user (or another write
  // door) can cancel/delete/opt this task back out WHILE it's in flight, or
  // between retries of a checkpointed row. Re-check the LIVE row every time
  // before adopting remote: resurrecting a Google representation the user
  // just asked to remove would be a real bug, not a harmless race.
  const { data: liveTask, error: liveTaskError } = await supabase
    .from('tasks').select('id, google_sync_enabled, status, google_task_id').eq('id', row.task_id).maybeSingle()
  if (liveTaskError) throw liveTaskError
  // Linked to another Google task meanwhile: this one is a second copy.
  const linkedElsewhere = !!liveTask?.google_task_id && liveTask.google_task_id !== remote.id && !row.payload.force_recreate
  const stillWantsThisTask = !!liveTask && liveTask.google_sync_enabled && liveTask.status !== 'cancelled' && !linkedElsewhere

  if (!stillWantsThisTask) {
    // Found by its words, and not surely ours: the owner may have typed it there. It stays, and the next pull brings it in.
    const sent = createSentOf(row.payload)
    if (sent && !isSurelyOurs(remote, sent)) return
    try {
      await deleteGoogleTask(token, listId!, remote.id)
      return // clean, in one pass — nothing to check on a later retry
    } catch (err) {
      if (isGoogleTaskNotFound(err)) return // already gone
      await patchPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId, abandon: true })
      throw err
    }
  }

  const task = await fetchTask(row.task_id)

  // In-flight-edit gap fixed: a title/notes/due edit that lands strictly
  // between the original POST (whose fields are now stale, frozen at
  // creation time) and THIS retry finally persisting the id would
  // otherwise never reach Google at all — the DB trigger only enqueues an
  // 'update' row once tasks.google_task_id is actually set, which is
  // exactly the thing this retry loop hasn't managed to do yet. Pushing a
  // fresh PATCH with the task's CURRENT fields on every reused-checkpoint
  // pass (idempotent — PATCH always sends the full field set, never a
  // diff) closes that window; a freshly-POSTed remote already has current
  // fields and needs no such catch-up.
  //
  // The same for a move: a list or parent changed here before the task was
  // linked has no 'update' row of its own either (24.12.2026).
  if (wasReused && task) {
    const list = await resolveGoogleListId(task.google_tasklist_id)
    const parent = await resolveGoogleParentId(task.parent_task_id)
    if (list !== listId || (remote.parent ?? null) !== (parent ?? null)) {
      remote = await placeTask(token, remote.id, listId!, list, parent)
      listId = list
      await patchPayload(row, { ...row.payload, created_remote_task: remote, created_remote_tasklist: listId })
    }
    remote = await updateGoogleTask(token, listId!, remote.id, task)
  }

  // remote is checkpointed in this row's own payload by now — a retry of
  // JUST this step (applySnapshot failing) re-enters above, finds
  // created_remote_task, and skips straight back here without a second POST.
  await applySnapshot(row.task_id, remote)

  if (task?.status === 'done') {
    const completed = await completeGoogleTask(token, listId!, remote.id)
    await applySnapshot(row.task_id, completed)
  }
}

/** "No list" (`@default`) and the default list by its own id are one list. */
async function isSameList(a: string, b: string): Promise<boolean> {
  if (a === b) return true
  if (a !== '@default' && b !== '@default') return false
  const { data, error } = await supabase.from('google_task_lists').select('google_id').eq('is_default', true).limit(1)
  if (error) throw error
  return data?.[0]?.google_id === (a === '@default' ? b : a)
}

/** Puts a task in the list and under the parent it has here; an id already there is left as it is (tasks.move has no
 *  documented no-op, and a retry used to move it again). A move to another list whose answer never came: the task is no
 *  longer in its old list, so it is looked for in the new one first (that 404 used to fail the row for good). */
async function placeTask(token: string, id: string, from: string, to: string, parent: string | undefined): Promise<GoogleRemoteTask> {
  if (await isSameList(from, to)) from = to
  let at = from
  let now: GoogleRemoteTask | null = null
  try { now = await getGoogleTask(token, from, id) } catch (err) {
    if (from === to || !isGoogleTaskNotFound(err)) throw err
  }
  if (from !== to && (!now || now.deleted)) { now = await getGoogleTask(token, to, id); at = to }
  if (at === to && (now!.parent ?? null) === (parent ?? null)) return now!
  return moveGoogleTask(token, at, id, { destinationTasklist: at === to ? undefined : to, parent })
}

// ─────────────────────────────────────────────────────────────────────────────
// processUpdate
async function processUpdate(token: string, row: OutboxRow): Promise<void> {
  const task = await fetchTask(row.task_id)
  if (!task || !task.google_task_id) return // never actually created, or hard-deleted since

  const prevParent   = (row.payload.prev_parent_task_id as string | null | undefined) ?? null
  const prevTasklist = (row.payload.prev_google_tasklist_id as string | null | undefined) ?? null
  const parentChanged   = task.parent_task_id !== prevParent
  const tasklistChanged = task.google_tasklist_id !== prevTasklist

  const currentListId = await resolveGoogleListId(task.google_tasklist_id)

  // parent/position and list membership are output-only on patch/update —
  // tasks.move is the ONLY endpoint that can change them (verified live
  // against the Tasks API v1 discovery document).
  if (parentChanged || tasklistChanged) {
    const originListId = tasklistChanged ? await resolveGoogleListId(prevTasklist) : currentListId
    const parent = await resolveGoogleParentId(task.parent_task_id)

    // A retry of this SAME row — e.g. the move succeeded on a prior attempt
    // but the PATCH below or its own applySnapshot failed — finds the task in
    // place and moves nothing (placeTask).
    await applySnapshot(task.id, await placeTask(token, task.google_task_id, originListId, currentListId, parent))
  }

  const patched = await updateGoogleTask(token, currentListId, task.google_task_id, task)

  if (task.status === 'done' && patched.status !== 'completed') {
    const completed = await completeGoogleTask(token, currentListId, task.google_task_id)
    await applySnapshot(task.id, completed)
  } else if (task.status !== 'done' && patched.status === 'completed') {
    const reopened = await reopenGoogleTask(token, currentListId, task.google_task_id)
    await applySnapshot(task.id, reopened)
  } else {
    await applySnapshot(task.id, patched)
  }
}

async function processDelete(token: string, row: OutboxRow): Promise<void> {
  const googleTaskId = row.payload.google_task_id as string | undefined
  if (!googleTaskId) return
  const listId = await resolveGoogleListId((row.payload.google_tasklist_id as string | null) ?? null)

  try {
    await deleteGoogleTask(token, listId, googleTaskId)
  } catch (err) {
    // Already gone on Google's side (e.g. deleted from the phone app too) —
    // that's the outcome we wanted, not a failure worth retrying. Real
    // status, never a message substring match.
    if (!isGoogleTaskNotFound(err)) throw err
  }

  // Only clear the local id if it STILL matches what THIS delete targeted
  // (migration 079) — a stale delete processed out of order relative to a
  // later force_recreate must never wipe a fresh id a newer create already
  // wrote. The unconditional apply_google_task_snapshot(p_clear_google_
  // task_id=true) this used to call had no such guard.
  await clearGoogleTaskIdIfMatches(row.task_id, googleTaskId)
}

export interface DrainResult {
  drained: number
  failed:  number
}

/** How long one drain keeps starting rows (the function's own limit): a slow Google never holds a save's sync for longer. */
const DRAIN_MS = 60_000

export async function drainGoogleTasksOutbox(token: string, { force = false }: { force?: boolean } = {}): Promise<DrainResult> {
  const rows = await claimRows(force)
  const deadline = Date.now() + DRAIN_MS

  let drained = 0
  let failed  = 0

  for (const [i, row] of rows.entries()) {
    // Out of time: the rows not started are given back, not counted as failed; the next save, or the 20-minute sync, goes on.
    if (Date.now() > deadline) {
      const { error } = await supabase.from('google_tasks_outbox').update({ claimed_at: null }).in('id', rows.slice(i).map(r => r.id))
      if (error) throw error
      break
    }
    try {
      if (row.operation === 'create')      await processCreate(token, row)
      else if (row.operation === 'update') await processUpdate(token, row)
      else                                 await processDelete(token, row)

      // The row's own delete result is now checked: a failure here used to
      // still increment `drained` and let the caller believe the operation
      // fully completed, when in fact the outbox row (and whatever
      // idempotency state it carried — e.g. a create's checkpointed
      // created_remote_task) was still sitting there. Falling through to
      // the catch block below re-schedules a real retry instead of a false
      // "done".
      const { error: deleteError } = await supabase.from('google_tasks_outbox').delete().eq('id', row.id).eq('claimed_at', row.claimed_at)
      if (deleteError) throw deleteError
      drained++
    } catch (err) {
      if (err instanceof RowTaken) continue // the other drain reports it
      failed++
      const message = err instanceof Error ? err.message : String(err)
      logError(`Google Tasks outbox drain failed: ${message}`, { taskId: row.task_id, operation: row.operation })
      const attempts = row.attempts + 1
      const backoffSeconds = Math.min(3600, 30 * 2 ** attempts) // capped exponential backoff
      await supabase
        .from('google_tasks_outbox')
        .update({
          attempts,
          last_error:    message,
          next_retry_at: new Date(Date.now() + backoffSeconds * 1000).toISOString(),
          claimed_at:    null, // release the claim so a later retry can pick it up again
        })
        .eq('id', row.id).eq('claimed_at', row.claimed_at)
    }
  }

  return { drained, failed }
}
