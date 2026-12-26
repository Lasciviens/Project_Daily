import { useState } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { ListPlus, ListVideo, Plus } from 'lucide-react'
import { useTraktStatus } from '../trakt/useTrakt'
import { useChangeTraktList } from '../trakt/useListChanges'
import { useTraktLists } from '../trakt/useTraktExtras'
import { findQueueList } from '../queue/queueModel'
import { useAddToQueue, type QueueTitle } from '../queue/useQueue'
import { useQueueAddCheck } from '../queue/useQueueAddCheck'
import { NewListDialog } from './NewListDialog'
import { Skeleton } from '../../../shared/ui'
import { Spinner } from '../../../shared/ui/Spinner'

/**
 * "Add to list" for one title, or for several at once — your Trakt personal lists, plus a new one. Hidden without Trakt.
 * `queue`: the Queue leads the menu, also before there is one (a title's page has its own "+ Queue").
 */
export function AddToListMenu({ items, queue = false, disabled, onAdded }: { items: readonly QueueTitle[]; queue?: boolean; disabled?: boolean; onAdded?: () => void }) {
  const { data: trakt } = useTraktStatus()
  const [open, setOpen] = useState(false)
  const lists = useTraktLists(open)
  const change = useChangeTraktList()
  const addCheck = useQueueAddCheck()
  const toQueue = useAddToQueue()
  const [naming, setNaming] = useState(false)
  if (!trakt?.connected) return null
  const refs = items.map(({ type, tmdb }) => ({ type, tmdb }))
  const queueId = findQueueList(lists.data)?.id
  const what = items.length === 1 ? `“${items[0].title}”` : `${items.length} titles`
  const busy = addCheck.busy || toQueue.isPending || change.isPending
  // Into the Queue, a Completed film asks to start a rewatch first (the same check as "+ Queue", 207).
  async function add(listId: number) {
    if (listId === queueId && !(await addCheck.check(items))) return
    change.mutate({ listId, items }, { onSuccess: onAdded })
  }
  async function addToQueue() {
    if (await addCheck.check(items)) toQueue.mutate({ items }, { onSuccess: onAdded })
  }

  return (
    <>
    {naming && <NewListDialog items={refs} onCreated={onAdded} onClose={() => setNaming(false)} />}
    <Menu>
      <MenuButton className="btn-ghost btn-sm" aria-label="Add to list" disabled={busy || disabled} aria-busy={busy || undefined} onClick={() => setOpen(true)}>
        {busy ? <Spinner /> : <ListPlus aria-hidden className="h-4 w-4" />} <span className="sm:hidden">List</span><span className="hidden sm:inline">Add to list</span>
      </MenuButton>
      <MenuItems
        anchor={{ to: queue ? 'top end' : 'bottom start', gap: 6, padding: 12 }}
        className="menu z-[70] w-[min(16rem,calc(100vw-24px))]"
      >
        {queue && (
          <MenuItem>
            <button type="button" className="menu-item w-full" onClick={() => { void addToQueue() }}><ListVideo aria-hidden className="h-4 w-4" /> Queue</button>
          </MenuItem>
        )}
        {lists.isLoading && [0, 1, 2].map(i => <span key={i} className="flex min-h-[40px] items-center px-2.5"><Skeleton className="h-3.5 w-2/3" /></span>)}
        {lists.error && <p className="px-2.5 py-2 text-meta text-danger">{(lists.error as Error).message}</p>}
        {(lists.data ?? []).filter(l => !queue || l.id !== queueId).map(l => (
          <MenuItem key={l.id}>
            <button type="button" className="menu-item w-full" onClick={() => { void add(l.id) }}>
              <span className="min-w-0 flex-1 truncate text-left">{l.name}</span>
              <span className="text-micro tabular-nums text-fg-faint">{l.itemCount}</span>
            </button>
          </MenuItem>
        ))}
        {lists.data?.length === 0 && <p className="px-2.5 py-2 text-meta text-fg-muted">No lists yet.</p>}
        <div className="menu-sep" />
        <MenuItem>
          <button title={`New list with ${what}`}
            type="button"
            className="menu-item w-full"
            onClick={() => setNaming(true)}
          >
            <Plus aria-hidden className="h-4 w-4" /> New list
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
    </>
  )
}
