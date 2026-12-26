import { useState, type ReactNode } from 'react'
import { Timer } from 'lucide-react'
import { Card, Skeleton, ToneDot, TonePill } from '../../../../shared/ui'
import { actionLabel, nextTargetUnavailableText } from '../../progress-engine/copy'
import { fmtTrainingDate } from '../../dateFormat'
import { ACTION_TONE } from '../../plan/actionTone'
import type { PlanRow } from '../../plan/sessionPlan'
import type { TrainingAlert } from '../../plan/nextSession'
import { changeReason, changeTarget, changesLabel, groupRows, stayNote } from '../../plan/sessionRows'
import { ExerciseRow } from './ExerciseRow'
import { TargetsInfo } from './TargetsInfo'

function fmtRest(seconds: number): string {
  if (seconds < 60) return `${seconds}s rest`
  const m = Math.floor(seconds / 60), s = seconds % 60
  return s ? `${m}m ${s}s rest` : `${m} min rest`
}

/** The line of an exercise that stays, or has no target yet: the engine's target, else what the routine plans. */
function stayLine(r: PlanRow): string {
  const planned = r.routineLoads ?? r.prescription
  const what = r.target ?? (planned ? `Planned ${planned}` : 'As planned in the routine')
  return r.restSeconds != null ? `${what} · ${fmtRest(r.restSeconds)}` : what
}

/** What a tap opens: the prescription, the rest, the engine's call and the last time. */
function RowDetail({ r }: { r: PlanRow }) {
  const d = r.decision
  return (
    <div className="flex flex-col gap-1.5 text-meta">
      <div className="flex flex-wrap items-center gap-1.5 text-fg-muted">
        {r.prescription && <span className="chip">{r.prescription}</span>}
        {r.restSeconds != null && <span className="inline-flex items-center gap-1"><Timer aria-hidden className="h-3.5 w-3.5" />{fmtRest(r.restSeconds)}</span>}
        {d && <TonePill tone={ACTION_TONE[d.currentAction]}>{actionLabel(d.currentAction, d.metricKind)}</TonePill>}
      </div>
      {r.target
        ? r.targetHeadline && <p className="text-fg-2">{r.targetHeadline}</p>
        : <p className="text-fg-muted">{d ? nextTargetUnavailableText(d) : 'No history for this exercise in your current program yet — this is the routine’s own plan.'}</p>}
      {r.lastSets && (
        <p className="text-fg-muted">
          Last time{r.lastDate ? ` (${fmtTrainingDate(r.lastDate + 'T12:00:00')})` : ''}:{' '}
          <span className="font-medium tabular-nums text-fg-2">{r.lastSets}</span>
        </p>
      )}
      {r.lastEffort?.note && r.lastEffort.text && (
        // Info tone for both: near the limit is not a problem to fix (sets 0–3 reps short of failure all build muscle).
        <p className="flex items-start gap-2 text-fg-2"><ToneDot tone="info" className="mt-1 shrink-0" />{r.lastEffort.text}</p>
      )}
    </div>
  )
}

function Group({ boxed, change = false, label, count, info = false, foot, children }: {
  /** A card of its own: the label is its title. */
  boxed: boolean; change?: boolean; label: string; count?: number; info?: boolean; foot?: string; children: ReactNode
}) {
  const inside = (
    <>
      <div className="mb-1 flex items-center gap-1.5"><p className={boxed ? 'text-lead font-semibold text-fg' : 'section-label'}>{label}</p>{count != null && <span className="count-badge">{count}</span>}{info && <TargetsInfo />}</div>
      <ul>{children}</ul>
      {foot && <p className="border-t border-line pt-2 text-meta text-fg-muted">{foot}</p>}
    </>
  )
  if (boxed) return <Card padded={false} className={`p-3 sm:p-4 ${change ? 'border-accent-200 bg-accent-50' : ''}`}>{inside}</Card>
  return <section className={change ? 'rounded-card border border-accent-200 bg-accent-50 p-3' : undefined}>{inside}</section>
}

/**
 * A session's exercises with the progress engine's targets — on Today (`boxed`: a card each) and in the session popup,
 * the same component. First what changes this time, with the reason; then what stays (owner, 25.12.2026: "Go for 1 and
 * 3"). The number is the exercise's place in the routine. A tap shows the prescription, the engine's call and last time.
 */
export function PlannedExerciseRows({ rows, targetsLoading = false, alertOf, boxed = false }: {
  rows: readonly PlanRow[]; targetsLoading?: boolean; alertOf?: ReadonlyMap<string, TrainingAlert>; boxed?: boolean
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (key: string) => setOpen(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const row = (r: PlanRow, change: boolean) => {
    const key = `${r.templateId}-${r.order}`
    const alert = alertOf?.get(r.templateId)
    return (
      <ExerciseRow
        key={key}
        title={r.title}
        templateId={r.templateId}
        order={r.order}
        meta={targetsLoading ? <Skeleton className="mt-1 h-3 w-28" />
          : change ? <span className="text-lead font-semibold text-fg">{changeTarget(r)}</span> : stayLine(r)}
        sub={targetsLoading ? null : change ? [changeReason(r), r.restSeconds != null ? `${fmtRest(r.restSeconds)}.` : null].filter(Boolean).join(' ')
          : alert ? <span className="flex items-start gap-1.5"><ToneDot tone={alert.tone} className="mt-1 shrink-0" />{alert.short ?? alert.text}</span> : stayNote(r)}
        open={open.has(key)}
        onToggle={() => toggle(key)}
      >
        {!targetsLoading && <RowDetail r={r} />}
      </ExerciseRow>
    )
  }

  // While the engine runs, one plain list: a group would only move its rows a moment later.
  if (targetsLoading) return <Group boxed={boxed} label="Exercises" count={rows.length}>{rows.map(r => row(r, false))}</Group>
  const { changes, same, planned } = groupRows(rows)
  return (
    <>
      {changes.length > 0 && <Group boxed={boxed} change label={changesLabel(changes.length)} info={same.length === 0}>{changes.map(r => row(r, true))}</Group>}
      {same.length > 0 && (
        <Group boxed={boxed} label="Same as last time" info foot="Matching it is good. One more rep anywhere is progress.">{same.map(r => row(r, false))}</Group>
      )}
      {planned.length > 0 && <Group boxed={boxed} label="As the routine plans it">{planned.map(r => row(r, false))}</Group>}
    </>
  )
}
