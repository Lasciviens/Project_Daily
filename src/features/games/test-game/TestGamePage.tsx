import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigationType } from 'react-router-dom'
import './testGame.css'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { PageContainer, cx } from '../../../shared/ui'
import { lazyWithReload } from '../../../shared/utils/lazyWithReload'
import { toast } from '../../../app/store'
import { usePlanThis } from '../../items/usePlanThis'
import type { TgActions } from './tgTypes'
import type { TgGame } from './testGameModel'
import { useTestGameStore } from './testGameStore'
import { useTestGameLibrary } from './useTestGameLibrary'
import { useProviderAutoSync } from './useProviderSync'
import { pickableGames, useGamesFrame } from './useGamesPage'
import { useTgUrlSync } from './useTgUrlSync'
import { useTextsReadAhead } from './useTextsReadAhead'
import { pickRandomId } from './components/tgRandom'
import { TgGamesContext, TgRanksContext } from './components/tgRanks'
import { TgExcludedPlatformsDialog } from './components/TgExcludedPlatformsDialog'
import { TgDetailOverlay } from './components/TgDetailOverlay'
import { TgModals } from './components/TgModals'
import { ChunkFailed } from './page/GamesStates'
import { FixHome } from './page/FixHome'
import { GameScreen } from './page/GameScreen'
import { GamesHeader } from './page/GamesHeader'
import { GamesLibrary } from './page/GamesLibrary'
import { GamesMore } from './page/GamesMore'
import { GamesQueue } from './page/GamesQueue'
import { forgetDepths } from './page/listDepth'
import { usePickGesture } from './page/usePickGesture'
import { useRandomKey } from './page/useRandomKey'
import { ArrivedContext } from './page/useScreenScroll'
import { TopButton } from './page/TopButton'

// /#/games — the Games page in the app's own look (the owner's pick "C", 24.12.2026): the standard header with four
// tabs (Library · Queue · Fix · Stats), a More menu, and Media's cover grid as the library, scrolling in the app's own
// <main>. The open screen and the Library's platform and status are in the address (useTgUrlSync).

const TgScrapeSettings = lazyWithReload('games-scrape-fields', () => import('./components/scrape/TgScrapeSettings').then(m => m.TgScrapeSettings), ChunkFailed)
// A Fix all run belongs to the whole page (it goes on in every section), but its code loads only when there is one:
// a run kept on this device (tgScrapeQueueStore's key, as text — the store itself is in that code), or Scrape opened.
// (Plain lazy: if this code cannot load there is simply no run — never a page reload for it.)
const TgScrapeQueueRunner = lazy(() => import('./components/scrape/TgScrapeQueueRunner').then(m => ({ default: m.TgScrapeQueueRunner }), () => ({ default: () => null })))
const keptRun = () => { try { return !!localStorage.getItem('lasci.games.scrapeQueue')?.includes('"queue":{') } catch { return false } }

