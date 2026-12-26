import { CalendarPlus, ChevronRight } from 'lucide-react'
import { Button, ListRow } from '../../../../shared/ui'
import { useEntityModal } from '../../../../shared/modals'
import { formatWeekdayDate } from '../../../../shared/utils/dateFormat'
import { formatDistance } from '../../setFormat'
import { usePlanThis } from '../../../items/usePlanThis'
import { coveredPlanNote, planRefOf, planStateWord } from '../../sessionRef'
import { dayMarkOf } from './monthGridModel'
import { StravaTypeIcon } from '../StravaIcons'
import { DayMarkGlyph, StravaBar } from './DayMarkGlyph'
import { planStartHHMM, workoutStartHHMM, type DaySession, type OpenPlan } from './calendarSessions'
import { getWorkoutDuration, isDayEmpty, type DayData } from './calendarModel'
import { formatDurationMinutes } from '../../../../shared/utils/formatDuration'

type Entry =
  | { kind: 'session'; at: string | null; session: DaySession }
  | { kind: 'plan'; at: string | null; open: OpenPlan }

const chevron = <ChevronRight aria-hidden className="h-4 w-4 text-fg-faint" />
const glyphSlot = 'grid w-4 place-items-center'

/**
 * The selected day under the month grid: one row per real session. A row
 * opens the session popup — the workout (what was lifted), or the plan (its
 * exercises and targets); changing a plan is behind that popup's ⋯. A plan a
 * workout covered is part of that workout's row, never a second row. A plan a
 * workout on ANOTHER day closed says so ("Done 26.11.2026") and opens that
 * workout; its ⟳ says it is the plan ("Planned session"), not a second training.
 */
export function DayDetailPanel({ day, dateStr, todayStr }: { day: DayData | null; dateStr: string; todayStr: string }) {
  const modal = useEntityModal()
  const plan = usePlanThis()
  if (!day) return null
  const canPlan = dateStr >= todayStr
  const empty = isDayEmpty(day)

  const entries: Entry[] = [
    ...day.sessions.map(session => ({ kind: 'session' as const, at: workoutStartHHMM(session.workout), session })),
    ...day.openPlans.map(open => ({ kind: 'plan' as const, at: planStartHHMM(open.plan), open })),
  ].sort((a, b) => (a.at ?? '99:99').localeCompare(b.at ?? '99:99'))

  const heading = formatWeekdayDate(dateStr, 'long')

  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3">
      <div className="flex min-h-[36px] flex-wrap items-center justify-between gap-2">
        <p className="text-body font-semibold text-fg">{heading}{dateStr === todayStr && <span className="font-normal text-fg-muted"> · Today</span>}</p>
        {canPlan && <Button size="sm" variant="ghost" className="ml-auto" icon={<CalendarPlus />} onClick={() => { void plan({ kind: 'training', date: dateStr }) }} tip="Plan a session">Plan</Button>}
      </div>

      {entries.map(e => {
        if (e.kind === 'session') {
          const w = e.session.workout
          const dur = getWorkoutDuration(w)
          // The same words as the popup this row opens (sessionRef.coveredPlanNote).
          const note = coveredPlanNote(e.session.plans, w, e.session.plannedElsewhere)
          return (
            <ListRow
              key={w.id}
              className="-mx-3"
              leading={<span className={glyphSlot}><DayMarkGlyph mark="done" /></span>}
              title={w.title}
              subtitle={[e.at, dur != null ? formatDurationMinutes(dur) : null, note].filter(Boolean).join(' · ')}
              trailing={chevron}
              onClick={() => modal.open({ kind: 'training-session', workoutId: w.id })}
            />
          )
        }
        const { plan, session, doneByOther } = e.open
        const ref = planRefOf(plan, dateStr)
        const mark = dayMarkOf({ sessions: [], openPlans: [e.open] }) ?? 'upcoming'
        const open = doneByOther ? () => modal.open({ kind: 'training-session', workoutId: doneByOther.workoutId })
          : ref ? () => modal.open({ kind: 'training-session', plan: ref }) : undefined
        return (
          <ListRow
            key={plan.id}
            className="-mx-3"
            leading={<span className={glyphSlot}><DayMarkGlyph mark={mark} /></span>}
            title={plan.kind === 'recurring'
              ? <><span role="img" title="Planned session" aria-label="Planned session">⟳</span> {plan.title}</>
              : plan.title}
            subtitle={[e.at, session.doneBy === 'activity' ? 'Done on Strava' : planStateWord(session.state, doneByOther ?? null)].filter(Boolean).join(' · ')}
            trailing={open ? chevron : undefined}
            onClick={open}
          />
        )
      })}

      {day.activities.map(a => (
        <ListRow
          key={a.id}
          className="-mx-3"
          leading={<span className="flex w-4 flex-col items-center gap-0.5"><StravaTypeIcon type={a.type} className="h-4 w-4 text-fg-muted" /><StravaBar /></span>}
          title={a.title}
          subtitle="Strava"
          meta={a.distance_meters ? formatDistance(a.distance_meters) : undefined}
        />
      ))}

      {empty && <p className="py-1 text-meta text-fg-muted">{canPlan ? 'Nothing planned yet.' : 'Nothing planned or logged.'}</p>}
    </div>
  )
}
