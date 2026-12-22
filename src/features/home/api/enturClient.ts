// How the app names itself to Entur, and Entur's 429 rule — shared by every Entur read in the browser
// (ruterApi.ts: Journey Planner and place search; vehicleApi.ts: Vehicle Positions). Import-free.
// Docs: docs/integrations/entur.md → How we authenticate.

/** How every request to Entur names this app (`ET-Client-Name`, `<company>-<application>`). */
export const ENTUR_CLIENT = 'lasciviens-project-daily'

/**
 * Entur answered 429. Its rule (Journey Planner → Rate limiting): no retry after a quota 429 — wait for the quota's
 * window. A browser can't tell a quota 429 from a spike arrest (the headers that say which, and until when, aren't
 * exposed to a page), so no 429 is retried and nothing asks that service again for a whole window (`enturGate`).
 */
export class EnturBusy extends Error {
  constructor() { super('Rate limited — wait a moment and try again') }
}

/** The app's usual one retry (queryClient.ts), but never after a 429. */
export const enturRetry = (failures: number, error: Error): boolean => !(error instanceof EnturBusy) && failures < 1

/** The quota window seen on live answers (`rate-limit-range: PT2M`): how long a polling read waits after a 429. */
export const ENTUR_QUOTA_WAIT_MS = 2 * 60_000

/** Entur's services the browser asks; each has its own quota (seen live: separate counters), so each has its own wait. */
export type EnturService = 'journey' | 'geocoder' | 'vehicles'

// When each service may be asked again after a 429. It lives outside the queries on purpose: a query's own error
// state is lost when its key changes (another stop, a departure leaving the board, the popup reopened), and the next
// query would ask at once inside the same quota window. It holds times only — nothing of the account — so sign-out
// has nothing to clear; a reload forgets it.
const busyUntil: Partial<Record<EnturService, number>> = {}

/**
 * Called before every request to `service`: inside the wait after its 429 it throws `EnturBusy` and no request is
 * made — for a read that repeats by itself, a new query, and a person's tap on Retry alike (Entur: no retry after a
 * quota 429; the screen keeps the "Rate limited" message).
 */
export function enturGate(service: EnturService): void {
  if (Date.now() < (busyUntil[service] ?? 0)) throw new EnturBusy()
}

/** `service` answered 429: it is not asked again for one quota window. Returns the error to throw. */
export function enturBusy(service: EnturService): EnturBusy {
  busyUntil[service] = Date.now() + ENTUR_QUOTA_WAIT_MS
  return new EnturBusy()
}

/** A polling read's pace: `ms`, or one quota window after a 429. */
export const enturPace = (ms: number) => (query: { state: { error: Error | null } }): number =>
  query.state.error instanceof EnturBusy ? ENTUR_QUOTA_WAIT_MS : ms
