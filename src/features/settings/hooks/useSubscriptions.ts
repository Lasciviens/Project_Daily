import { queryOptions, useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk, STALE } from '../../../shared/query'
import { createSubscription, fetchSubscriptions, updateSubscription } from '../api/subscriptionsApi'
import type { ServiceSubscription, SubscriptionInput } from '../subscriptionRules'
import { useCurrencyRates } from '../../home/hooks/useCurrencyRates'

export const subscriptionsQuery = () => queryOptions({ queryKey: qk.subscriptions.list(), queryFn: fetchSubscriptions, staleTime: STALE.default })

export function useSubscriptions() {
  return useQuery(subscriptionsQuery())
}

/** One subscription by id (null once the list has loaded without it). */
export function useSubscription(id: string) {
  return useQuery({ ...subscriptionsQuery(), select: (rows: ServiceSubscription[]) => rows.find(s => s.id === id) ?? null })
}

export function useSaveSubscription() {
  return useMutationWithFeedback({
    action: 'save_subscription',
    successMessage: (_r: unknown, v: { id?: string }) => (v.id ? 'Subscription saved' : 'Subscription added'),
    mutationFn: ({ id, input }: { id?: string; input: SubscriptionInput }) => (id ? updateSubscription(id, input) : createSubscription(input)),
    // A moved day or one switched off archives its renewal notice in the database (254): the bell is read again.
    invalidates: [qk.subscriptions.all, qk.notifications.all],
  })
}

export function useDeleteSubscription() {
  return useRowsDelete({ table: 'service_subscriptions', action: 'delete_subscription', invalidates: [qk.subscriptions.all, qk.notifications.all], cache: qk.subscriptions.all })
}

/**
 * Open Exchange Rates (X per 1 USD) for converting subscription prices —
 * the Home currency widget's own query and cache (one hour, no focus
 * refetch), so Settings adds no extra API calls. Null until loaded or when
 * the rates can't be fetched (no OXR key, offline); callers then show
 * prices in their own currency only.
 */
export function useSubscriptionRates(enabled = true): { rates: Record<string, number> | null; date: string | null; failed: boolean } {
  const q = useCurrencyRates({ enabled })
  return { rates: q.data?.rawRates ?? null, date: q.data?.date ?? null, failed: q.isError }
}
