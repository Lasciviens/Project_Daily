import { useTravelProfile, WALK_SPEED_MPS, type WalkPace } from '../../hooks/useTravelProfile'
import { SegmentedControl } from '../../../../shared/ui'

/** "about 4.7 km/h — a 400 m walk takes about 5 min" for a pace. */
function paceEffect(pace: WalkPace): string {
  const mps = WALK_SPEED_MPS[pace]
  const kmh = (mps * 3.6).toFixed(1)
  return `About ${kmh} km/h — a 400 m walk takes about ${Math.round(400 / mps / 60)} min.`
}

/** Walking pace, transfers and accessibility — applied to every route search (Transit settings, Settings → Places). */
export function TravelProfileFields() {
  const { profile, update: updateProfile } = useTravelProfile()
  return (
    <div className="space-y-3">
      <div>
        <p className="field-label">Walking pace</p>
        <SegmentedControl<WalkPace> fullWidth label="Walking pace" value={profile.walkPace} onChange={pace => updateProfile({ walkPace: pace })}
          options={[{ value: 'slow', label: 'Slow' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' }]} />
        <p className="mt-1.5 text-meta text-fg-muted">
          {paceEffect(profile.walkPace)} Every walk in a trip (to the stop, between platforms, to where you're
          going) is timed at this pace, so it changes when to leave and which changes are reachable. Slow leaves
          more time; Fast allows tighter changes.
        </p>
      </div>
      <div>
        <p className="field-label">Maximum transfers</p>
        <SegmentedControl fullWidth label="Maximum transfers" value={String(profile.maximumTransfers ?? 'any')} onChange={v => updateProfile({ maximumTransfers: v === 'any' ? null : Number(v) })}
          options={[{ value: 'any', label: 'No limit' }, { value: '0', label: '0' }, { value: '1', label: '1' }, { value: '2', label: '2' }]} />
      </div>
      <label className="flex min-h-[44px] items-center gap-2 text-body text-fg-2">
        <input
          type="checkbox"
          checked={profile.wheelchairAccessible}
          onChange={e => updateProfile({ wheelchairAccessible: e.target.checked })}
          className="rounded border-line-strong"
        />
        Wheelchair-accessible routes only
      </label>
    </div>
  )
}
