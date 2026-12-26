import type { EntityModalProps } from '../../../shared/modals/types'
import { EntityModalPending, useFirstLoaded } from '../../../shared/modals'
import { useSubscription } from '../hooks/useSubscriptions'
import { SubscriptionSheet } from '../components/SubscriptionSheet'

/** `subscription`: edit one subscription, loaded by id (a renewal's notice opens it). */
export function SubscriptionEntityModal({ request, onClose }: EntityModalProps<'subscription'>) {
  const query = useSubscription(request.id)
  const sub = useFirstLoaded(query.data, query)
  if (!sub) return <EntityModalPending query={query} what="subscription" size="sm" onClose={onClose} />
  return <SubscriptionSheet open sub={sub} onClose={onClose} />
}
