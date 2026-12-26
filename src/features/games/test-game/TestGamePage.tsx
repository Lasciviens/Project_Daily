import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { ListPageProvider, useListPage } from '../../../shared/list/listPage'
import { pickRandom } from '../../../shared/list/pickRandom'
import { useRandomKey } from '../../../shared/list/useRandomKey'
import { GAME_POPUP } from '../../../shared/modals/registry'
import { PageContainer, SkeletonTab } from '../../../shared/ui'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { lazyWithReload } from '../../../shared/utils/lazyWithReload'
import { whenSettled } from '../../../shared/utils/whenIdle'
import { toast } from '../../../app/store'
import { openGame } from '../openGame'
import { useTestGameStore } from './testGameStore'
import { useTestGameLibrary } from './useTestGameLibrary'
import { useProviderAutoSync } from './useProviderSync'
import { pickableGames, useGamesFrame } from './useGamesPage'
import { useTgUrlSync } from './useTgUrlSync'
import { useTextsReadAhead } from './useTextsReadAhead'
import { useTgPlatformPrefs } from './components/tgPlatformPrefs'
import { AddGame } from './page/AddGame'
import { ChunkFailed } from './page/GamesStates'
import { GameScreen } from './page/GameScreen'
import { GamesHeader } from './page/GamesHeader'
import { GamesLibrary } from './page/GamesLibrary'
import { GamesMore } from './page/GamesMore'
import { GamesQueue } from './page/GamesQueue'
import { TopButton } from './page/TopButton'

// /#/games — the Games page in the app's own look (the owner's pick "C", 24.12.2026): the standard header with four
// tabs (Library · Queue · Fix · Stats), a More menu, and Media's cover grid as the library, scrolling in the app's own
// <main>. The open screen and the Library's platform and status are in the address (useTgUrlSync). A game opens in its
// own popup (openGame.ts), like Media's titles.

const TgScrapeSettings = lazyWithReload('games-scrape-fields', () => import('./components/scrape/TgScrapeSettings').then(m => m.TgScrapeSettings), ChunkFailed)
const TgExcludedPlatformsDialog = lazyWithReload('games-left-out', () => import('./components/TgExcludedPlatformsDialog').then(m => m.TgExcludedPlatformsDialog), ChunkFailed)
// A Fix all run belongs to the whole page (it goes on in every section), but its code loads only when there is one:
// a run kept on this device (tgScrapeQueueStore's key, as text — the store itself is in that code), or Fix or Scrape opened.
// (Plain lazy: if this code cannot load there is simply no run — never a page reload for it.)
const TgScrapeQueueRunner = lazy(() => import('./components/scrape/TgScrapeQueueRunner').then(m => ({ default: m.TgScrapeQueueRunner }), () => ({ default: () => null })))
const keptRun = () => { try { return !!localStorage.getItem('lasci.games.scrapeQueue')?.includes('"queue":{') } catch { return false } }
/** Fix's first screen: most visits only browse the library. */
const FixHome = lazyPart('games-fix', () => import('./page/FixHome').then(m => m.FixHome), ChunkFailed)
// The tab's number: worked out once the library is drawn. (Plain lazy, as above: without it there is no number.)
const FixCounter = lazy(() => import('./page/FixHome').then(m => ({ default: m.FixCounter }), () => ({ default: () => null })))
/** No part of the page's first download: their code comes once the library is drawn, so the first tap finds it. */
const AHEAD = [GAME_POPUP, FixHome] as const

export function TestGamePage() {
  useTgUrlSync()
  const lib = useTestGameLibrary()
  useProviderAutoSync(lib.games, !lib.isLoading && !lib.providersLoading)
  useIdlePreload(AHEAD)
  const frame = useGamesFrame(lib)
  const phone = useBreakpoint() === 'phone'
  const section = useTestGameStore(s => s.section)
  const { open: leftOutOpen, setOpen: setLeftOutOpen } = useTgPlatformPrefs()
  const isGameSection = section === 'library' || section === 'queue'

  const [runner, setRunner] = useState(keptRun)
  if ((section === 'scrape' || section === 'unscraped' || section === 'fix') && !runner) setRunner(true)
  const retroCounted = useMemo(() => lib.countedGames.filter(g => g.library === 'retro'), [lib.countedGames])

  // "What to save" opens from ⋯ on every screen, and from the Scrape screens' own button.
  const fieldsOpen = useTestGameStore(s => s.scrapeSettingsOpen)
  const setFieldsOpen = useTestGameStore(s => s.setScrapeSettingsOpen)
  const [fieldsUsed, setFieldsUsed] = useState(false)
  if (fieldsOpen && !fieldsUsed) setFieldsUsed(true)

  const listPage = useListPage('games')

  // Random draws from exactly what the open list shows (platform, status, genre and search all applied), never the
  // same game twice in a row; the popup turns through that list from there.
  const lastPick = useRef<string | null>(null)
  const openRandom = useCallback(() => {
    const games = pickableGames(lib)
    const id = lastPick.current = pickRandom(games, g => g.id, lastPick.current)?.id ?? null
    if (id) openGame(id, () => games.map(g => g.id))
    else toast.info('No game to pick from here')
  }, [lib])
  const onRandom = isGameSection && !lib.isLoading ? openRandom : undefined
  useRandomKey(onRandom)

  // The words of the games on screen, and of a pressed card, are read before a game is opened.
  const textsRoot = useTextsReadAhead({ games: lib.games, active: isGameSection && !lib.isLoading })
  const known = !lib.isLoading && !lib.isError

  const qc = useQueryClient()
  const [drawn, setDrawn] = useState(false)
  useEffect(() => whenSettled(qc, () => setDrawn(true)), [qc])
  const fixLeft = useTestGameStore(s => s.fixLeft)

  return (
    <ListPageProvider value={listPage}>
      <div ref={textsRoot}>
        <PageContainer>
          <GamesHeader
            phone={phone} queued={known ? frame.queued : null} toFix={known ? fixLeft : null}
            more={<GamesMore phone={phone} hidden={frame.hidden} onRandom={onRandom} />}
          />
          {section === 'library' ? <GamesLibrary lib={lib} frame={frame} phone={phone} />
            : section === 'queue' ? <GamesQueue lib={lib} frame={frame} phone={phone} />
            : section === 'fix' ? <Suspense fallback={<SkeletonTab />}><FixHome lib={lib} /></Suspense>
            : <GameScreen lib={lib} phone={phone} section={section} />}
        </PageContainer>
      </div>
      {section === 'library' && <TopButton />}
      {leftOutOpen && <Suspense fallback={null}><TgExcludedPlatformsDialog groups={frame.groups} onClose={() => setLeftOutOpen(false)} /></Suspense>}
      {fieldsUsed && <Suspense fallback={null}><TgScrapeSettings open={fieldsOpen} onClose={() => setFieldsOpen(false)} /></Suspense>}
      {runner && <Suspense fallback={null}><TgScrapeQueueRunner games={retroCounted} loading={lib.isLoading} /></Suspense>}
      {known && (drawn || section === 'fix') && <Suspense fallback={null}><FixCounter games={lib.countedGames} /></Suspense>}
      <AddGame />
    </ListPageProvider>
  )
}
