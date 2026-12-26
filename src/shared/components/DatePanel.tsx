import { useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cx } from '../ui'
import { DateCalendar } from './DateCalendar'
import { TimeWheel } from './plan-modal/TimeWheel'

/** A day, a time of day, or both; '' where there is none. */
export interface Moment { date: string; time: string }

const ROUND = 'grid h-9 w-9 place-items-center rounded-full transition-colors disabled:opacity-40'

/**
 * What every date and time in the app is picked in (owner, 26.12.2026: "Second attachment is showing how all date
 * selection should look like. Go through all dates and do exact like this"): the month, a Time row where the value has a
 * time, Reset and ✓. `DatePopover` opens it under a field; a sheet that asks for nothing else holds it itself.
 * It keeps nothing: `value` is what is picked so far, `onPick` each change, `onDone` the ✓.
 */
export function DatePanel({ value, onPick, onDone, onReset, parts, first, min, max, extra, doneLabel = 'Done' }: {
  value: Moment
  onPick: (next: Moment) => void
  onDone: () => void
  /** Absent: there is nothing to go back to. */
  onReset?: () => void
  parts: 'date' | 'time' | 'both'
  /** With both: which it opens on. */
  first?: 'date' | 'time'
  min?: string
  max?: string
  /** One more way to answer, under the month ("No end"). */
  extra?: ReactNode
  /** What the ✓ does here, for its tip and a screen reader. */
  doneLabel?: string
}) {
  // The time's own wheel, in the month's place: under its chip on a field with both, at once on a time alone.
  const [clock, setClock] = useState(parts === 'time' || (parts === 'both' && first === 'time'))
  return (
    // On a low screen (a phone sideways) the month stands beside the rest, so that ✓ is always in view.
    <div className={cx('flex flex-col gap-2', parts !== 'time' && '[@media(max-height:500px)]:flex-row [@media(max-height:500px)]:items-end')}>
      {clock ? (
        <div className="flex flex-1 items-center justify-center">
          <TimeWheel label="Time" value={value.time || '12:00'} onChange={time => onPick({ ...value, time })} />
        </div>
      ) : (
        <DateCalendar value={value.date} min={min} max={max} onPick={date => onPick({ ...value, date })} />
      )}
      <div className={cx('flex flex-col gap-2', parts !== 'time' && '[@media(max-height:500px)]:w-40 [@media(max-height:500px)]:shrink-0')}>
        {parts === 'both' && (
          <div className="flex items-center justify-between pl-2.5 pr-1.5">
            <span className="text-title text-fg">Time</span>
            <button type="button" aria-expanded={clock} title={clock ? 'Back to the days' : 'Change the time'} onClick={() => setClock(c => !c)}
              className={cx('h-9 rounded-full px-3.5 text-title tabular-nums transition-colors', clock ? 'bg-accent-50 text-accent-600' : 'bg-surface-hover text-fg hover:text-accent-600')}>
              {value.time || '--:--'}
            </button>
          </div>
        )}
        {extra && <div className="flex flex-wrap justify-center gap-1.5 px-1.5">{extra}</div>}
        <div className="flex items-center justify-between px-1.5 pb-0.5">
          <button type="button" onClick={onReset} disabled={!onReset} className="h-9 rounded-full bg-canvas px-4 text-lead text-accent-600 transition-colors hover:bg-surface-hover disabled:text-fg-faint disabled:hover:bg-canvas">Reset</button>
          <button type="button" onClick={onDone} title={doneLabel} aria-label={doneLabel} className={cx(ROUND, 'bg-accent-500 text-on-accent hover:bg-accent-600')}>
            <Check className="h-5 w-5" strokeWidth={3} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}
