import { useSearchParams } from 'react-router-dom'
import { Plus, Target } from 'lucide-react'
import { DateNav } from '../../../shared/components/DateNav'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useRememberedCount } from '../../../shared/hooks/useLayoutMemory'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { useEntityModal } from '../../../shared/modals'
import { Button, Card, EmptyState, PageBoard, PageContainer, PageHeader } from '../../../shared/ui'
import { GoalList, GoalListSkeleton } from '../components/GoalList'
import { GoalsHeroArt } from '../components/GoalsHeroArt'
import { NextYearCard } from '../components/NextYearCard'
import { copyGoals, offersNextYear } from '../goalRules'
import { GOALS_BOARD } from '../goalsBoard'
import { useCopyGoals, useGoals } from '../hooks/useGoals'

const FIRST_YEAR = 2020

/** A year's goals, ‹ 2026 ›: the running year, or the one in the address (?year=2027), so a reload keeps it and Goals in the menu is the running year's again. */
export function GoalsPage() {
  const today = useTodayStr()
  const running = Number(today.slice(0, 4))
  const [params, setParams] = useSearchParams()
  const asked = Number(params.get('year'))
  const year = params.get('year') && Number.isInteger(asked) && asked >= FIRST_YEAR && asked <= running + 1 ? asked : running
  const modal = useEntityModal()
  const copy = useCopyGoals()

  const query = useGoals(year)
  const goals = query.data ?? []
  const empty = query.isSuccess && goals.length === 0
  const offers = year === running && offersNextYear(today)
  // The year beside it: next year's from December, and what an empty year can take over.
  const next = useGoals(year + 1, { enabled: offers })
  const before = useGoals(year - 1, { enabled: empty && year > FIRST_YEAR })
  const room = useRememberedCount(`goals:${year === running ? 'running' : 'other'}`, goals.length, !query.isLoading && !query.isError, 3)

  const add = () => modal.open({ kind: 'goal', year })
  const go = (to: number) => setParams(to === running ? {} : { year: String(to) }, { replace: true })
  const taken = (from: number) => copyGoals(from === year ? goals : before.data ?? [], from === year ? next.data ?? [] : goals, from + 1)
  const copyFrom = (from: number) => copy.mutate(taken(from), { onSuccess: () => go(from + 1) })

  return (
    <PageContainer>
      <PageHeader title="Goals" art={<GoalsHeroArt />}>
        <div className="flex items-center justify-between gap-2">
          <DateNav size="md" label={year} labelClassName="min-w-[3.5rem] text-ui font-semibold text-fg"
            onPrev={() => go(year - 1)} onNext={() => go(year + 1)} canGoPrev={year > FIRST_YEAR} canGoNext={year <= running} />
          <Button variant="primary" size="sm" icon={<Plus />} tip={`Add — a goal for ${year}`} onClick={add}>Add</Button>
        </div>
      </PageHeader>
      <PageBoard
        layout={GOALS_BOARD}
        sections={{
          next: offers && !next.isError && (
            <NextYearCard year={year + 1} count={next.data?.length ?? null} canCopy={next.isSuccess && taken(year).length > 0} copying={copy.isPending}
              onOpen={() => go(year + 1)} onCopy={() => copyFrom(year)} />
          ),
          goals: (
            <div data-step-view={year}>
              {query.isError && !query.data ? (
                <Card><FailedRead what={`the goals for ${year}`} error={query.error} where="Goals" onRetry={() => { void query.refetch() }} retrying={query.isFetching} /></Card>
              ) : query.isLoading ? (
                <GoalListSkeleton count={room} />
              ) : empty ? (
                <EmptyState className="max-w-md" bordered icon={<Target />} title={`No goals for ${year}`}
                  description="Like 12 books, 150 workouts or 78 kg. They count themselves from your data."
                  action={before.isLoading ? undefined : taken(year - 1).length > 0
                    ? <Button size="sm" loading={copy.isPending} onClick={() => copyFrom(year - 1)} tip={`Copy from ${year - 1} — the same targets, counted from zero`}>Copy {year - 1}</Button>
                    : <Button size="sm" onClick={add} tip={`Add — a goal for ${year}`}>Add</Button>} />
              ) : <GoalList goals={goals} year={year} today={today} />}
            </div>
          ),
        }}
      />
    </PageContainer>
  )
}
