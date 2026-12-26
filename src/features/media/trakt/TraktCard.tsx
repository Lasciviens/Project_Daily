import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Clapperboard } from 'lucide-react'
import { ErrorNotice } from '../../../shared/components/ErrorNotice'
import { Button } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { toast } from '../../../app/store'
import { ConnectionCard, type Status } from '../../developer/components/ConnectionCard'
import { takePendingTrakt } from './traktCallback'
import { entityModal } from '../../../shared/modals'
import { useDisconnectTrakt, useFinishTraktConnect, useStartTraktConnect, useSyncTrakt, useTraktStatus } from './useTrakt'
import { TraktMatchList } from './TraktMatchList'
import { TraktPreviewSheet } from './TraktPreviewSheet'

const TraktHeld = lazy(() => import('./TraktHeld').then(m => ({ default: m.TraktHeld })))

// Trakt on Settings → Subscriptions: connect, sync status + Sync now, the
// import preview, disconnect (docs/trakt/REFERENCE.md). The Connections rule: this
// is the only place Trakt is connected or disconnected. Syncing itself runs on
// its own — every 30 minutes and a few seconds after a change here.
export function TraktCard() {
  const status = useTraktStatus()
  const start = useStartTraktConnect()
  const finish = useFinishTraktConnect()
  const disconnect = useDisconnectTrakt()
  const sync = useSyncTrakt()
  const [previewOpen, setPreviewOpen] = useState(false)
  const finishedOnce = useRef(false)

  // Back from Trakt's consent page (traktCallback parked the code).
  useEffect(() => {
    if (finishedOnce.current) return
    finishedOnce.current = true
    const pending = takePendingTrakt()
    if (!pending) return
    if ('error' in pending) toast.error(pending.error)
    else finish.mutate(pending.code)
  }, [finish])

  const askDisconnect = async () => {
    if (await entityModal.confirm({
      title: 'Disconnect Trakt?', message: 'Your library here and your history on Trakt both stay; they stop syncing until you connect again.',
      confirmLabel: 'Disconnect', destructive: true,
    })) disconnect.mutate()
  }
  const s = status.data
  const state: Status = status.isLoading || finish.isPending ? 'unknown' : s?.connected ? 'connected' : 'disconnected'
  const heldBack = s?.lastResult?.heldBack ?? 0
  // What the import left has its own note above; an error that begins with it says the rest.
  const said = s?.lastError ?? '', left = `${s?.importLeft} · `, failure = said.startsWith(left) ? said.slice(left.length) : said
  return (
    <>
      <ConnectionCard
        service="trakt" kind="user" account={s?.username} icon={<Clapperboard />} name="Trakt"
        description="Your watch history, ratings, watchlist, dropped shows and notes — kept the same here and on Trakt, both ways."
        status={state}
        statusNote={s?.notConfigured ? 'Not set up on the server' : undefined}
        watch="trakt" known={s?.lastError ? undefined : s?.lastSyncAt ?? undefined}
        details={[
          s?.connectedAt && `Since ${formatDate(s.connectedAt)}`,
          s?.connected && (s.pending ? `${s.pending} change${s.pending === 1 ? '' : 's'} waiting to send` : 'Nothing waiting to send'),
          s?.stuck && `Not taken by Trakt: ${s.stuck}`,
          !!s?.lastResult?.keptHere && `${s.lastResult.keptHere} kept here that Trakt doesn't have`,
          // Notes Trakt did not take (e.g. a free account's note limit) stay in the app only.
          s?.connected && s.lastResult?.notes?.warning && `Notes: ${s.lastResult.notes.warning}`,
          s?.connected && !!s.lastResult?.notes?.left && `Notes: ${s.lastResult.notes.left} still to send to Trakt — the next sync goes on`,
          s?.connected && !!s.lastResult?.queue?.removed && `${s.lastResult.queue.removed} watched left the Queue`,
        ]}
        footer={s?.connected ? 'Syncs by itself every 30 minutes and a few seconds after you change something here.' : undefined}
      >
        {s?.connected && s.importLeft && (
          <div role="status" data-tone="info" className="mb-2 flex w-fit flex-col gap-1 rounded-control bg-surface-2 px-3 py-2 text-meta text-fg">
            <p className="font-semibold">The import is not finished yet.</p>
            <p className="break-words">{s.importLeft}.</p>
            <p>Press Preview import, then Import now.</p>
          </div>
        )}
        {s?.connected && s.lastError && !s.importStopped && (
          <ErrorNotice where="Settings → Trakt → last sync" title="The last sync failed." error={new Error(failure)} />
        )}
        {s?.connected && heldBack > 0 && (
          <Suspense fallback={null}>
            <TraktHeld result={s.lastResult!} busy={sync.isPending} onYes={yes => sync.mutate({ yes })} />
          </Suspense>
        )}
        {s?.connected && s.tmdbToken === false && (
          <p className="w-fit rounded-control bg-surface-2 px-3 py-2 text-meta text-fg" data-tone="warn">
            TMDB's read token is not set on the server (TMDB_READ_TOKEN), so new titles and show states can't be looked up and the sync stops at them. Set it in Supabase → Edge Functions → Secrets.
          </p>
        )}
        {s?.connected && <TraktMatchList />}
        {!s?.notConfigured && (
          <div className="flex flex-wrap gap-2">
            {s?.connected ? (
              <>
                {s.needsReconnect && (
                  <Button variant="primary" onClick={() => start.mutate()} disabled={start.isPending || finish.isPending}>Connect again</Button>
                )}
                <Button variant={s.needsReconnect ? 'secondary' : 'primary'} onClick={() => sync.mutate({ full: true })} loading={sync.isPending} disabled={s.syncing}>Sync now</Button>
                <Button variant="secondary" onClick={() => setPreviewOpen(true)}>Preview import</Button>
                <Button variant="secondary" onClick={() => { void askDisconnect() }} disabled={disconnect.isPending}>Disconnect</Button>
              </>
            ) : (
              <Button variant="primary" onClick={() => start.mutate()} disabled={start.isPending || status.isLoading || finish.isPending}>Connect Trakt</Button>
            )}
          </div>
        )}
      </ConnectionCard>
      <TraktPreviewSheet open={previewOpen} onClose={() => setPreviewOpen(false)} />
    </>
  )
}
