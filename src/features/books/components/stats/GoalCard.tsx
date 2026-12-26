import { useState, type ReactNode } from 'react'
import { Target } from 'lucide-react'
import { Button, Card, CardHeader } from '../../../../shared/ui'
import { Stepper } from '../../../../shared/ui/Stepper'
import { useSaveReadingSettings } from '../../hooks/useLibrary'
import type { ReadingSettings } from '../../types'

/** The daily goal and the streak threshold. Seeded once from the saved values (the caller keys it). */
export function GoalCard({ settings }: { settings: ReadingSettings }) {
  const save = useSaveReadingSettings()
  const [goal, setGoal] = useState(settings.daily_minutes_goal)
  const [min, setMin] = useState(settings.streak_min_minutes)
  const changed = goal !== settings.daily_minutes_goal || min !== settings.streak_min_minutes
  return (
    <Card>
      <CardHeader title="Goal" icon={<Target />} />
      <div className="flex flex-col gap-3">
        <Line label="Daily goal"><Stepper label="Daily goal" unit="min" value={goal} onChange={n => { if (n !== null) setGoal(n) }} step={5} min={5} max={240} /></Line>
        <Line label="A day counts for the streak from"><Stepper label="A day counts for the streak from" unit="min" value={min} onChange={n => { if (n !== null) setMin(n) }} min={1} max={60} /></Line>
        <p className="text-micro text-fg-muted">Keep the streak threshold low: it is a habit signal, not a target. A day the Kobo has not reported never breaks it.</p>
        <Button variant="primary" size="sm" className="self-start" disabled={!changed} loading={save.isPending}
          onClick={() => save.mutate({ daily_minutes_goal: goal, streak_min_minutes: Math.min(min, goal) })}>Save</Button>
      </div>
    </Card>
  )
}

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-center gap-2"><span className="min-w-0 flex-1 text-body text-fg">{label}</span>{children}</div>
)
