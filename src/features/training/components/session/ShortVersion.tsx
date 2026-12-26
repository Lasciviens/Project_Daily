import { useState } from 'react'
import { Send, Timer } from 'lucide-react'
import { ModalShell } from '../../../../shared/modals'
import { Button, TonePill, Truncate } from '../../../../shared/ui'
import { useSendShort, useShortSession } from '../../hooks/useShortSession'
import type { PlanRow } from '../../plan/sessionPlan'
import { shortWords, type ShortSession } from '../../plan/shortSession'
import type { HevyRoutine } from '../../types.hevy'

/**
 * For a day with little time (owner, 26.12.2026: "Do rest as well"): the same weights, fewer sets. Beside Send to Hevy on
 * Today and in a planned session, when there is something to make shorter. The tap only shows it; Send to Hevy in the
 * sheet puts it there as a routine of its own.
 */
export function ShortVersion({ routine, rows }: { routine: HevyRoutine; rows: readonly PlanRow[] }) {
  const [open, setOpen] = useState(false)
  const short = useShortSession(routine, rows)
  if (!short) return null
  return (
    <>
      <Button icon={<Timer />} tip="Short version: the same weights, fewer sets" onClick={() => setOpen(true)}>Short version</Button>
      <ShortSheet open={open} onClose={() => setOpen(false)} routine={routine} short={short} />
    </>
  )
}

function ShortSheet({ open, onClose, routine, short }: { open: boolean; onClose: () => void; routine: HevyRoutine; short: ShortSession }) {
  const send = useSendShort()
  const titles = new Map(short.rows.map(r => [r.templateId, r.title]))
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="sm"
      dismissible={!send.isPending}
      title={`${routine.title}, short`}
      subtitle={shortWords(short)}
      bodyClassName="px-4 pb-2 pt-1 sm:px-5"
      footer={(
        <div className="flex sm:justify-end">
          <Button
            variant="primary" icon={<Send />} loading={send.isPending}
            tip="Send to Hevy as a routine of its own: your real routine stays as it is"
            onClick={() => send.mutate({ id: routine.id, exercises: short.exercises, titleOf: id => titles.get(id) ?? 'An exercise' }, { onSuccess: onClose })}
          >
            Send to Hevy
          </Button>
        </div>
      )}
    >
      <ul>
        {short.rows.map(r => (
          <li key={`${r.templateId}-${r.order}`} className="flex min-h-[52px] items-center gap-3 border-t border-line py-2">
            <div className="min-w-0 flex-1">
              <Truncate lines={2} className={`text-body font-medium leading-snug ${r.keep > 0 ? 'text-fg' : 'text-fg-muted line-through'}`}>{r.title}</Truncate>
              <p className="text-meta tabular-nums text-fg-muted">{r.keep > 0 ? r.line : r.twice ? 'Left out: it is in the routine twice' : 'Left out today'}</p>
            </div>
            {r.keep > 0 && <TonePill tone="neutral" className="shrink-0">{r.keep} of {r.planned} sets</TonePill>}
          </li>
        ))}
      </ul>
      <p className="mt-3 rounded-row bg-surface-2 px-3 py-2.5 text-meta text-fg-2">Same weights, fewer sets. It counts as a done session, and it never counts as a worse one.</p>
    </ModalShell>
  )
}
