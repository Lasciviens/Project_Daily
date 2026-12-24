import { create } from 'zustand'
import { supabaseSessionKey } from '../../../../../integrations/supabase/client'
import { fromKept, toKeep, type ScrapeQueue } from './tgScrapeQueueModel'

// The "Fix all" run and the owner's "None of these" answers. Kept on this
// device so a reload offers Resume from the same place: ids, counters and the
// short pick list — never a candidate's record or media list. It is the
// account's (its games): the copy carries the account's id and is read back
// only for that account, nothing is written once the session is gone, and
// sign-out removes it (src/security/accountState.ts clears the Games prefix
// this key is under). The call in flight is not kept; restoreQueue checks
// every field on the way back in.

export const SCRAPE_QUEUE_KEY = 'lasci.games.scrapeQueue'

interface QueueStore {
  queue: ScrapeQueue | null
  /** Games the owner answered "None of these" for: a new run does not ask again. */
  rejected: string[]
  update: (next: ScrapeQueue | null | ((q: ScrapeQueue | null) => ScrapeQueue | null)) => void
  setRejected: (ids: string[]) => void
}

// The signed-in account's id, read as security/storedSession.ts reads it — only the
// session's storage key is imported (no client, no query): importing storedSession
// itself from this lazy page splits it out of the app's first download (+0.2 kB on
// every page, measured 24.12.2026).
function storedSessionUserId(): string | null {
  try {
    const raw = supabaseSessionKey ? localStorage.getItem(supabaseSessionKey) : null
    const session = raw ? JSON.parse(raw) as { user?: { id?: unknown }; refresh_token?: unknown } | null : null
    const id = session?.user?.id
    return typeof id === 'string' && id && typeof session?.refresh_token === 'string' ? id : null
  } catch { return null }
}

// Every access guarded: private mode, quota or blocked storage just means no keeping.
function readKept(): Pick<QueueStore, 'queue' | 'rejected'> {
  try {
    return fromKept(JSON.parse(localStorage.getItem(SCRAPE_QUEUE_KEY) ?? 'null'), storedSessionUserId())
  } catch { return { queue: null, rejected: [] } }
}

export const useScrapeQueueStore = create<QueueStore>()(set => ({
  ...readKept(),
  update: next => set(s => ({ queue: typeof next === 'function' ? next(s.queue) : next })),
  setRejected: rejected => set({ rejected }),
}))

useScrapeQueueStore.subscribe((s, prev) => {
  if (s.queue === prev.queue && s.rejected === prev.rejected) return
  try {
    const keep = toKeep(storedSessionUserId(), s.queue, s.rejected)
    if (keep) localStorage.setItem(SCRAPE_QUEUE_KEY, JSON.stringify(keep))
  } catch { /* full or blocked */ }
})
