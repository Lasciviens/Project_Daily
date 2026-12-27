import { useQuery } from '@tanstack/react-query'
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue'
import { useOnline } from '../../shared/hooks/useOnline'
import { useTodayStr } from '../../shared/hooks/useToday'
import { qk, STALE } from '../../shared/query'
import { NOT_THE_PAGE } from '../../shared/query/readTrouble'
import { asked, SEARCH_FROM, staysFor, type SearchRow } from './searchRules'
import { searchEverything } from './searchApi'

/** How long after the last key the database is asked. */
const SETTLES_MS = 200

export interface AppSearch {
  /** What was found; null: no answer to show (still on its way, no connection, failed, or a database without 257). */
  rows: SearchRow[] | null
  /** The answer on screen is an earlier search's, or there is none yet. */
  waiting: boolean
  /** Why there is no answer. */
  trouble: 'offline' | 'failed' | null
  again: () => void
  asking: boolean
}

/**
 * "Search everything" for what is typed. Each search is a query of its own: an older answer never lands over a newer one (its
 * call is even given up), and the last one stays on screen while the next is on its way. Nothing of it goes to the device
 * (persistRules.NEVER_KEPT) and it leaves the memory soon after.
 */
export function useAppSearch(typed: string, on: boolean): AppSearch {
  const today = useTodayStr()
  const online = useOnline()
  const now = asked(typed)
  const settled = useDebouncedValue(now, SETTLES_MS)
  const q = useQuery({
    queryKey: qk.search.everything(settled, today),
    queryFn: ({ signal }) => searchEverything(settled, today, signal),
    enabled: on && settled.length >= SEARCH_FROM,
    placeholderData: (last, of) => (staysFor(of?.queryKey[1] as string | undefined, settled) ? last : undefined),
    // Always read again: a task added a moment ago is found.
    staleTime: 0, gcTime: STALE.short,
    // The search says it itself, in its own line.
    meta: NOT_THE_PAGE,
  })
  const mine = now === settled || staysFor(settled, now)
  const rows = mine ? q.data ?? null : null
  const answered = now === settled && !q.isPlaceholderData && (q.isSuccess || q.isError)
  const offline = !online && (rows === null || q.isPlaceholderData || now !== settled)
  return {
    rows: offline ? null : rows,
    waiting: !offline && !answered,
    trouble: offline ? 'offline' : now === settled && q.isError ? 'failed' : null,
    again: () => { void q.refetch() }, asking: q.isFetching,
  }
}
