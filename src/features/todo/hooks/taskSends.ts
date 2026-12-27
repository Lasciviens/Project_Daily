import { toast, useCalendarStore } from '../../../app/store'
import { logError } from '../../../shared/utils/logError'
import { drainICloudSoon } from '../../calendar/areas/appleAreas'
import { ensureValidCalendarToken } from '../../calendar/api/calendarTokenSync'
import { googleTasksOutbox } from '../api/googleTasksSync'
import type { TaskStatus } from '../types'
import { changeStatusWithEffects, type StatusChange } from './taskEffects'

// A task's write with what follows it outside the app. Its own file: the hooks (useTodos) and a tap sent later from this
// device (keptTaskWrites) use the same.

// Best-effort: drain whatever migration 071's DB triggers just enqueued so a
// create/edit/toggle/delete still feels instant when Google is reachable.
// The outbox (populated atomically with the tasks write, not by this call)
// is the actual safety net — a failure here just means "will retry later",
// never a lost operation. The token goes through ensureValidCalendarToken:
// the stored one can be past its hour (a phone back from the background),
// and every call then failed with 401 instead of refreshing first. The outbox's
// code comes with the first drain, not with the app's start.
async function drainBestEffort(context: Record<string, unknown>): Promise<string | null> {
  if (!useCalendarStore.getState().accessToken) return null // Google not connected here
  try {
    const token = await ensureValidCalendarToken()
    if (!token) return 'Google sign-in expired: reconnect Google in Settings → Subscriptions'
    const { drainGoogleTasksOutbox } = await googleTasksOutbox()
    const { failed } = await drainGoogleTasksOutbox(token)
    return failed > 0 ? `${failed} Google Tasks sync operation(s) failed — will retry` : null
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError(`Google Tasks outbox drain failed: ${message}`, context)
    return message
  }
}

/**
 * Delivers the Google Tasks outbox in the background: the save is done and
 * reported as soon as the database answers (owner, 13.10.2026: "the UI keeps
 * me waiting while it saves"); Google follows a moment later. Concurrent
 * drains are safe (the outbox claim skips rows another drain holds).
 */
export function syncGoogleTasksSoon(context: Record<string, unknown>, warn = false): void {
  void drainBestEffort(context).then(err => {
    if (err && warn) toast.warning(`Google Tasks sync failed: ${err}`)
  })
}

/** Done, open or cancelled, with what it did to a linked plan's thing (211/216) and the background sends. */
export async function writeStatus(id: string, patch: { status: TaskStatus; completed_at?: string }, wasDone?: boolean, returns?: boolean): Promise<StatusChange> {
  const r = await changeStatusWithEffects(id, patch, wasDone, returns)
  syncGoogleTasksSoon({ taskId: id })
  // Its slot's Apple Calendar event gains or loses "✓ " (155): queued by the triggers, sent shortly.
  drainICloudSoon()
  return r
}
