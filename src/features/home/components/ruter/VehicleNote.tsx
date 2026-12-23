import { useMemo } from 'react'
import { History, LocateFixed } from 'lucide-react'
import { HoverPeek } from '../../../../shared/components/HoverPeek'
import { recordWords, runAt, runKey, runsAsked, vehicleWords, type RawCall } from '../../api/vehicleRules'
import { useVehicles } from '../../hooks/useVehicles'

export interface VehicleNoteProps {
  /** Every departure on screen in this list: one question for all of them. */
  calls:   readonly (RawCall | undefined)[]
  /** The departure this line is about. Without one the component is the list's reader: it asks and draws nothing. */
  call?:   RawCall
  /** The list's clock (a line needs it: what it says expires). */
  now?:    number
  /** The reader's switch: the popup is open and this list is on screen. */
  active?: boolean
  /** The row above already shows the departure's delay (the board's struck-through time): the line leaves its own out. */
  delayShown?: boolean
}

/**
 * Where a departure's vehicle is now — "2 stops away · 3 min late · Few seats" — from Entur's Vehicle Positions
 * (docs/integrations/entur.md); for a run without a live vehicle (every Ruter run), where it was last recorded —
 * "2 stops away at 17:26". Nothing at all when neither is known, or the record is not fresh. The line is a peek
 * (THEME §5): a tap on touch, hover with a mouse or Enter says what it is and when the run reported. Loaded with the
 * transit popup only (VehicleSlot), so Home's first download doesn't hold it.
 */
export default function VehicleNote({ calls, call, now = 0, active = false, delayShown = false }: VehicleNoteProps) {
  const asked = useMemo(() => runsAsked(calls), [calls])
  const { data } = useVehicles(asked, { drive: !call && active })
  const run = runAt(call)
  const vehicle = run && data ? data.byRun[runKey(run)] : undefined
  // A live vehicle speaks for itself; a run without one may have its recorded stops (said with their time).
  const live = run && data && vehicle ? vehicleWords(run, vehicle, now, data.readAt, delayShown) : null
  const words = run && data && !vehicle ? recordWords(run, data.records[runKey(run)], now, data.readAt) : live
  if (!words) return null
  const Icon = live ? LocateFixed : History
  const what = live ? 'From the vehicle' : 'Its last recorded stop, not a live position'
  // Each part stays whole: in a narrow row the last one moves to a second line instead of being cut. The button is as
  // wide as its words; its tap area reaches 4px above and below the line, inside the row's own gaps.
  return (
    <span className="mt-0.5 flex min-w-0 text-micro leading-tight text-fg-2" data-vehicle-line={live ? 'live' : 'record'}>
      <HoverPeek
        label={`${words.text}: ${what.toLowerCase()}`}
        panelClassName="w-auto"
        className="relative flex min-w-0 items-start gap-1 rounded-sm text-left after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/50"
        trigger={(
          <>
            <Icon aria-hidden className="mt-0.5 h-3 w-3 shrink-0 text-fg-muted" />
            <span className="flex min-w-0 flex-wrap gap-x-1">
              {words.parts.map((part, i) => (
                <span key={part} className="whitespace-nowrap">
                  <span className="underline decoration-line-strong decoration-dotted underline-offset-2">{part}</span>
                  {i < words.parts.length - 1 && ' ·'}
                </span>
              ))}
            </span>
          </>
        )}
      >
        <p className="font-semibold text-fg">{what}</p>
        <p className="text-fg-muted">{live ? 'Reported' : 'The run reported'} {words.reported}</p>
      </HoverPeek>
    </span>
  )
}
