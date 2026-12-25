import { useState } from 'react'
import { EntityModalPending } from '../../../shared/modals'
import { PopupBackSteps } from '../../../shared/modals/PopupBackSteps'
import { usePopupSteps } from '../../../shared/modals/usePopupSteps'
import type { EntityModalProps } from '../../../shared/modals/types'
import { GamePopup } from '../popup/GamePopup'
import { useOpenedGame } from '../popup/useOpenedGame'

const same = (a: string, b: string) => a === b
const NONE: readonly string[] = []

/**
 * `game`: one game by its id, from any page. Previous / next walk the list it was opened from; a game opened from
 * inside it (its series, a similar one) takes its place, and Back returns.
 */
export function GameEntityModal({ request, onClose }: EntityModalProps<'game'>) {
  // The list as it stood when the popup opened: a status changed here can take a game out of it, and next must still be next.
  const [sequence] = useState(() => request.sequence?.() ?? NONE)
  const steps = usePopupSteps<string>({ first: request.id, sequence, same, onClose })
  const opened = useOpenedGame(steps.current)
  const { game } = opened
  return (
    <>
      <PopupBackSteps count={steps.inner} onBack={steps.onStepBack} />
      {game
        ? <GamePopup opened={{ ...opened, game }} nav={steps.nav} near={[steps.prev, steps.next]} onBack={steps.onBack} onOpen={steps.open} onClose={steps.close} />
        : <EntityModalPending query={opened.query} what="game" size="xl" onClose={steps.close} />}
    </>
  )
}
