import { resultKey, resultTitle, sessionsOfResult } from '../exercisePlans'
import { useMemo, useState } from 'react'
import { useProgressDataContext } from './progressDataContext'
import { formatSetTargets } from '../progress-engine/format'
import type { ExerciseProgressResult, CanonicalExerciseSession, ProgressMetricKind } from '../progress-engine/types'
import { InfoBubble } from '../../../shared/components/InfoBubble'
import { Button, Card, CardHeader, EmptyLine, FoldArrow, KeepRoom, SegmentedControl, Skeleton, TonePill, Truncate, cx } from '../../../shared/ui'
import { FiltersButton } from '../../../shared/components/ListBar'
import { FilterSheet } from '../../../shared/components/FilterSheet'
import { DecisionDetail } from './decisionParts'
import { ACTION_TONE } from '../plan/actionTone'
import {
  NEXT_ACTION_GROUPS, firstGroup, groupCounts, nextActionGroup, routinesInNextOrder, rowPill, sortByNextSession, type NextActionGroup,
} from './decisionTabs'
import {
  NO_FILTERS, applyDecisionFilters, effectiveFilters, filtersActive, filtersPicked, muscleOptions, muscleRoleFor, routineOptions,
  type DecisionFilters, type MuscleRoleInExercise,
} from './decisionFilters'
import { DecisionFilterBar } from './DecisionFilterBar'
import { useTrainingWeek } from '../hooks/useTrainingWeek'

// Results' exercise list (owner, 27.11.2026: "Yes" to one exercise list grouped by the next action): one segmented
// Group control (Add weight · Almost · Add reps · Check, with counts — every exercise is in exactly one), each row the
// exercise, its pill and its next target, sorted by the next session's order. A row opens the explanation, the
// evidence pills, the recent sessions and the chart (DecisionDetail). Search, muscle, routine, evidence and window sit
// in one filter sheet. Nothing here decides anything: the engine's result (progress-engine/), grouped and
// filtered by pure functions (decisionTabs.ts, decisionFilters.ts).

/** The next session's target in the same words as Today's card (sessionPlan: formatSetTargets, else the headline). */
function targetText(r: ExerciseProgressResult): string | null {
  const next = r.nextTargets?.nextSession
  if (!next) return null
  return next.setTargets ? formatSetTargets(next.setTargets, r.metricKind) : next.headline
}

/** Under a Muscle filter: how this exercise trains the picked muscle. */
type MuscleRoleTag = { role: MuscleRoleInExercise; muscle: string }

function MuscleRoleChip({ role, muscle }: MuscleRoleTag) {
  const meaning = role === 'primary' ? `${muscle} is this exercise's primary muscle` : `${muscle} is a secondary (helper) muscle in this exercise`
  return (
    <span title={meaning} className={cx('chip shrink-0', role === 'secondary' && 'text-fg-muted')}>
      <span className="sr-only">{muscle}: </span>{role === 'primary' ? 'Primary' : 'Secondary'}
    </span>
  )
}

function ExerciseRow({ result, sessions, metricKind, title, muscleRole, groupLabel }: {
  result: ExerciseProgressResult; sessions: readonly CanonicalExerciseSession[]; metricKind: ProgressMetricKind; title: string; muscleRole: MuscleRoleTag | null
  groupLabel: string
}) {
  const [open, setOpen] = useState(false)
  const target = targetText(result)
  const pill = rowPill(result.currentAction, result.metricKind, groupLabel)
  return (
    <li className="border-b border-line py-1.5 last:border-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} title={`${title}: why, the evidence, recent sessions and the chart`}
        className="flex w-full items-start gap-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <Truncate className="min-w-0 text-body font-semibold text-fg">{title}</Truncate>
            {pill && <TonePill tone={ACTION_TONE[result.currentAction]} className="shrink-0">{pill}</TonePill>}
            {muscleRole && <MuscleRoleChip {...muscleRole} />}
          </span>
          <span className="block text-meta tabular-nums text-fg-2">{target ? <>Next: {target}</> : <span className="text-fg-muted">No target yet — open for why</span>}</span>
        </span>
        <FoldArrow open={open} className="mt-1" />
      </button>
      {open && <DecisionDetail result={result} sessions={sessions} metricKind={metricKind} title={title} />}
    </li>
  )
}

/** The card before its data is there: its heading, the groups, a few rows. */
const SHAPE = (
  <Card className="flex flex-col gap-3">
    <Skeleton className="h-5 w-48" />
    <Skeleton className="h-9 w-full" />
    {[0, 1, 2, 3].map(i => <Skeleton key={i} rounded="rounded-row" className="h-12 w-full" />)}
  </Card>
)

export function ExerciseList() {
  const { isLoading, needsCurrentProgram, decisions } = useProgressDataContext()
  return (
    <KeepRoom ids="training:exerciseList" loading={isLoading} remember={needsCurrentProgram || decisions.length > 0} skeleton={SHAPE}>
      {needsCurrentProgram ? null : <ExerciseListCard />}
    </KeepRoom>
  )
}

