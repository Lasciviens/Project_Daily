import '../testGame.css'
import { useId, useState } from 'react'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { formatDay } from '../testGameModel'
import type { TgaLibrary, TgaTile } from './tgAnalyticsModel'
import { useLibraryCounts, useTgAnalyticsBase } from './tgAnalyticsData'
import { useToday } from './tgAnalyticsClock'
import { useBreakpoint } from '../../../../shared/hooks/useBreakpoint'
import { TGA_RANGE } from './tgAnalyticsFormat'
import { TgAnalyticsControls } from './TgAnalyticsControls'
import { TgAnalyticsTabs } from './TgAnalyticsTabs'
import { TgAnalyticsDrill } from './TgAnalyticsDrill'
import { TgAnalyticsOverviewTab } from './TgAnalyticsOverviewTab'
import { TgAnalyticsPlayTab } from './TgAnalyticsPlayTab'
import { TgAnalyticsCollectionTab } from './TgAnalyticsCollectionTab'
import { TgAnalyticsHealthTab } from './TgAnalyticsHealthTab'
import { TgAnalyticsScopeEmpty, TgAnalyticsSkeleton } from './TgAnalyticsStates'
import { LibraryEmpty, LibraryFailed } from '../page/GamesStates'
import { TgaBaseContext } from './tgAnalyticsHandoff'

// The Stats tab (its code keeps the older name, Analytics): the whole library in numbers, computed on the
// client from the same cached rows the shelves read (useTestGameLibrary
// shares their queries — nothing is fetched twice). Four tabs, and only the
// open one derives its figures. A container: every card sizes to the column
// it is given, not to the viewport.

const ROOT = '@container flex flex-col gap-5'

/** `lib` is the page's own library (never a second derivation of it). */
export function TgAnalyticsView({ lib }: { lib: TestGameLibrary }) {
  const today = useToday()
  const period = useTestGameStore(s => s.analyticsPeriod)
  const setPeriod = useTestGameStore(s => s.setAnalyticsPeriod)
  const picked = useTestGameStore(s => s.analyticsLibrary)
  const setLibrary = useTestGameStore(s => s.setAnalyticsLibrary)
  const tab = useTestGameStore(s => s.analyticsTab)
  const setTab = useTestGameStore(s => s.setAnalyticsTab)
  const panelId = useId()
  const phone = useBreakpoint() === 'phone'

  const [drill, setDrill] = useState<TgaTile | null>(null)

  // Platforms left out in Settings are not in any figure here.
  const counts = useLibraryCounts(lib.countedGames)
  // A library that has since lost its last visible game falls back to All.
  const library: TgaLibrary = picked !== 'all' && counts[picked] === 0 ? 'all' : picked
  const base = useTgAnalyticsBase(lib.countedGames, period, library, today)

  if (lib.isError) return <section className="card"><LibraryFailed lib={lib} /></section>
  if (lib.isLoading || (counts.all === 0 && lib.providersLoading)) {
    return <div className={ROOT}><TgAnalyticsSkeleton /></div>
  }
  if (counts.all === 0) return <section className="card"><LibraryEmpty /></section>

  const windowed = base.start != null
  const leftOut = lib.excludedPlatforms.length
  const baseCaption = tab === 'health'
    ? 'Data health describes the whole library as it is today — the time window doesn’t apply here.'
    : windowed
      ? `Games you played, started or finished since ${formatDay(new Date(base.start!).toISOString())}. Play time is each game’s lifetime total — the providers report totals, not individual sessions.`
      : 'Your whole library. Play time is each game’s lifetime total, as ES-DE, Steam and PlayStation report it.'
  const caption = leftOut ? `${baseCaption} ${leftOut === 1 ? 'One platform is' : `${leftOut} platforms are`} left out (⋯ → Left-out platforms).` : baseCaption
  // Data health reads the whole library, so an empty window doesn't blank it.
  const empty = tab === 'health' ? base.inLibrary.length === 0 : base.scoped.length === 0

  return (
    <div className={ROOT}>
      <TgAnalyticsControls
        period={period} onPeriod={setPeriod} library={library} onLibrary={setLibrary} libraryCounts={counts}
        caption={caption} providersLoading={lib.providersLoading} providerError={lib.providerError != null}
        onRetryProviders={lib.retryProviders} compact={phone}
      />
      <TgAnalyticsTabs tab={tab} onTab={setTab} panelId={panelId} />

      <TgaBaseContext.Provider value={base}>
      <div id={panelId} role="tabpanel" aria-labelledby={`tga-tab-${tab}`} className="flex flex-col gap-5">
        {empty ? (
          <TgAnalyticsScopeEmpty
            range={TGA_RANGE[period]} windowed={windowed} filtered={library !== 'all'}
            onAllTime={() => setPeriod('all')} onAllLibraries={() => setLibrary('all')}
          />
        ) : tab === 'play' ? <TgAnalyticsPlayTab base={base} />
          : tab === 'collection' ? <TgAnalyticsCollectionTab base={base} />
          : tab === 'health' ? <TgAnalyticsHealthTab base={base} />
          : <TgAnalyticsOverviewTab base={base} onDrill={setDrill} />}
      </div>
      </TgaBaseContext.Provider>
      <TgAnalyticsDrill kind={drill} scoped={base.scoped} start={base.start} end={base.end} library={library} onClose={() => setDrill(null)} />
    </div>
  )
}
