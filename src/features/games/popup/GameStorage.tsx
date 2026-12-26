import { useGameStorage } from '../scraper/useScrape'
import type { GameStorageCategory } from '../scraper/ssApi'
import { FailedRead } from '../../../shared/components/FailedRead'
import { SkeletonText } from '../../../shared/ui'
import { formatBytes } from '../test-game/components/scrape/tgScrapeModel'

const LABEL: Record<GameStorageCategory, string> = {
  screenscraper: 'ScreenScraper pictures',
  scrape_record: 'ScreenScraper text record',
  esde_original: 'Handheld originals',
  esde_cover: 'Handheld cover',
  database: 'Database rows',
}
const ORDER = Object.keys(LABEL) as GameStorageCategory[]
const isFiles = (c: GameStorageCategory) => c === 'screenscraper' || c.startsWith('esde')

/** What this one game keeps in the app's storage: its files by source and the size of its own database rows. */
export function GameStorage({ gameId }: { gameId: string }) {
  const q = useGameStorage(gameId)
  if (q.isLoading) return <SkeletonText lines={3} />
  const kept = q.data
  if (!kept) return <FailedRead what="what this game keeps" onRetry={() => { void q.refetch() }} retrying={q.isFetching} />
  const groups = ORDER.flatMap(c => kept.groups.filter(g => g.category === c && g.bytes > 0))
  const files = groups.reduce((s, g) => s + (isFiles(g.category) ? g.files : 0), 0)
  return (
    <div className="flex flex-col gap-1.5 text-body tabular-nums">
      <p><strong className="text-lead text-fg">{formatBytes(kept.total)}</strong><span className="text-fg-muted">{` · ${files} file${files === 1 ? '' : 's'} stored`}</span></p>
      {groups.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {groups.map(g => (
            <li key={g.category} className="flex justify-between gap-3">
              <span className="text-fg-muted">{LABEL[g.category]}{isFiles(g.category) ? ` · ${g.files}` : ''}</span>
              <span className="text-fg-2">{formatBytes(g.bytes)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-meta text-fg-muted">Pictures shown online are not stored and cost nothing.</p>
    </div>
  )
}
