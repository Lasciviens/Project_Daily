import { Button } from '../../../shared/ui'
import { useRemoveFromTraktList } from '../trakt/useListChanges'
import { useTraktStatus } from '../trakt/useTrakt'
import { useAddToQueue, useQueue } from '../queue/useQueue'
import { useQueueAddCheck } from '../queue/useQueueAddCheck'

/** "+ Queue" / "Queue #3" on a title page. The Queue is a Trakt list; hidden without Trakt. */
export function QueueButton({ type, tmdb, title }: { type: 'movie' | 'show'; tmdb: number; title: string }) {
  const { data: trakt } = useTraktStatus()
  const queue = useQueue()
  const add = useAddToQueue()
  const takeOff = useRemoveFromTraktList()
  const addCheck = useQueueAddCheck()
  if (!trakt?.connected) return null
  const pos = queue.position(type, tmdb)
  async function tap() {
    // Out of it as from the Queue's own row: it asks, and Undo puts it back.
    if (pos) { await takeOff(queue.list!.id, [{ type, tmdb }], { title: `Remove “${title}” from the Queue?`, done: `${title} removed from the Queue` }); return }
    // A Completed film asks to start a rewatch first: it would leave the Queue at the next sync (207).
    const items = [{ type, tmdb, title }]
    if (await addCheck.check(items)) add.mutate({ items })
  }
  // Shown on the tap; busy only while it can't be (the Queue's titles not read yet, or no list there before this one).
  return (
    <Button size="sm" variant={pos ? 'primary' : 'ghost'} loading={(add.isPending && !pos) || addCheck.busy}
      title={pos ? 'Remove it from the Queue' : 'Put it at the end of your Queue (a list on Trakt)'}
      aria-label={pos ? `In Queue, number ${pos}` : 'Add to Queue'}
      onClick={() => { void tap() }}>
      {/* Short, so the title page's action row stays one line. */}
      {pos ? `Queue #${pos}` : '+ Queue'}
    </Button>
  )
}
