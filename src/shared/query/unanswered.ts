import type { Query } from '@tanstack/react-query'
import { notReached } from '../outbox/rules'
import { isDatabaseFailure } from './readTrouble'

// A refresh nobody answered changes nothing: what was read before stays on the screen, and in the device's copy, as it does
// without a connection. The cache would call such a query failed: the day's plan went from the page three seconds after it
// was opened, though it was there (tried 29.12.2026), and the next copy on the device was written without it.

/** For the query cache's `onError`: back to "read, but out of date". Only where nobody answered; the database's own no stays one. */
export function keepWhatWasRead(error: unknown, query: Pick<Query<unknown, unknown, unknown>, 'state' | 'setState'>): void {
  const { state } = query
  if (state.data === undefined || !isDatabaseFailure(error) || !notReached(error)) return
  // The failure's reason stays on it until a read succeeds: `unanswered` tells by it. Not counted as a read either, so no
  // form takes the old row for a fresh one (useFirstLoaded).
  query.setState({ ...state, status: 'success', error: null, errorUpdateCount: state.errorUpdateCount - 1, isInvalidated: true })
}

/** What a query shows was read before, and nobody answered when it was asked for anew. A popup must not say "no longer exists" then. */
export const unanswered = (q: { isSuccess: boolean; isFetching: boolean; failureReason: unknown }): boolean =>
  q.isSuccess && !q.isFetching && q.failureReason != null
