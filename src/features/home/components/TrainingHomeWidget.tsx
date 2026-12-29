import { useState } from 'react'
import { Dumbbell, ChevronRight, Flame } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { Skeleton, EmptyLine, Truncate, AnimatedNumber } from '../../../shared/ui'
import { Arrived } from '../../../shared/ui/Arrived'
import { formatDurationSeconds, formatDurationMinutes } from '../../../shared/utils/formatDuration'
import { useTrainingWeekStreak, useWeekPlanned, useWeekTrainingStats } from '../hooks/useWeekTrainingStats'
import { useTodayStr } from '../../training/hooks/useTrainingSessions'
import { useNextTrainingSession } from '../../training/hooks/useNextTrainingSession'
import { useWidgetState } from '../hooks/useWidgetState'
import { WidgetShell } from './WidgetShell'
import { GlanceCarousel, type GlanceScreen } from './GlanceCarousel'
import { TrainingGlanceArt } from './glanceMotifs'
import { TileDetail } from './TileDetail'
import { useTilePopup } from '../hooks/useTilePopup'
import { formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { dayName } from '../../../shared/utils/dayWords'

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="min-w-0 flex-1 rounded-control bg-surface-2 px-1 py-2 text-center">
      <div className="text-lead font-bold tabular-nums text-fg">{value}</div>
      <div className="mt-0.5 text-micro text-fg-muted">{label}</div>
    </div>
  )
}

const dayLabel = (iso: string) => formatWeekdayDate(iso)

/** This week's sessions (Hevy + Strava) and the last workout, which opens its detail. */
export function TrainingHomeWidget() {
  const ws = useWidgetState('training', { mobileCollapsed: true })
  return (
    <WidgetShell title="Training" icon={<Dumbbell />} ws={ws} link={{ to: '/training', page: 'Training' }}>
      <TrainingSummary />
    </WidgetShell>
  )
}

/** The widget's body — also what the glance tile opens on a wide Home. */
function TrainingSummary() {
  const stats = useWeekTrainingStats()
  const modal = useEntityModal()
  const w = stats.lastWorkout
  const workoutSeconds = w?.start_time && w.end_time ? (new Date(w.end_time).getTime() - new Date(w.start_time).getTime()) / 1000 : null

  return (
    <>
      {stats.isLoading ? (
        // The stats and the last workout's row, as loaded: the cards under this one keep their place.
        <div className="space-y-3">
          <div className="flex gap-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-14 flex-1" />)}</div>
          <Skeleton className="h-11" rounded="rounded-row" />
        </div>
      ) : !stats.hasData ? (
        <EmptyLine>No training yet. Sync Hevy or connect Strava in Settings → Subscriptions.</EmptyLine>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Stat value={stats.sessions} label="this week" />
            {stats.minutes > 0 && <Stat value={formatDurationMinutes(stats.minutes)} label="trained" />}
            {stats.km > 0 && <Stat value={stats.km.toFixed(1)} label="km (Strava)" />}
          </div>
          {w && (
            <button
              type="button"
              onClick={() => modal.open({ kind: 'training-session', workoutId: w.id })}
              className="row row-interactive -mx-3 w-[calc(100%+1.5rem)] border-t border-line text-left"
            >
              <span className="min-w-0 flex-1">
                <Truncate className="text-body font-medium text-fg"><Arrived id="workout" value={w.id}>{w.title}</Arrived></Truncate>
                <span className="block text-meta tabular-nums text-fg-muted">
                  Last workout · {stats.lastWorkoutAt ? dayLabel(stats.lastWorkoutAt) : ''}
                  {workoutSeconds ? ` · ${formatDurationSeconds(workoutSeconds)}` : ''}
                </span>
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
            </button>
          )}
        </div>
      )}
    </>
  )
}

/** One short line under the streak (it must fit beside the flame on a phone). */
function streakLine(weeks: number, thisWeek: number): string {
  if (weeks === 0) return 'Train to start one'
  return thisWeek > 0 ? 'Keep it burning' : `Train to hit ${weeks + 1}`
}

/** "Today 16:00" / "Tomorrow" / "Wed 08.10.2026 18:00"; a missed one still open "Open since Mon 28.12.2026", as Training
 *  says it, never its past time. */
function nextWhen(date: string, time: string | null, today: string): string {
  if (date < today) return `Open since ${formatWeekdayDate(date)}`
  const day = dayName(date, today)
  return time ? `${day} ${time}` : day
}

/**
 * The training glance tile. `large` (the side track of Home's split laptop
 * board, 24rem wide): the first screen puts this week and the next session
 * beside the streak, in place of the streak and this-week screens.
 */
