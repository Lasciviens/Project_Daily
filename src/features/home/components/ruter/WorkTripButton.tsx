import { Briefcase } from 'lucide-react'
import type { TripPattern } from '../../api/ruterApi'
import { Button } from '../../../../shared/ui'
import { useWorkTrip } from '../../../items/useWorkLog'
import { WORK_TRIP_WORD, workTripRequest, type WorkDirection } from '../../workTrip'

/**
 * "Going" / "Leaving" on a trip to or from the saved Work place (migration 222; owner, 07.12.2026: "Left time is when
 * the transport starts, went to job is when i arrive to work"): logs the trip's arrival as the day's In (at the office),
 * or its start as the day's Out. The toast says what it wrote, with Undo. Nothing for a trip more than a day ahead.
 */
export function WorkTripButton({ trip, direction }: { trip: Pick<TripPattern, 'departure' | 'arrival'>; direction: WorkDirection }) {
  const log = useWorkTrip()
  const request = workTripRequest(trip, direction)
  if (!request) return null
  const word = WORK_TRIP_WORD[direction]
  return (
    <Button size="sm" icon={<Briefcase />} tip={word.tip} data-tip={word.tip} loading={log.isPending} className="shrink-0"
      onClick={e => { e.stopPropagation(); void log.mutateAsync(request).catch(() => { /* the mutation said why */ }) }}>
      {word.label}
    </Button>
  )
}
