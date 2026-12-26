import { useMemo } from 'react'
import { Arrived } from '../../../../shared/ui/Arrived'
import { Flame, Footprints, Heart, HeartPulse, Moon, Scale } from 'lucide-react'
import { Cell, FIGURES_3, Fig, StatBox as Panel, StatEmpty as Empty, StatNote as Sub, StatValue as Big } from './cellKit'
import { HeadingLink } from '../../../../shared/components/HeadingLink'
import { formatSleepHours as fmtHrs } from '../../../health/healthAggregate'
import { makeWindow } from '../../../health/healthWindowStats'
import { useEnergyWindow, useHeartWindow, useMetricWindow, useSleepWindow } from '../../../health/hooks/useHealthWindow'
import { useLatestBodyweight } from '../../../health/hooks/useBodyweight'
import { BODYWEIGHT_SOURCE_LABEL } from '../../../health/bodyweight'
import { nightEndingOn, nightMissingText, nightNoun } from '../../../health/healthDateLabels'
import { todayStr } from '../../../../shared/utils/dateUtils'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { num } from '../../../../shared/utils/number'
import { LOOK } from '../../../../shared/look'

// A health glance: one box each — Sleep, Steps, Energy, Heart, Weight — in a
// grid that wraps to the cell's width (owner, 16.10.2026: "Not horizontal.
// Make them in a box"; it was a sideways snap strip), for the day Daily is showing. Every number comes
// from the same window hooks as the Health page's Day view (one day, same
// rules, same cache), so the two can't disagree; the weight is the one merged
// bodyweight series (smart scale + Hevy + Apple Health).

const round = (n: number, d = 0) => { const p = 10 ** d; return Math.round(n * p) / p }


export function HealthCard({ date }: { date: string }) {
  const today = todayStr()
  const win = useMemo(() => makeWindow(date, date, today), [date, today])
  const isToday = date === today

  const sleep = useSleepWindow(win)
  const steps = useMetricWindow('step_count', win)
  const energy = useEnergyWindow(win)
  const heart = useHeartWindow(win)
  const weight = useLatestBodyweight(date)

  // The night that ended on this day (filed under the wake-up date) — never an older one.
  const night = nightEndingOn(sleep.nights, date)?.total ?? null
  const stepVal = steps.summary.value
  const active = energy.activeSummary.value
  const hr = heart.daily.find(d => d.date === date)
  const w = weight.data

  return (
    <Cell icon={<HeartPulse />} title="Health" action={<HeadingLink to={`/health?date=${date}&period=day`}>Health</HeadingLink>}
      figures={sleep.isLoading || steps.isLoading ? undefined : night == null && stepVal == null ? 'No data' : <>
        {night != null && <><Fig>{fmtHrs(night)}</Fig> sleep</>}{night != null && stepVal != null && ' · '}{stepVal != null && <><Fig>{num(round(stepVal))}</Fig> steps</>}
      </>}>

      {/* Explicit column counts by the cell's own width (Daily's board never auto-fills): 2 · 3 · 5. */}
      <div className="@container">
      <div className={LOOK === 'a' ? FIGURES_3 : 'grid grid-cols-2 gap-2 @[25rem]:grid-cols-3 @[40rem]:grid-cols-5'}>
        <Panel icon={<Moon aria-hidden />} label="Sleep">
          {night != null
            ? (<><Big>{fmtHrs(night)}</Big><Sub>{nightNoun(date, today)}</Sub></>)
            : <Empty loading={sleep.isLoading} text={nightMissingText(date, today)} />}
        </Panel>
        <Panel icon={<Footprints aria-hidden />} label="Steps">
          {stepVal != null ? (<><Big>{num(round(stepVal))}</Big><Sub>{isToday ? 'steps so far' : 'steps'}</Sub></>) : <Empty loading={steps.isLoading} />}
        </Panel>
        <Panel icon={<Flame aria-hidden />} label="Energy">
          {active != null ? (<><Big>{round(active)}</Big><Sub>active kcal{isToday ? ' so far' : ''}</Sub></>) : <Empty loading={energy.isLoading} />}
        </Panel>
        <Panel icon={<Heart aria-hidden />} label="Heart">
          {hr?.avg != null ? (
            <>
              <Big>{round(hr.avg)}</Big>
              <Sub>avg{hr.min != null && hr.max != null ? ` · ${round(hr.min)}–${round(hr.max)}` : ''} bpm</Sub>
            </>
          ) : <Empty loading={heart.isLoading} />}
        </Panel>
        {/* The fifth box fills its row (2 and 3 columns leave one or two cells free). */}
        <Panel icon={<Scale aria-hidden />} label="Weight" className="col-span-2 @[40rem]:col-span-1">
          {w ? (
            <>
              <Big><Arrived id="weight" value={isToday ? `${w.date} ${w.kg}` : null}>{round(w.kg, 1)}</Arrived></Big>
              <Sub>kg · {formatDate(w.date)}{LOOK === 'a' && ` · ${BODYWEIGHT_SOURCE_LABEL[w.source]}`}</Sub>
              {LOOK !== 'a' && <p className="text-micro text-fg-faint">{BODYWEIGHT_SOURCE_LABEL[w.source]}</p>}
            </>
          ) : <Empty loading={weight.isLoading} />}
        </Panel>
      </div>
      </div>
    </Cell>
  )
}
