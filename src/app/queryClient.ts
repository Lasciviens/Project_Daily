import { QueryClient } from '@tanstack/react-query'
import { STALE } from '../shared/query'
import { startQueryPersistence } from '../shared/query/persist'

// The app's one query client and the gate its reads wait behind. Its own module, so the start can use both
// before React has drawn anything (openedPageReads.ts) and the providers read the same ones.

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: STALE.default,
      // An answer nobody is looking at stays a day, so the device copy (persist.ts) holds the pages opened
      // lately and not only the one on screen when the app closed. The copy itself drops what is a week old.
      gcTime: STALE.day,
      retry: 1,
    },
  },
})

// The last answers this device kept are put back before the first page draws (shared/query/persist.ts).
let answersIn = false

/**
 * The gate every read waits behind: it opens when the kept answers are in (or there are none, or it took too
 * long) — with an expired stored session only once the real session is known. It also opens on a sign-out
 * and at the wait's cap, so a caller outside React asks who is signed in before it reads (startReadsRules.ts).
 */
export const answersRestored: Promise<void> = startQueryPersistence(queryClient).then(() => { answersIn = true })

/** Whether the gate has opened (the providers' first render). */
export const answersAreIn = (): boolean => answersIn
