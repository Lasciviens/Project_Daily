import type { ReactNode } from 'react'
import { ToggleRow } from '../../../shared/components/plan-modal/ItemRows'
import { useScheduleBlocks } from '../../daily/hooks/useSchedule'
import { useSetJob } from '../useJobDay'

/**
 * My job (migration 225; owner, 12.12.2026: "This one is the one that represent my physical working env. So just this
 * one spesfic task should be like this not other work tasks"): the item screen's switch on a saved Work repeat's All
 * days. On, ticking one of its days asks Home / Office / On leave first; one repeat at a time (turning it on here
 * takes it off the other). It saves at once and says so with Undo — the repeat's rule, never a day's.
 */
export function JobSwitchRow({ planId, category, mark }: { planId: string; category: string; mark?: ReactNode }) {
  const plan = useScheduleBlocks().data?.find(b => b.id === planId)
  const setJob = useSetJob()
  // The saved repeat is Work, and the screen still says Work (a category being changed hides it until it is saved).
  if (!plan || plan.category !== 'work' || category !== 'work') return null
  const on = setJob.isPending ? setJob.variables.on : plan.is_job === true
  return (
    <ToggleRow label="My job" tip="My job — ticking a day asks Home, Office or On leave" mark={mark} on={on} disabled={setJob.isPending}
      onChange={v => setJob.mutate({ planId, on: v, title: plan.title })} />
  )
}
