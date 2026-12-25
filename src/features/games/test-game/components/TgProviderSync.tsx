import { RefreshCw } from 'lucide-react'
import { formatDay, type TgGame } from '../testGameModel'
import { lastSynced } from './tgProviderSyncModel'
import { PROVIDER_NAME as NAME, useProviderSync, type SyncProvider as Provider } from '../useProviderSync'

/**
 * Sync on a Steam or PlayStation list: reads the provider's list and imports it (new games added, play time
 * refreshed, only empty metadata filled). Opening Games also syncs by itself once a day (useProviderAutoSync); this is
 * the on-demand one.
 */
export function TgProviderSync({ library, games }: { library: Provider; games: readonly TgGame[] }) {
  const { run, busy } = useProviderSync(library)
  const last = lastSynced(games, library)
  return (
    <button
      type="button" onClick={run} disabled={busy}
      title={`Sync ${NAME[library]} — adds new games and refreshes play time (also once a day by itself when you open Games); your status, rating and notes are never touched`}
      className="inline-flex min-h-[28px] items-center gap-1.5 font-semibold text-accent-600 disabled:opacity-60"
    >
      <RefreshCw aria-hidden className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2} />
      {busy ? 'Syncing…' : 'Sync'}
      {last && <span className="font-normal text-fg-muted">last {formatDay(last)}</span>}
    </button>
  )
}
