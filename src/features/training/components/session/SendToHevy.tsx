import { Check, Send } from 'lucide-react'
import { Button } from '../../../../shared/ui'
import { hevyTargets } from '../../plan/hevyTargets'
import type { PlanRow } from '../../plan/sessionPlan'
import { useSendTargets } from '../../hooks/useSendTargets'
import type { HevyRoutine } from '../../types.hevy'

/**
 * Puts the next weights into the routine in Hevy (owner, 25.12.2026). Weights only: the reps stay the plan's own. Shown
 * where the targets are — Today, a planned session, the workout just done — and only when there is a weight to send. When
 * Hevy has them it says so; the tap then checks again (the routine may have changed there).
 */
export function SendToHevy({ routine, rows, main = true }: { routine: HevyRoutine; rows: readonly PlanRow[]; /** False beside a main button of its own (Mark done). */ main?: boolean }) {
  const send = useSendTargets()
  const { exercises, differs, notSent } = hevyTargets(routine, rows)
  if (exercises.length === 0) return null
  const titles = new Map(rows.map(r => [r.templateId, r.title]))
  return (
    <Button
      variant={differs === 0 ? 'ghost' : main ? 'primary' : 'secondary'}
      icon={differs > 0 ? <Send /> : <Check />}
      loading={send.isPending}
      tip={differs > 0 ? `Send the next weights to “${routine.title}” in Hevy (the reps stay as planned)` : `In Hevy: “${routine.title}” has these weights. Tap to check again`}
      onClick={() => send.mutate({ id: routine.id, exercises, notSent, titleOf: id => titles.get(id) ?? 'An exercise' })}
    >
      {differs > 0 ? 'Send to Hevy' : 'In Hevy'}
    </Button>
  )
}
