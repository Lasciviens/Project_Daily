import { RefreshCw } from 'lucide-react'
import { Button } from '../../../../shared/ui'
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
    <span className="inline-flex items-center gap-1">
      <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={busy} onClick={run} className="-my-1.5"
        tip={`Sync ${NAME[library]} — adds new games and refreshes play time (also once a day by itself when you open Games); your status, rating and notes are never touched`}>Sync</Button>
      {last && <span>last {formatDay(last)}</span>}
    </span>
  )
}