export function TrainingTile({ large = false }: { large?: boolean }) {
  const stats = useWeekTrainingStats()
  const streak = useTrainingWeekStreak()
  const { data: next } = useNextTrainingSession()
  const { planned, isLoading: plannedLoading } = useWeekPlanned()
  const today = useTodayStr()
  const popup = useTilePopup()
  const [open, setOpen] = useState(false)
  // "2 of 4": the planned sessions (weekCount); with none planned, every session of the week.
  const count = planned?.done ?? stats.sessions
  const w = stats.lastWorkout
  const workoutSeconds = w?.start_time && w.end_time ? (new Date(w.end_time).getTime() - new Date(w.start_time).getTime()) / 1000 : null
  const nextLine = next ? next.title : stats.hasData ? 'No session planned' : 'Nothing synced yet'

  const streakBody = (
    <div className="flex min-w-0 items-center gap-2.5">
      <Flame aria-hidden className={streak.weeks > 0 ? 'h-10 w-10 shrink-0 fill-star/25 text-star' : 'h-10 w-10 shrink-0 text-fg-faint'} strokeWidth={2.25} />
      <div className="min-w-0">
        <p className="flex items-baseline gap-1 leading-none">
          <span className="text-kpi font-bold tabular-nums text-fg"><AnimatedNumber value={streak.weeks} />{streak.capped ? '+' : ''}</span>
          <span className="text-meta font-semibold text-fg-2">{streak.weeks === 1 ? 'week' : 'weeks'}</span>
        </p>
        <Truncate className="mt-1 text-meta text-fg-muted">
          {streakLine(streak.weeks, stats.sessions)}
        </Truncate>
      </div>
    </div>
  )

  const opening: GlanceScreen[] = large
    ? [{
        key: 'overview',
        name: 'Streak & this week',
        body: (
          <div className="flex min-w-0 items-center gap-3">
            <div className="shrink-0">{streakBody}</div>
            <div className="min-w-0 flex-1 space-y-1 border-l border-line pl-3">
              <Truncate className="text-ui tabular-nums text-fg-muted">
                <span className="font-semibold text-fg">{count}{planned ? ` of ${planned.planned}` : ''}</span> this week{stats.minutes > 0 ? ` · ${formatDurationMinutes(stats.minutes)}` : ''}
              </Truncate>
              <Truncate className="text-meta tabular-nums text-fg-muted">
                {next ? `Next ${nextWhen(next.date, next.startTime, today)} · ${nextLine}` : nextLine}
              </Truncate>
            </div>
          </div>
        ),
      }]
    : [{
        // The first screen is the streak alone — big and motivating (owner).
        key: 'streak',
        name: 'Streak',
        body: streakBody,
      }]

  const screens: GlanceScreen[] = [
    ...opening,
    {
      key: 'next',
      name: 'Next session',
      body: (
        <div className="min-w-0 space-y-1">
          <Truncate className="text-ui font-semibold text-fg">{nextLine}</Truncate>
          {next && <Truncate className="text-meta tabular-nums text-fg-muted">{nextWhen(next.date, next.startTime, today)}</Truncate>}
        </div>
      ),
    },
  ]
  if (!large) {
    screens.push({
      key: 'week',
      name: 'This week',
      value: <span className="flex items-baseline gap-1"><AnimatedNumber value={count} />{planned ? <span className="text-meta font-medium text-fg-muted">of {planned.planned} sessions</span> : <span className="text-meta font-medium text-fg-muted">sessions</span>}</span>,
      hint: stats.minutes > 0 ? `${formatDurationMinutes(stats.minutes)}${stats.km > 0 ? ` · ${stats.km.toFixed(1)} km` : ''}` : 'Nothing logged yet this week',
    })
  }
  if (w) {
    screens.push({
      key: 'last',
      name: 'Last workout',
      body: (
        <div className="min-w-0 space-y-1">
          <Truncate className="text-ui font-semibold text-fg"><Arrived id="workout" value={w.id}>{w.title}</Arrived></Truncate>
          <Truncate className="text-meta tabular-nums text-fg-muted">
            {stats.lastWorkoutAt ? dayLabel(stats.lastWorkoutAt) : ''}{workoutSeconds ? ` · ${formatDurationSeconds(workoutSeconds)}` : ''}
          </Truncate>
        </div>
      ),
    })
  }

  return (
    <>
      <GlanceCarousel
        id="training"
        label="Training"
        icon={<Dumbbell />}
        art={<TrainingGlanceArt />}
        {...(popup ? { onClick: () => setOpen(true) } : { to: '/training' })}
        loading={stats.isLoading || plannedLoading}
        screens={screens}
      />
      {popup && (
        <TileDetail open={open} onClose={() => setOpen(false)} title="Training" to="/training" openLabel="Open Training">
          <TrainingSummary />
        </TileDetail>
      )}
    </>
  )
}