export function TestGamePage() {
  useTgUrlSync()
  const lib = useTestGameLibrary()
  useProviderAutoSync(lib.games, !lib.isLoading && !lib.providersLoading)
  const frame = useGamesFrame(lib)
  const phone = useBreakpoint() === 'phone'
  const section = useTestGameStore(s => s.section)
  const isGameSection = section === 'library' || section === 'queue'
  const selectedId = useTestGameStore(s => s.selectedId)
  const detailOpen = useTestGameStore(s => s.detailOpen)
  const collapsed = useTestGameStore(s => s.detailCollapsed)
  const { select, openDetail, activateGame, closeDetail, setDetailCollapsed } = useTestGameStore.getState()

  const [runner, setRunner] = useState(keptRun)
  if ((section === 'scrape' || section === 'unscraped') && !runner) setRunner(true)
  const retroCounted = useMemo(() => lib.countedGames.filter(g => g.library === 'retro'), [lib.countedGames])

  // "What to save" opens from ⋯ on every screen, and from the Scrape screens' own button.
  const fieldsOpen = useTestGameStore(s => s.scrapeSettingsOpen)
  const setFieldsOpen = useTestGameStore(s => s.setScrapeSettingsOpen)
  const [fieldsUsed, setFieldsUsed] = useState(false)
  if (fieldsOpen && !fieldsUsed) setFieldsUsed(true)

  const [editId, setEditId] = useState<string | null>(null)
  const [fullId, setFullId] = useState<string | null>(null)
  const [provider, setProvider] = useState<TgGame | null>(null)
  const panelRef = useRef<HTMLElement>(null)
  const { pickRef, gestures } = usePickGesture()

  // A new visit starts every list at its top; Back to the page returns to where it was left.
  const back = useNavigationType() === 'POP'
  useState(() => { if (!back) forgetDepths() })
  const arrived = useRef(false)
  useEffect(() => { arrived.current = true }, [])

  // Looked up in the whole library, not the open list: a status changed in the
  // details can take the game out of the list, and its details must not vanish
  // mid-edit. Nothing is selected until the owner picks a game.
  const selected = useMemo(
    () => (isGameSection && selectedId ? lib.games.find(g => g.id === selectedId) ?? null : null),
    [lib.games, selectedId, isGameSection],
  )
  const detailGame = detailOpen ? selected : null

  // The open game left the library (deleted from Edit, dropped by a provider
  // refetch): close its details rather than leave them "open" with nothing
  // shown, which made the next click only swap or tuck instead of opening.
  const libSettled = !lib.isLoading && !lib.providersLoading
  useEffect(() => {
    if (detailOpen && selectedId && libSettled && !lib.games.some(g => g.id === selectedId)) {
      select(null)
      closeDetail()
    }
  }, [detailOpen, selectedId, libSettled, lib.games, select, closeDetail])

  // Widening past the phone layout swaps the full-screen sheet for the
  // overlay; the sheet's focus target unmounts with the phone tree, so hand
  // focus to the overlay or Esc would reach nothing.
  const wasPhone = useRef(phone)
  useEffect(() => {
    const was = wasPhone.current
    wasPhone.current = phone
    if (was && !phone && detailOpen && !collapsed) requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
  }, [phone, detailOpen, collapsed])

  // ── Actions ───────────────────────────────────────────────────────────────
  const planThis = usePlanThis()
  const actions: TgActions = useMemo(() => ({
    openEdit: (id) => setEditId(id),
    openFull: (id) => setFullId(id),
    openProvider: (g) => setProvider(g),
    // THE Plan helper (items/usePlanThis): the game's open plan, or a new one linked to the game.
    planSession: (g) => { void planThis({ kind: 'game', id: g.id, title: g.title }) },
  }), [planThis])
  // Phone: a tap opens the full-screen sheet. Wider: an arrow key only walks
  // the selection (an open overlay follows it); a click opens the overlay and
  // leaves focus alone; Enter opens it and moves focus in.
  const onSelect = useCallback((id: string) => {
    const pick = pickRef.current
    pickRef.current = null
    if (phone) openDetail(id)
    else if (pick === 'arrow') {
      select(id)
      // The expanded overlay covers the right-hand columns. Walking onto a
      // card underneath it tucks the overlay into its tab (which follows the
      // selection) so the card being chosen is actually visible.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const panel = panelRef.current
        const card = document.querySelector<HTMLElement>(`[data-game-id="${CSS.escape(id)}"]`)
        if (!panel || !card || !panel.isConnected) return
        const p = panel.getBoundingClientRect()
        const c = card.getBoundingClientRect()
        if (p.width > 0 && c.right > p.left + 8 && c.bottom > p.top && c.top < p.bottom) setDetailCollapsed(true)
      }))
    }
    else if (activateGame(id) === 'opened' && pick === 'keyboard') {
      requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
    }
  }, [phone, pickRef, openDetail, select, activateGame, setDetailCollapsed])
  // Random draws from exactly what the open list shows (platform, status,
  // genre and search all applied) and opens it — always expanded: a pick that
  // only moved the tucked tab showed nothing.
  const pickRandom = useCallback(() => {
    const id = pickRandomId(pickableGames(lib), useTestGameStore.getState().selectedId)
    if (id) openDetail(id)
    else toast.info('No game to pick from here')
  }, [lib, openDetail])
  const onRandom = isGameSection && !lib.isLoading ? pickRandom : undefined
  useRandomKey(onRandom)
  const closeModal = useCallback((which: 'edit' | 'full' | 'provider') => {
    if (which === 'edit') setEditId(null)
    else if (which === 'full') setFullId(null)
    else setProvider(null)
  }, [])

  // The words of the games on screen, and of a pressed card, are read before a game is opened.
  const textsRoot = useTextsReadAhead({ games: lib.games, active: isGameSection && !lib.isLoading, selected })

  const known = !lib.isLoading && !lib.isError
  // Room for the expanded overlay beside the queue: its rows' controls sit at the right edge.
  const reserve = !phone && section === 'queue' && detailGame != null && !collapsed

  return (
    <TgRanksContext.Provider value={frame.ranks}>
    <TgGamesContext.Provider value={lib.games}>
    <ArrivedContext.Provider value={arrived}>
      <div ref={textsRoot} {...gestures}>
        <PageContainer className={cx(reserve && 'min-[1000px]:!pr-[calc(25rem+1.5rem)] 2xl:!pr-[calc(26.25rem+1.5rem)]')}>
          <GamesHeader
            phone={phone} queued={known ? frame.queued : null} toFix={known ? frame.fix?.total ?? null : null}
            more={<GamesMore phone={phone} hidden={frame.hidden} onRandom={onRandom} />}
          />
          {section === 'library' ? <GamesLibrary lib={lib} frame={frame} phone={phone} selectedId={selected?.id ?? null} onSelect={onSelect} />
            : section === 'queue' ? <GamesQueue lib={lib} frame={frame} phone={phone} selectedId={selected?.id ?? null} onSelect={onSelect} onPlan={actions.planSession} />
            : section === 'fix' ? <FixHome counts={known ? frame.fix : null} />
            : <GameScreen lib={lib} phone={phone} section={section} onOpenDetail={actions.openFull} />}
        </PageContainer>
      </div>
      {section === 'library' && <TopButton />}
      {!phone && isGameSection && (
        <TgDetailOverlay
          game={detailGame} collapsed={collapsed} actions={actions} panelRef={panelRef}
          onCollapse={() => setDetailCollapsed(true)} onExpand={() => setDetailCollapsed(false)} onClose={closeDetail}
        />
      )}
      <TgExcludedPlatformsDialog groups={frame.groups} />
      {fieldsUsed && <Suspense fallback={null}><TgScrapeSettings open={fieldsOpen} onClose={() => setFieldsOpen(false)} /></Suspense>}
      {runner && <Suspense fallback={null}><TgScrapeQueueRunner games={retroCounted} loading={lib.isLoading} /></Suspense>}
      <TgModals
        phone={phone} actions={actions} sheetGame={collapsed ? null : detailGame} onCloseSheet={closeDetail}
        editId={editId} fullId={fullId} provider={provider} onClose={closeModal}
      />
    </ArrivedContext.Provider>
    </TgGamesContext.Provider>
    </TgRanksContext.Provider>
  )
}
