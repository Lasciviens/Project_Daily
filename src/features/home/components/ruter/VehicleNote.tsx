import { useMemo } from 'react'
import { LocateFixed } from 'lucide-react'
import { runAt, runKey, runsAsked, vehicleWords, type RawCall } from '../../api/vehicleRules'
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
 * (docs/integrations/entur.md). Nothing at all when no live vehicle is known for the run. Loaded with the transit
 * popup only (VehicleSlot), so Home's first download doesn't hold it.
 */
export default function VehicleNote({ calls, call, now = 0, active = false }: VehicleNoteProps) {
  const asked = useMemo(() => runsAsked(calls), [calls])
  const { data } = useVehicles(asked, { drive: !call && active })
  const run = runAt(call)
  const words = run && data ? vehicleWords(run, data.byRun[runKey(run)], now, data.readAt) : null
  if (!words) return null
  // Each part stays whole: in a narrow row the last one moves to a second line instead of being cut.
  return (
    <span className="mt-0.5 flex min-w-0 items-start gap-1 text-micro leading-tight text-fg-2" title={`From the vehicle, reported ${words.reported}`}>
      <LocateFixed aria-hidden className="mt-0.5 h-3 w-3 shrink-0 text-fg-muted" />
      <span className="sr-only">{words.text}</span>
      <span aria-hidden className="flex min-w-0 flex-wrap gap-x-1">
        {words.parts.map((part, i) => (
          <span key={part} className="whitespace-nowrap">{part}{i < words.parts.length - 1 && ' ·'}</span>
        ))}
      </span>
    </span>
  )
}
