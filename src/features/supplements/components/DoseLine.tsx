import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { AlarmClock, Check, CheckCircle2, Circle, CircleSlash, Clock, PauseCircle, Pencil, Undo2, SkipForward, TriangleAlert } from 'lucide-react'
import { Button, MetaLine, Truncate, cx } from '../../../shared/ui'
import { useTickedNow } from '../../../shared/hooks/useTickHold'
import { doseWhen, type Dose, type LocalNow } from '../supplementDoses'
import { MoreButton } from '../../../shared/ui/RowMenu'

export interface DoseActions {
  take:      (d: Dose) => void
  takeAt:    (d: Dose) => void
  skip:      (d: Dose) => void
  unskip:    (d: Dose) => void
  snooze:    (d: Dose) => void
  untake:    (d: Dose) => void
  edit:      (d: Dose) => void
  pause:     (d: Dose) => void
}

const ICON: Record<Dose['status'], { icon: typeof Circle; className: string; label: string }> = {
  taken:    { icon: CheckCircle2, className: 'text-success', label: 'Taken' },
  skipped:  { icon: CircleSlash, className: 'text-fg-faint', label: 'Skipped' },
  due:      { icon: Circle, className: 'text-warn', label: 'Due' },
  upcoming: { icon: Clock, className: 'text-fg-faint', label: 'Later' },
  missed:   { icon: TriangleAlert, className: 'text-danger', label: 'Missed dose' },
}

/**
 * One dose on the Supplement card: "Kreatin 5 g · 08:00 · due 2 h ago
 * [Take] [Skip] ⋯" — taken ones read "taken 08:12". The name opens the
 * schedule; the ⋯ menu holds the rest (snooze, taken at…, pause …). A tap
 * shows at once; its mark is a shade lighter until it is stored.
 */
export function DoseLine({ dose, now, actions, saving, kcal }: {
  dose: Dose
  now: LocalNow
  actions: DoseActions
  /** A write of this dose is on its way. */
  saving?: boolean
  /** The taken line's kcal (shown when above 0). */
  kcal?: number | null
}) {
  const { icon: Icon, className: iconClass, label: stateLabel } = ICON[dose.status]
  const ticked = useTickedNow(dose.key)
  // Take is a button once the dose is due (or was missed); before, it waits in the menu.
  const takeable = dose.status === 'due' || dose.status === 'missed'
  // Nothing more about this dose is offered while its last write is on its way: a second one could land before it.
  const state = saving ? null : dose.status
  const early = state === 'upcoming' && dose.date === now.date
  const when = doseWhen(dose, now)
  // A taken dose says what was taken, whatever the schedule's dose is now.
  const label = dose.takenLabel ?? dose.label
  const meta = [dose.time, when, dose.status === 'taken' && kcal != null && kcal > 0 && `${Math.round(kcal)} kcal`]

  const items: { label: string; icon: typeof Circle; run: () => void; danger?: boolean }[] = []
  items.push({ label: 'Edit schedule', icon: Pencil, run: () => actions.edit(dose) })
  if (early) items.push({ label: 'Take now', icon: Check, run: () => actions.take(dose) })
  if (state === 'due') items.push({ label: 'Snooze 1h', icon: AlarmClock, run: () => actions.snooze(dose) })
  // A narrow card has no room for the Skip button: it is always here too.
  if (state === 'due') items.push({ label: 'Skip', icon: SkipForward, run: () => actions.skip(dose) })
  if (state === 'due' || state === 'missed' || early) items.push({ label: 'Taken at another time', icon: Clock, run: () => actions.takeAt(dose) })
  if (early || state === 'missed') items.push({ label: 'Skip', icon: SkipForward, run: () => actions.skip(dose) })
  if (state === 'skipped') items.push({ label: 'Undo skip', icon: Undo2, run: () => actions.unskip(dose) })
  if (dose.date >= now.date) items.push({ label: 'Pause', icon: PauseCircle, run: () => actions.pause(dose) })
  // It takes the diary line away: red and last, as a Delete.
  if (state === 'taken') items.push({ label: 'Not taken', icon: Undo2, run: () => actions.untake(dose), danger: true })

  return (
    <li className="flex items-center gap-2 py-1 pl-4 pr-2">
      <span className={cx('flex shrink-0', dose.status === 'taken' && ticked && 'motion-check-pop', saving ? 'is-saving' : 'may-save')}>
        <Icon aria-label={stateLabel} className={cx('h-4 w-4', iconClass)} />
      </span>
      <button type="button" onClick={() => actions.edit(dose)}
        className="flex min-h-[40px] min-w-0 flex-1 flex-col justify-center text-left transition-colors hover:text-accent-600 @[34rem]:flex-row @[34rem]:items-center @[34rem]:justify-start @[34rem]:gap-2">
        <Truncate fullText={`${dose.title} ${label}`} className={cx('text-body', dose.status === 'skipped' || dose.status === 'taken' ? 'text-fg-2' : 'text-fg')}>
          {dose.title} <span className="tabular-nums text-fg-muted">{label}</span>
        </Truncate>
        <MetaLine items={meta} className={cx('shrink-0 text-meta tabular-nums',
          dose.status === 'missed' ? 'text-danger' : dose.status === 'due' ? 'text-warn' : 'text-fg-muted')} />
      </button>
      {takeable && (
        <Button size="sm" icon={<Check />} disabled={saving} onClick={() => actions.take(dose)} className="shrink-0 !px-2.5"
          aria-label={`Take ${dose.title} ${dose.label}`}>
          Take
        </Button>
      )}
      {dose.status === 'due' && (
        <Button size="sm" variant="ghost" disabled={saving} onClick={() => actions.skip(dose)} className="hidden shrink-0 !px-2 text-fg-muted @[28rem]:inline-flex"
          aria-label={`Skip ${dose.title} today`}>
          Skip
        </Button>
      )}
      <Menu>
        <MenuButton as={MoreButton} label={`More for ${dose.title} ${dose.time}`} className="shrink-0" />
        <MenuItems anchor={{ to: 'bottom end', gap: 6, padding: 12 }} className="menu z-toast min-w-[11rem]">
          {items.map(i => (
            <div key={i.label} className="contents">
              {i.danger && <div className="menu-sep" role="separator" />}
              <MenuItem>
                <button type="button" onClick={i.run} className={cx('menu-item', i.danger && 'is-danger')}>
                  <i.icon aria-hidden className="h-4 w-4 shrink-0" />{i.label}
                </button>
              </MenuItem>
            </div>
          ))}
        </MenuItems>
      </Menu>
    </li>
  )
}