function ExerciseListCard() {
  const {
    decisions, titleById, sessionsByTemplateId, metricKindByTemplateId,
    musclesByTemplateId, routineIdsByTemplateId, activeRoutines, today,
  } = useProgressDataContext()
  const { week } = useTrainingWeek()
  const [picked, setPicked] = useState<DecisionFilters>(NO_FILTERS)
  const [chosen, setChosen] = useState<NextActionGroup | null>(null)
  const [showFilters, setShowFilters] = useState(false)

  // Options come from every decision, so a pick survives a group change.
  const muscles = useMemo(() => muscleOptions(decisions, musclesByTemplateId), [decisions, musclesByTemplateId])
  const routines = useMemo(() => routineOptions(decisions, activeRoutines, routineIdsByTemplateId), [decisions, activeRoutines, routineIdsByTemplateId])
  const filters = useMemo(() => effectiveFilters(picked, muscles, routines), [picked, muscles, routines])
  const filterData = useMemo(() => ({ titleById, musclesByTemplateId, routineIdsByTemplateId, today }), [titleById, musclesByTemplateId, routineIdsByTemplateId, today])

  // The filters narrow every group; the counts follow them, so they always add up to what the list can show.
  const filtered = useMemo(() => applyDecisionFilters(decisions, filters, filterData), [decisions, filters, filterData])
  const counts = useMemo(() => groupCounts(filtered), [filtered])
  const group = chosen ?? firstGroup(counts)
  const order = useMemo(() => routinesInNextOrder(week, activeRoutines.map(r => r.id)), [week, activeRoutines])
  const shown = useMemo(() => sortByNextSession(filtered.filter(d => nextActionGroup(d) === group), order, activeRoutines, id => titleById.get(id) ?? ''),
    [filtered, group, order, activeRoutines, titleById])

  if (decisions.length === 0) {
    return <Card><EmptyLine>No current-program exercises logged yet.</EmptyLine></Card>
  }

  const anyFilter = filtersActive(filters)
  const muscleLabel = muscles.find(m => m.slug === filters.muscle)?.label ?? null
  const roleOf = (templateId: string): MuscleRoleTag | null => {
    if (!muscleLabel) return null
    const role = muscleRoleFor(musclesByTemplateId.get(templateId), filters.muscle)
    return role ? { role, muscle: muscleLabel } : null
  }
  const groupLabel = NEXT_ACTION_GROUPS.find(g => g.id === group)?.label ?? ''
  const words = NEXT_ACTION_GROUPS.find(g => g.id === group)?.tip.replace(/^[^:]+: /, '') ?? ''
  const meaning = words.charAt(0).toUpperCase() + words.slice(1)

  return (
    <Card className="@container flex flex-col gap-2">
      <CardHeader
        className="!mb-0"
        title={<span className="inline-flex items-center gap-1.5">Exercises by next step
          <InfoBubble label="How the list is grouped">
            Every exercise of your current program, in one group: what its next session asks for — the same pill as its card on
            Today. Sorted in the order you will do them next (the next session&apos;s routine first). Tap an exercise for why,
            how sure the read is, its recent sessions and its chart.
          </InfoBubble>
        </span>}
        action={<FiltersButton picked={filtersPicked(filters)} label="Filters: search, muscle, routine, evidence and window" onClick={() => setShowFilters(true)} />}
      />
      {showFilters && (
        <FilterSheet shown={filtered.length} picked={anyFilter} resetTip="Reset: clear every filter" onReset={() => setPicked(NO_FILTERS)} onClose={() => setShowFilters(false)}>
          <DecisionFilterBar filters={filters} onChange={p => setPicked(f => ({ ...f, ...p }))} muscles={muscles} routines={routines} />
        </FilterSheet>
      )}
      {/* Four groups in one row; below 22rem of the card's own width two rows of two, so no group is ever cut off or
          scrolled out of sight (a 360px phone, big counts). */}
      <div className="[&_.seg]:grid-flow-row [&_.seg]:grid-cols-2 @[22rem]:[&_.seg]:grid-flow-col @[22rem]:[&_.seg]:grid-cols-none">
      <SegmentedControl<NextActionGroup>
        size="sm" fit fullWidth label="Group" value={group} onChange={setChosen}
        options={NEXT_ACTION_GROUPS.map(g => ({
          value: g.id, tip: `${g.tip} ${counts[g.id]} ${counts[g.id] === 1 ? 'exercise' : 'exercises'}.`,
          label: <>{g.label}<span className="-ml-1 font-medium tabular-nums">{counts[g.id]}</span></>,
        }))}
      />
      </div>
      <p className="text-meta text-fg-muted">{meaning}</p>
      {shown.length === 0 ? (
        <EmptyLine action={anyFilter && <Button size="sm" variant="ghost" tip="Clear the filters" onClick={() => setPicked(NO_FILTERS)}>Clear</Button>}>
          {anyFilter ? 'No exercises match in this group.' : 'No exercises in this group right now.'}
        </EmptyLine>
      ) : (
        <ul className="flex flex-col">
          {shown.map(d => (
            <ExerciseRow
              key={resultKey(d)} result={d}
              sessions={sessionsOfResult(d, sessionsByTemplateId.get(d.exerciseTemplateId) ?? [])}
              metricKind={metricKindByTemplateId.get(d.exerciseTemplateId) ?? 'est1rm'}
              title={resultTitle(d, titleById.get(d.exerciseTemplateId) ?? 'Unknown exercise')}
              muscleRole={roleOf(d.exerciseTemplateId)}
              groupLabel={groupLabel}
            />
          ))}
        </ul>
      )}
    </Card>
  )
}
