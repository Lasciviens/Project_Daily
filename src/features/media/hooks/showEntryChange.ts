import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { mapRowsInCache } from '../../../shared/query/cachePatch'
import type { UserMovieEntry, UserTVEntry } from '../types'

type Shown = Partial<Pick<UserMovieEntry, 'status' | 'rating' | 'is_favorite'> & Pick<UserTVEntry, 'status' | 'started_at' | 'finished_at'>>
const SHOWN: ReadonlySet<string> = new Set<keyof Shown>(['status', 'rating', 'is_favorite', 'started_at', 'finished_at'])

/**
 * A library title's change on the tap (THEME §7): the popup, the library and every strip read the same cached row. Only
 * what was asked for — never what the database makes of it (the watches, a rewatch's round, progress), and never the
 * note: a failed save would put the old one back over the words typed.
 */
export function showEntryChange(root: QueryKey) {
  return (qc: QueryClient, { id, patch }: { id: string; patch: object }) => {
    const asked = Object.fromEntries(Object.entries(patch).filter(([field]) => SHOWN.has(field)))
    mapRowsInCache(qc, root, new Set([id]), row => ({ ...row, ...asked }))
  }
}
