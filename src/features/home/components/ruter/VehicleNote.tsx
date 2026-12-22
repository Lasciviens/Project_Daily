import { useMemo } from 'react'
import { History, LocateFixed } from 'lucide-react'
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
}

/**
 * Where a departure's vehicle is now — "2 stops away · 3 min late · Few seats" — from Entur's Vehicle Positions
 * (docs/integrations/entur.md); for a run without a live vehicle (every Ruter run), where it was last recorded —
 * "2 stops away at 17:26". Nothing at all when neither is known, or the record is not fresh. Loaded with the transit
 * popup only (VehicleSlot), so Home's first download doesn't hold it.
 */
export default function VehicleNote({ calls, call, now = 0, active = false }: VehicleNoteProps) {
  const asked = useMemo(() => runsAsked(calls), [calls])
  const { data } = useVehicles(asked, { drive: !call && active })
  const run = runAt(call)
  const vehicle = run && data ? data.byRun[runKey(run)] : undefined
  // A live vehicle speaks for itself; a run without one may have its recorded stops (said with their time).
  const live = run && data && vehicle ? vehicleWords(run, vehicle, now, data.readAt) : null
  const words = run && data && !vehicle ? recordWords(run, data.records[runKey(run)], now, data.readAt) : live
  if (!words) return null
  const Icon = live ? LocateFixed : History
  // Each part stays whole: in a narrow row the last one moves to a second line instead of being cut.
  return (
    <span className="mt-0.5 flex min-w-0 items-start gap-1 text-micro leading-tight text-fg-2" data-vehicle-line={live ? 'live' : 'record'}
      title={live ? `From the vehicle, reported ${words.reported}` : `Its last recorded stop, not a live position · the run reported ${words.reported}`}>
      <Icon aria-hidden className="mt-0.5 h-3 w-3 shrink-0 text-fg-muted" />
      <span className="sr-only">{words.text}</span>
      <span aria-hidden className="flex min-w-0 flex-wrap gap-x-1">
        {words.parts.map((part, i) => (
          <span key={part} className="whitespace-nowrap">{part}{i < words.parts.length - 1 && ' ·'}</span>
        ))}
      </span>
    </span>
  )
}
