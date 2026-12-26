import { confirmDelete } from '../../../shared/modals'
import { Inbox } from 'lucide-react'
import { Card, CardHeader, EmptyLine, RowList, TakeOffButton, TonePill, Truncate } from '../../../shared/ui'
import { formatDateTime } from '../../../shared/utils/dateFormat'
import { displayTitle } from '../opdsFeed'
import { useCancelDelivery, useDeleteDeliveryRow } from '../hooks/useBooks'
import type { BookDelivery } from '../types'
import { DELIVERY_LABEL, DELIVERY_TONE, megabytes } from './bookFormat'

/** Everything sent, newest first, with where each file is now. */
export function DeliveryList({ rows, loading }: { rows: BookDelivery[]; loading: boolean }) {
  const cancel = useCancelDelivery()
  const remove = useDeleteDeliveryRow()
  return (
    <Card padded={false}>
      <div className="px-4 pt-4"><CardHeader title="Inbox" icon={<Inbox />} subtitle="Kept until the Kobo has it, then 24 hours" /></div>
      {/* While it loads, the empty inbox's own line in grey: the usual answer, so the card under it doesn't move. */}
      {loading || rows.length === 0 ? (
        <EmptyLine className="px-4 pb-4"><span aria-hidden={loading || undefined} className={loading ? 'skeleton text-transparent' : undefined}>Nothing sent yet. Books you send appear here until the Kobo has them.</span></EmptyLine>
      ) : (
        <RowList as="ul" className="divide-y divide-line">
          {rows.map(d => {
            const done = d.status === 'expired' || d.status === 'cancelled'
            return (
              <li key={d.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Truncate className="text-body font-medium text-fg">{displayTitle(d)}</Truncate>
                  <p className="flex flex-wrap items-center gap-x-2 text-micro tabular-nums text-fg-muted">
                    <TonePill tone={DELIVERY_TONE[d.status]}>{DELIVERY_LABEL[d.status]}</TonePill>
                    <span>{megabytes(d.size_bytes)}</span>
                    <span>sent {formatDateTime(d.created_at)}</span>
                    {d.downloaded_at && <span>downloaded {formatDateTime(d.downloaded_at)}</span>}
                  </p>
                </div>
                {d.status === 'queued' && (
                  <TakeOffButton label={`Cancel ${displayTitle(d)}`} onClick={() => void confirmDelete({ title: `Take “${displayTitle(d)}” out of the Kobo inbox?`, message: 'The file is deleted before the Kobo fetches it.', confirmLabel: 'Take out', remove: () => cancel.mutateAsync(d), done: 'Removed from the Kobo inbox' })} />
                )}
                {done && (
                  <TakeOffButton label={`Remove ${displayTitle(d)} from the list`} onClick={() => void confirmDelete({ title: `Remove “${displayTitle(d)}” from the list?`, confirmLabel: 'Remove', remove: () => remove.mutateAsync(d.id), done: 'Removed from the list' })} />
                )}
              </li>
            )
          })}
        </RowList>
      )}
    </Card>
  )
}
