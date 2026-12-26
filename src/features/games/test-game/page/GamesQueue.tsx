import { useCallback, useMemo, useRef } from 'react'
import { ListVideo, SearchX } from 'lucide-react'
import { Button, EmptyState, Truncate } from '../../../../shared/ui'
import { InfoBubble } from '../../../../shared/components/InfoBubble'
import { usePlanThis } from '../../../items/usePlanThis'
import { queueInsights, type TgGame } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import { useReadOnScreen } from '../useTextsReadAhead'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { useGameList, type GamesFrame } from '../useGamesPage'
import { TgQueueCleanup } from '../components/TgQueueCleanup'
import { TgQueueView } from '../components/TgQueueView'
import { LibraryEmpty, LibraryFailed, ProviderFailed } from './GamesStates'
import { LibraryBar } from './LibraryBar'
import { useOpenFromList } from './useOpenFromList'
import { useScreenScroll } from '../../../../shared/list/useScreenScroll'
import { num as n } from '../../../../shared/utils/number'


/** The queue in one line: how many, what they are, and a rough guess at how long they take. */
function QueueLine({ counted, shown }: { counted: TgGame[]; shown: number }) {
  const { queued, playing, q } = useMemo(() => {
    const list = counted.filter(g => !g.hidden && g.play_order != null)
    return { queued: list.length, playing: list.filter(g => g.play_status === 'playing').length, q: queueInsights(counted) }
  }, [counted])
  // Up next = still to play and not already being played; Completed and Dropped
  // games left in the queue are "finished", the same split as the forecast's.
  const facts = [
    `${n(queued)} queued`, `${n(playing)} playing`, `${n(Math.max(0, q.toPlay - playing))} up next`,
    q.finished.length ? `${n(q.finished.length)} finished` : null, shown !== queued ? `${n(shown)} shown` : null,
  ].filter(Boolean).join(' · ')
  // Whole hours: minutes would claim a precision the estimate hasn't got.
  const hours = q.forecastSeconds != null ? Math.round(q.forecastSeconds / 3600) : null
  const basis = q.fromIgdb === 0
    ? `Queued games still to play × the median play time of your ${q.basis} completed games — match them on IGDB to use each game's own length.`
    : q.fromIgdb === q.toPlay
      ? 'Each game\'s IGDB length (story plus some extras) minus what you\'ve already played.'
      : `${q.fromIgdb} of ${q.toPlay} use their IGDB length minus what you've played; the rest use the median play time of your ${q.basis} completed games.`
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta tabular-nums text-fg-muted">
      <Truncate>{facts}</Truncate>
      {hours != null && (
        <span className="inline-flex items-center gap-1">
          {hours < 1 ? 'Under an hour to play through' : `Roughly ${n(hours)} hour${hours === 1 ? '' : 's'} to play through`}
          <InfoBubble label="How is this worked out?">{basis}</InfoBubble>
        </span>
      )}
      <TgQueueCleanup games={counted} />
    </div>
  )
}

/** The Queue tab: what to play next, in the owner's order, over every platform. */
export function GamesQueue({ lib, frame, phone }: { lib: TestGameLibrary; frame: GamesFrame; phone: boolean }) {
  const root = useRef<HTMLElement>(null)
  const list = useGameList(lib, true)
  const narrowed = useTestGameStore(s => s.search.trim() !== '' || s.genres.length > 0 || s.studios.length > 0)
  const clearFilters = useTestGameStore(s => s.clearFilters)
  const setSearch = useTestGameStore(s => s.setSearch)
  const setSection = useTestGameStore(s => s.setSection)
  useScreenScroll(root, list.listKey)
  const open = useOpenFromList(list.visible)
  const planThis = usePlanThis()
  const plan = useCallback((g: TgGame) => { void planThis({ kind: 'game', id: g.id, title: g.title }) }, [planThis])
  useReadOnScreen({ root, games: list.visible, active: !lib.isLoading, listKey: list.listKey })
  const waiting = lib.isLoading || (list.visible.length === 0 && lib.providersLoading)
  return (
    <section ref={root} aria-label="Play queue" className="card @container flex max-w-[72rem] flex-col gap-3 p-4 sm:p-5">
      <LibraryBar queue phone={phone} lib={lib} groups={frame.groups} platform={list.platform} counts={list.statusCounts} total={lib.isLoading ? 0 : list.total} shown={list.shown} />
      {!lib.isError && lib.providerError != null && <ProviderFailed lib={lib} />}
      {!waiting && !lib.isError && frame.queued > 0 && <QueueLine counted={lib.countedGames} shown={list.shown} />}
      {waiting ? <QueueSkeleton />
        : lib.isError ? <LibraryFailed lib={lib} />
        : lib.games.length === 0 ? <LibraryEmpty />
        : list.visible.length > 0 ? <TgQueueView games={list.visible} ranks={frame.ranks} onOpen={open} onPlan={plan} />
        : narrowed ? (
          <EmptyState bordered icon={<SearchX />} title="No queued games match" description="The search or the filters leave nothing here."
            action={<Button tip="Clear the search and the filters" onClick={() => { clearFilters(); setSearch('') }}>Clear</Button>} />
        ) : (
          <EmptyState bordered icon={<ListVideo />} title="Your play queue is empty" description="Open any game and choose Add to queue to line up what to play next."
            action={<Button onClick={() => setSection('library')}>Library</Button>} />
        )}
    </section>
  )
}

function QueueSkeleton() {
  return (
    <div role="status" aria-label="Loading your play queue" className="space-y-1">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} aria-hidden className="flex min-h-[76px] items-center gap-3 px-2">
          <span className="skeleton h-[60px] w-11 shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col gap-2"><span className="skeleton h-3 w-2/5" /><span className="skeleton h-2.5 w-1/4" /></span>
        </div>
      ))}
    </div>
  )
}
