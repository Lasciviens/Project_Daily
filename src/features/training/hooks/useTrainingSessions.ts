import { useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { fetchStravaStatus } from '../api/trainingApi'
import { syncStravaActivities, disconnectStrava, exchangeStravaCode } from '../api/stravaApi'

export function useStravaStatus() {
  return useQuery({
    queryKey: qk.training.stravaStatus(),
    queryFn:  fetchStravaStatus,
    staleTime: STALE.hour,
  })
}

// Activities live under ['strava', …] and the connection status under
// ['training', …] — invalidating only ['training'] (the old behaviour) left
// every Strava list stale after a sync, connect or disconnect.
const STRAVA_TARGETS = [qk.strava.all, qk.training.all] as const

export function useSyncStrava() {
  return useMutationWithFeedback({
    action:         'sync_strava',
    loadingMessage: 'Syncing Strava activities…',
    successMessage: (data: Awaited<ReturnType<typeof syncStravaActivities>>) => `Synced ${data.synced} activities from Strava`,
    mutationFn:     syncStravaActivities,
    invalidates:    STRAVA_TARGETS,
  })
}

export function useDisconnectStrava() {
  return useMutationWithFeedback({
    action:         'disconnect_strava',
    loadingMessage: 'Disconnecting Strava…',
    successMessage: 'Strava disconnected',
    mutationFn:     disconnectStrava,
    invalidates:    STRAVA_TARGETS,
  })
}

/** Finishes the OAuth redirect: exchanges Strava's ?code= for tokens. */
export function useConnectStrava() {
  return useMutationWithFeedback({
    action:         'connect_strava',
    logPayload:     false,   // the input is an OAuth code
    loadingMessage: 'Connecting to Strava…',
    successMessage: (r: Awaited<ReturnType<typeof exchangeStravaCode>>) => `Connected as ${r.athlete_name ?? 'Strava athlete'}`,
    errorFallback:  'Strava connection failed',
    mutationFn:     (code: string) => exchangeStravaCode(code),
    invalidates:    STRAVA_TARGETS,
  })
}

// ─── Planned sessions ────────────────────────────────────────────────────────

// Today's local date, kept current across midnight — the one shared hook.
export { useTodayStr }

export const NEXT_SESSION_LOOKAHEAD_DAYS = 30

/** The days "the next session" reads on `today` (yyyy-MM-dd, both in): one range for every caller, so one read. */
export function nextSessionRange(today: string): { from: string; to: string } {
  return { from: today, to: shiftDateStr(today, NEXT_SESSION_LOOKAHEAD_DAYS) }
}
