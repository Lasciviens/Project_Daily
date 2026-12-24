import { useState } from 'react'
import { ArrowUpFromLine, ListTree, RefreshCw } from 'lucide-react'
import { Button, ToneDot, Truncate } from '../../../shared/ui'
import { formatDateTime } from '../../../shared/utils/dateFormat'
import { useAllTasks } from '../hooks/useTodos'
import { useGoogleTasksSyncState, usePushToGoogleTasks, useSyncFromGoogleTasks } from '../hooks/useGoogleTasksSync'
import { googleTasksSyncHealth, type GoogleTasksSyncHealth } from '../api/googleTasksRules'
import { GoogleTaskListsSheet } from './GoogleTaskListsSheet'

// The Google Tasks controls on Settings → Subscriptions' Google card. Saves
// reach Google on their own (the outbox) and Google's changes come in every
// 20 minutes and when the app opens; these are for the rest:
// - Sync now: one full run of the server sync (the cron's own code) right now.
// - Push: tasks made before Google was connected, or whose first send failed.
// - Lists: add, rename and delete Google Task lists.
// The card's own line says when the last good run was (LastWorked); the line below
// says what the newest one could not do, so "no sync" has a visible reason (an
// expired Google grant, Tasks not allowed, …).
export function GoogleTasksSyncButtons() {
  const { data: tasks = [] } = useAllTasks()
  const sync = useSyncFromGoogleTasks()
  const push = usePushToGoogleTasks()
  const { data: state, isLoading } = useGoogleTasksSyncState()
  const [listsOpen, setListsOpen] = useState(false)

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm" icon={<RefreshCw />} loading={sync.isPending} onClick={() => sync.mutate()}
          title="Sync now — send waiting changes and read every Google Tasks list now"
        >Sync now</Button>
        <Button
          size="sm" icon={<ArrowUpFromLine />} loading={push.isPending} onClick={() => push.mutate(tasks)}
          title="Push tasks not yet in Google Tasks (e.g. created before Google was connected)"
        >Push</Button>
        <Button size="sm" icon={<ListTree />} onClick={() => setListsOpen(true)} title="Lists — manage Google Task lists">
          Lists
        </Button>
      </div>
      {!isLoading && <SyncProblemLine health={googleTasksSyncHealth(state)} />}
      <GoogleTaskListsSheet open={listsOpen} onClose={() => setListsOpen(false)} />
    </>
  )
}

/** What went wrong in the newest run: one that did part of its work, or none of it. Nothing after a good run. */
function SyncProblemLine({ health }: { health: GoogleTasksSyncHealth }) {
  if (health.kind !== 'partial' && health.kind !== 'failed') return null
  const failed = health.kind === 'failed'
  return (
    <p className="flex basis-full items-start gap-1.5 text-meta text-fg-muted" role={failed ? 'alert' : undefined}>
      <ToneDot tone={failed ? 'danger' : 'warn'} className="mt-1 shrink-0" />
      <Truncate lines={2} className="min-w-0 flex-1">{failed ? `Sync failed ${formatDateTime(health.at)}: ${health.error}` : `Not everything synced: ${health.error}`}</Truncate>
    </p>
  )
}
