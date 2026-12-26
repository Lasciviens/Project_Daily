import { useCallback, useState } from 'react'
import { useAddToQueue, useTakeOffQueue } from '../hooks/useGames'
import type { TgGame } from '../test-game/testGameModel'

/**
 * The popup footer's queue toggle: in the queue (and where), and one call that
 * adds to the end or removes (which asks, as in the queue itself). `position`
 * is the number the Queue tab shows (useOpenedGame's `rank`). An add flips the
 * button at once: the tapped state is held until the refetch brings a new
 * play_order (or the write fails), so it never reads "Add to queue" again for
 * the round trip after a successful add.
 */
export function useQueueToggle(game: TgGame, position: number | null) {
  const add = useAddToQueue()
  const takeOff = useTakeOffQueue()
  const [pending, setPending] = useState<{ id: string; basis: number | null } | null>(null)
  const stored = game.play_order != null
  const held = pending && pending.id === game.id && pending.basis === game.play_order ? pending : null
  const queued = held != null || stored

  const inFlight = add.isPending || takeOff.busy
  const toggle = useCallback(() => {
    // Ignored (not greyed out — the write takes a moment) while one is running.
    if (inFlight) return
    if (queued) {
      setPending(null)
      void takeOff.run([game], { title: `Remove “${game.title}” from the queue?`, done: `${game.title} removed from the queue` })
      return
    }
    setPending({ id: game.id, basis: game.play_order })
    add.mutate(game.id, { onError: () => setPending(null) }) // the hook toasts and logs the failure
  }, [inFlight, queued, game, add, takeOff])

  // Busy while either write is in flight: a second tap would race the first.
  return { queued, position: queued && stored ? position : null, toggle, busy: held != null || inFlight }
}
