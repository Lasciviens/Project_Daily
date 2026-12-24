import { useCallback, useState } from 'react'
import { useAddToQueue, useRemoveFromQueue } from '../hooks/useGames'
import type { TgGame } from '../test-game/testGameModel'

/**
 * The popup footer's queue toggle: in the queue (and where), and one call that
 * adds to the end or removes. `position` is the number the Queue tab shows
 * (useOpenedGame's `rank`). The button flips at once: the tapped state is held
 * until the refetch brings a new play_order (or the write fails), so it never
 * reads "Add to queue" again for the round trip after a successful add.
 */
export function useQueueToggle(game: TgGame, position: number | null) {
  const add = useAddToQueue()
  const remove = useRemoveFromQueue()
  const [pending, setPending] = useState<{ id: string; basis: number | null; queued: boolean } | null>(null)
  const stored = game.play_order != null
  const held = pending && pending.id === game.id && pending.basis === game.play_order ? pending : null
  const queued = held ? held.queued : stored

  const inFlight = add.isPending || remove.isPending
  const toggle = useCallback(() => {
    // Ignored (not greyed out — the write takes a moment) while one is running.
    if (inFlight) return
    const next = !queued
    setPending({ id: game.id, basis: game.play_order, queued: next })
    const onError = () => setPending(null) // the hook toasts and logs the failure
    if (next) add.mutate(game.id, { onError })
    else remove.mutate(game.id, { onError })
  }, [inFlight, queued, game.id, game.play_order, add, remove])

  // Busy while either write is in flight: a second tap would race the first.
  return { queued, position: queued && stored ? position : null, toggle, busy: held != null || inFlight }
}
