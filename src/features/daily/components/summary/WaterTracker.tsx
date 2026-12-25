import { useState } from 'react'
import { Droplet, Undo2 } from 'lucide-react'
import { todayStr } from '../../../../shared/utils/dateUtils'
import { useWaterDay, useWaterUnsaved } from '../../hooks/useWater'
import { useAddWater, useUndoWater } from '../../hooks/useWaterWrites'
import { useDayTargets } from '../../hooks/useDayTargets'
import { litres } from '../../foodGlance'
import { Rolling } from '../../../../shared/ui'
import { DoneMark } from '../../../../shared/ui/DoneMark'

// Water tracker — daily ml total vs a goal (default 2 L). Quick +250/+500 ml
// taps + undo-last. Logs to water_log_entries (own table, never in the calorie
// ring). Used by Food · Today (Daily's Nutrition card had it too until it
// left the Personal page, 16.10.2026); Home's brief reads the same
// ['water', date] query key, so a tap shows there at once.

const BAR = 'h-full rounded-full bg-info bar-fill'

export function WaterTracker({ date }: { date: string }) {
  const { data } = useWaterDay(date)
  const ml = data ?? 0
  const unsaved = useWaterUnsaved(date)
  const { targets, isLoaded } = useDayTargets()
  const add  = useAddWater(date)
  const undo = useUndoWater(date)

  const goal = targets.water > 0 ? targets.water : 2000
  const pct = (v: number) => `${Math.min(Math.round((v / goal) * 100), 100)}%`
  const reached = ml >= goal

  const [otherOpen, setOtherOpen] = useState(false)
  const [other, setOther] = useState('')
  const addOther = () => {
    const n = Math.round(Number(other))
    if (!(n > 0 && n <= 3000)) return
    setOther('')
    setOtherOpen(false)
    // Not saved: the box is back with what was typed.
    add.mutate(n, { onError: () => { setOther(String(n)); setOtherOpen(true) } })
  }

  // Pace (today only): spread the goal evenly from 07:00 to 22:00.
  let behindBy = 0
  if (date === todayStr() && !reached) {
    const now = new Date()
    const frac = Math.min(Math.max((now.getHours() + now.getMinutes() / 60 - 7) / 15, 0), 1)
    behindBy = Math.round((goal * frac - ml) / 50) * 50
  }

  const chip = 'chip min-h-[44px] px-3 text-meta hover:bg-surface-hover disabled:opacity-40'

  return (
    <div className="@container flex flex-col gap-1.5 py-1">
      <div className="flex items-center justify-between gap-2 text-body">
        <span className="flex items-center gap-1.5 text-fg-muted"><Droplet className="h-3.5 w-3.5" aria-hidden /> Water</span>
        <span className="flex items-center gap-1 tabular-nums">
          <DoneMark done={reached} of={data == null || !isLoaded ? null : date} label="Goal reached" />
          <strong className="text-fg"><Rolling of={data == null ? null : date}>{litres(ml)}</Rolling></strong>
          <span className="text-fg-muted">/ {litres(goal)} L</span>
        </span>
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-surface-2">
        {/* A tap shows at once; the part not stored yet is a shade lighter. */}
        <div className="is-saving absolute inset-0"><div className={BAR} style={{ width: pct(ml) }} /></div>
        <div className={`${BAR} relative`} style={{ width: pct(ml - unsaved) }} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => add.mutate(250)} className={chip}>+250 ml</button>
        <button type="button" onClick={() => add.mutate(500)} className={chip}>+500 ml</button>
        {otherOpen ? (
          <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); addOther() }}>
            <input autoFocus value={other} onChange={e => setOther(e.target.value.replace(/\D/g, ''))} inputMode="numeric"
              placeholder="ml" aria-label="Water amount in ml" className="input w-[4.5rem] px-2 text-right tabular-nums"
              onKeyDown={e => { if (e.key === 'Escape') setOtherOpen(false) }} />
            <button type="submit" disabled={!(Number(other) > 0)} className={chip}>Add</button>
          </form>
        ) : (
          <button type="button" onClick={() => setOtherOpen(true)} className={chip}>Other</button>
        )}
        {/* Icon-only while the amount box is open, so the row never wraps on a phone. */}
        <button type="button" onClick={() => undo.mutate()} disabled={ml <= 0}
          className={`${chip} ml-auto`} aria-label="Undo last water"><Undo2 className="h-3.5 w-3.5" aria-hidden /><span className={otherOpen ? 'hidden @[30rem]:inline' : 'hidden @[20rem]:inline'}>Undo</span></button>
      </div>
      {behindBy >= 250 && (
        <p className="text-meta text-fg-muted tabular-nums">About {behindBy} ml behind pace for this time of day</p>
      )}
    </div>
  )
}
