import type { EntityModalProps } from '../../../shared/modals/types'
import { EntityModalPending, useFirstLoaded } from '../../../shared/modals'
import { useImportantDate } from '../hooks/useImportantDates'
import { ImportantDateSheet } from '../components/ImportantDateSheet'

/** `important-date`: edit one date, loaded by id; without an id, a new one. */
export function ImportantDateEntityModal({ request, onClose }: EntityModalProps<'important-date'>) {
  const id = request.id ?? null
  const query = useImportantDate(id)
  const date = useFirstLoaded(query.data, query)
  if (id && !date) return <EntityModalPending query={query} what="date" onClose={onClose} />
  return <ImportantDateSheet date={date ?? null} onClose={onClose} />
}
