import { MenuItem, MenuItems } from '@headlessui/react'
import { ArrowRight, Check, ExternalLink, MapPin, Pencil, Trash2, Undo2, Ban } from 'lucide-react'
import { Struck, ToneDot, TonePill, Truncate } from '../../../shared/ui'
import { RowMenu } from '../../../shared/ui/RowMenu'
import { useTickedNow } from '../../../shared/hooks/useTickHold'
import { PlanThingButton } from '../../items/components/LinkedPlanChips'
import { useOpenPlan } from '../../items/usePlanThis'
import { passedPeriodLabel, resolveWishWindow, wishPeriodLabel } from '../wishRules'
import { SCHEDULED_TONE, WINDOW_TONE, WISH_PRIORITY_TONE } from '../wishTones'
import type { WishItem, WishStatus } from '../types'

interface Props {
  wish:      WishItem
  today:     string
  onEdit:    () => void
  onStatus:  (status: WishStatus) => void
  onDelete:  () => void
}

export function WishCard({ wish, today, onEdit, onStatus, onDelete }: Props) {
  const state    = resolveWishWindow(wish, today)
  const period   = state === 'passed' ? passedPeriodLabel(wish) : wishPeriodLabel(wish)
  const isDone   = wish.status === 'done'
  const isClosed = isDone || wish.status === 'dropped'
  const ticked   = useTickedNow(wish.id)
  const place    = [wish.city, wish.country].filter(Boolean).join(', ')
  // The same read as the Plan button's (one query): while the plan is open its chip says "Planned …" already.
  const planned  = !!useOpenPlan('wish', wish.id).data

  return (
    // The whole card opens the wish; its title is the button a keyboard reaches.
    <div onClick={e => { if (!(e.target as Element).closest('a, button, [role="menu"]')) onEdit() }}
      className={`card flex cursor-pointer flex-col gap-2 p-4 transition-opacity ${isClosed ? (ticked ? '' : 'opacity-60') : state === 'passed' ? 'opacity-80' : ''}`}>
      <div className="flex items-start gap-2">
        <ToneDot tone={WISH_PRIORITY_TONE[wish.priority]} className="mt-[7px]" />
        <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
          <span className="block text-ui font-semibold leading-snug text-fg">
            {wish.kind === 'place' && <MapPin aria-label="Place" className="mr-1 inline h-3.5 w-3.5 -translate-y-px text-fg-muted" />}
            <Struck done={isDone} now={ticked}>{wish.title}</Struck>
          </span>
          {wish.notes && <Truncate lines={2} className="mt-0.5 text-meta text-fg-muted">{wish.notes}</Truncate>}
        </button>

        {/* One menu at every width, so phones reach the same actions. */}
        <RowMenu label={`More for ${wish.title}`} className="-mr-1 -mt-1 shrink-0">{() => (
          <MenuItems anchor="bottom end"
            className="menu w-48 [--anchor-gap:4px]">
            <MenuItem>
              <button type="button" onClick={onEdit} className="menu-item"><Pencil aria-hidden className="h-4 w-4" /> Edit</button>
            </MenuItem>
            <MenuItem>
              {wish.status === 'dropped' ? (
                <button type="button" onClick={() => onStatus('idea')} className="menu-item"><Undo2 aria-hidden className="h-4 w-4" /> Put back</button>
              ) : (
                <button title="Drop — not any more" type="button" onClick={() => onStatus('dropped')} className="menu-item"><Ban aria-hidden className="h-4 w-4" /> Drop</button>
              )}
            </MenuItem>
            <div className="menu-sep" />
            <MenuItem>
              <button type="button" onClick={onDelete} className="menu-item is-danger"><Trash2 aria-hidden className="h-4 w-4" /> Delete</button>
            </MenuItem>
          </MenuItems>
        )}</RowMenu>
      </div>

      <div className="ml-4 flex flex-wrap items-center gap-1.5">
        {period && <TonePill tone={WINDOW_TONE[state]}>{period}</TonePill>}
        {wish.status === 'planned' && !planned && (
          <span title="A task was created from this wish — the wish stays here as the memory">
            <TonePill tone={SCHEDULED_TONE}><ArrowRight aria-hidden className="h-3 w-3" /> scheduled</TonePill>
          </span>
        )}
        {wish.status === 'dropped' && <TonePill tone="neutral">Not any more</TonePill>}
        {place && <span className="chip">{place}</span>}
        {wish.url && (
          <a href={wish.url} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 text-meta font-semibold text-accent-600 hover:text-accent-700">
            Link <ExternalLink aria-hidden className="h-3 w-3" />
          </a>
        )}
      </div>

      <div className="flex items-center gap-1 border-t border-line pt-1.5">
        <button type="button" onClick={() => onStatus(isDone ? 'idea' : 'done')}
          className="btn-ghost btn-sm flex-1 justify-center">
          {isDone ? <><Undo2 aria-hidden className="h-4 w-4" /> Reopen</> : <><Check aria-hidden className="h-4 w-4" /> Done</>}
        </button>
        {!isClosed && (
          // THE Plan helper: a new plan linked to the wish, or "Planned 28.11.2026" that opens its open plan.
          <PlanThingButton thing={{ kind: 'wish', id: wish.id, title: wish.title }} label="Plan it" variant="ghost"
            className="flex-1 justify-center text-accent-600" tip="Plan it — turn it into a real task — the wish stays on this list" />
        )}
      </div>
    </div>
  )
}
