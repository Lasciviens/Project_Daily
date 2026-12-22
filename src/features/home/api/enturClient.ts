// How the app names itself to Entur, and Entur's 429 rule — shared by every Entur read in the browser
// (ruterApi.ts: Journey Planner and place search; vehicleApi.ts: Vehicle Positions). Import-free.
// Docs: docs/integrations/entur.md → How we authenticate.

/** How every request to Entur names this app (`ET-Client-Name`, `<company>-<application>`). */
export const ENTUR_CLIENT = 'lasciviens-project-daily'

/**
 * Entur answered 429. Its rule (Journey Planner → Rate limiting): no retry after a quota 429 — wait for the quota's
 * window. A browser can't tell a quota 429 from a spike arrest (the headers that say which, and until when, aren't
 * exposed to a page), so no 429 is retried and a polling read waits a whole window before it asks again.
 */
export class EnturBusy extends Error {
  constructor() { super('Rate limited — wait a moment and try again') }
}

/** The app's usual one retry (queryClient.ts), but never after a 429. */
export const enturRetry = (failures: number, error: Error): boolean => !(error instanceof EnturBusy) && failures < 1

/** The quota window seen on live answers (`rate-limit-range: PT2M`): how long a polling read waits after a 429. */
export const ENTUR_QUOTA_WAIT_MS = 2 * 60_000

/** A polling read's pace: `ms`, or one quota window after a 429. */
export const enturPace = (ms: number) => (query: { state: { error: Error | null } }): number =>
  query.state.error instanceof EnturBusy ? ENTUR_QUOTA_WAIT_MS : ms
