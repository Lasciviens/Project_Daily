import { QueryCache, QueryClient } from '@tanstack/react-query'
import { STALE } from '../shared/query'
import { storedSessionUserId } from '../security/storedSession'
import { startOutbox } from '../shared/outbox/door'
import { startQueryPersistence } from '../shared/query/persist'
import { isDatabaseFailure } from '../shared/query/readTrouble'
import { keepWhatWasRead } from '../shared/query/unanswered'
import { databaseOnBreak } from '../shared/net/dbBreak'
import { KEPT_WRITES } from './keptWrites'

// The app's one query client and the gate its reads wait behind. Its own module, so the start can use both
// before React has drawn anything (openedPageReads.ts) and the providers read the same ones.

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: keepWhatWasRead }),
  defaultOptions: {
    queries: {
      staleTime: STALE.default,
      // An answer nobody is looking at stays a day, so the device copy (persist.ts) holds the pages opened
      // lately and not only the one on screen when the app closed. The copy itself drops what is a week old.
      gcTime: STALE.day,
      // Once more, but not at a database on its break: that would be the same answer twice as often.
      retry: (failures, error) => failures < 1 && !(databaseOnBreak() && isDatabaseFailure(error)),
    },
  },
})

// The last answers this device kept are put back before the first page draws (shared/query/persist.ts).
let answersIn = false

/**
 * The gate every read waits behind: it opens when the kept answers are in (or there are none, or it took too
 * long). It also opens on a sign-out, so a caller outside React asks who is signed in before it reads
 * (startReadsRules.ts).
 */
export const answersRestored: Promise<void> = startQueryPersistence(queryClient)
  // What was tapped without a connection is shown on the kept answers before anything is read, and sent (shared/outbox).
  .then(() => startOutbox(queryClient, KEPT_WRITES, storedSessionUserId))
  .then(() => { answersIn = true })

/** Whether the gate has opened (the providers' first render). */
export const answersAreIn = (): boolean => answersIn
