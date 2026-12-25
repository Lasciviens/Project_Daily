import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ErrorBoundary } from '../../../shared/components/ErrorBoundary'
import { ModalShell } from '../../../shared/modals'
import type { PopupNav } from '../../../shared/modals/usePopupSteps'
import { cx } from '../../../shared/ui'
import { lazyWithReload } from '../../../shared/utils/lazyWithReload'
import type { SteamGame } from '../api/steamApi'
import { psnGamesFromLibrary } from '../api/psnLibraryFallback'
import { readGameTextsAhead } from '../hooks/gameTexts'
import { openIgdbFor } from '../test-game/components/igdb/openIgdb'
import { useStableValue } from '../test-game/components/useStableValue'
import { useSteamExtras } from '../test-game/components/useSteamExtras'
import { ChunkFailedDialog } from '../test-game/page/GamesStates'
import { sceneImages, seriesSiblings, type TgGame } from '../test-game/testGameModel'
import { useTestGameStore } from '../test-game/testGameStore'
import { Fold } from './Fold'
import { GameFacts } from './GameFacts'
import { GameFooter } from './GameFooter'
import { GameHead } from './GameHead'
import { GameIgdb } from './GameIgdb'
import { GameNotes } from './GameNotes'
import { GameProgress } from './GameProgress'
import { GameScrapeRecord } from './GameScrapeRecord'
import { GameSeries } from './GameSeries'
import { GameShots } from './GameShots'
import { GameStorage } from './GameStorage'
import { GameText, GameTextWaiting } from './GameText'
import { igdbHint, scrapeHint } from './hints'
import type { OpenedGame } from './useOpenedGame'

// What opens over the popup loads on first use.
const GameEdit = lazyWithReload('game-edit', () => import('./GameEdit').then(m => m.default), ChunkFailedDialog)
const GamePlatforms = lazyWithReload('game-platforms', () => import('./GamePlatforms').then(m => m.default), ChunkFailedDialog)
const SteamGameModal = lazyWithReload('games-steam', () => import('../components/SteamGameModal').then(m => m.SteamGameModal), ChunkFailedDialog)
const PsnGameModal = lazyWithReload('games-psn', () => import('../components/PsnGameModal').then(m => m.PsnGameModal), ChunkFailedDialog)

/** A saved library row, shaped as the live Steam answer its popup expects. */
function toSteamGame(g: TgGame): SteamGame {
  const last = g.last_played_at ? Math.floor(Date.parse(g.last_played_at) / 1000) : undefined
  return { appid: g.steamAppId ?? 0, name: g.title, playtime_forever: Math.round((g.play_seconds ?? 0) / 60), rtime_last_played: Number.isFinite(last) ? last : undefined }
}
const firstText = (...xs: (string | null | undefined)[]) => xs.map(x => x?.trim()).find(Boolean) ?? null

/**
 * One game, on every screen size (the look the owner picked, 24.12.2026; docs/design/games-look/C-phone-game.png): the
 * head, what the owner does with it (status, stars, notes), its words and pictures, and the rest of the record folded.
 * A phone reads it as one column; from 768px what you act on stands on the left, what you read on the right, and the
 * record under both.
 */
export function GamePopup({ opened, nav, near, onBack, onOpen, onClose }: {
  opened: OpenedGame & { game: TgGame }
  nav?: PopupNav
  /** The games before and after it in the list: their words are read ahead. */
  near: readonly (string | undefined)[]
  onBack?: () => void
  /** Opens a game named in this one (its series, a similar game). */
  onOpen: (id: string) => void
  onClose: () => void
}) {
  const { game, texts: { texts, ready, failed, retry }, games, rank } = opened
  const [sheet, setSheet] = useState<'edit' | 'platforms' | 'provider' | null>(null)
  const closeSheet = () => setSheet(null)
  // Turning through a list passes a game every moment: pictures and the record load for the one it rests on.
  const settled = useStableValue(game.id, 250) === game.id
  const extras = useSteamExtras(game.steamAppId)
  const images = useMemo(() => sceneImages(game, extras.screenshots), [game, extras.screenshots])
  const fullSize = useMemo(() => Object.fromEntries(extras.screenshots.map((t, i) => [t, extras.fullScreenshots[i]])), [extras.screenshots, extras.fullScreenshots])

  // Another game in the same popup starts at its top.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { top.current?.closest('.scroll-y')?.scrollTo({ top: 0 }) }, [game.id])

  // ← and → turn to the game before and after, except while typing, in a menu or under a sheet that is open over it.
  const navRef = useRef(nav)
  useEffect(() => { navRef.current = nav })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !(e.target instanceof Element)) return
      if (e.target.closest('input, textarea, select, .select-button, [contenteditable="true"], [role="menu"], [role="listbox"]')) return
      if (!top.current?.closest('[role="dialog"]')?.contains(e.target)) return
      const go = e.key === 'ArrowLeft' ? navRef.current?.onPrev : e.key === 'ArrowRight' ? navRef.current?.onNext : undefined
      if (go) { e.preventDefault(); go() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const qc = useQueryClient()
  const around = near.join(',')
  useEffect(() => {
    if (!settled || !around) return
    const ids = around.split(',')
    void readGameTextsAhead(qc, games.filter(g => ids.includes(g.id)))
  }, [qc, settled, around, games])

  // Scrape and IGDB are screens of the Games page: the popup makes way for them, from any page.
  const navigate = useNavigate()
  const elsewhere = useLocation().pathname !== '/games'
  // A new route closes every popup and Back passes over the entries they leave; on the page itself the popup closes first.
  const leaveTo = (go: () => void) => () => { if (elsewhere) { go(); navigate('/games') } else { onClose(); go() } }
  const scrape = leaveTo(() => useTestGameStore.getState().openScrape(game.id))
  const findOnIgdb = leaveTo(() => openIgdbFor(game.id))

  // Not ready: the row says a description (or the storyline that stands in for one) is coming. Its place holds lines, or
  // says the read failed — and Steam's store text never shows first only to be replaced.
  const description = ready ? firstText(texts.description, extras.description, texts.storyline) : null
  const storyline = firstText(texts.storyline)
  // A game with nothing to read gets its record beside what you do, not under an empty half.
  const reads = !ready || description != null || images.length > 0
  const series = useMemo(() => seriesSiblings(games, game), [games, game])

  return (
    <>
      <ModalShell
        onClose={onClose} size="xl" ariaLabel={`${game.title} details`} heroToEdge bodyClassName=""
        hero={<GameHead game={game} settled={settled} steamGenre={extras.genre} nav={nav} onBack={onBack} />}
        footer={<GameFooter game={game} rank={rank} onScrape={scrape} onEdit={() => setSheet('edit')} onPlatforms={() => setSheet('platforms')} onProvider={() => setSheet('provider')} onDeleted={onClose} />}
      >
        <div ref={top} />
        {/* `relative`: what is placed absolutely in here (a word for screen readers) scrolls with it, never stretches the panel. */}
        <div key={game.id} className="relative flex flex-col gap-5 px-4 pb-5 pt-3 sm:px-5 md:grid md:grid-cols-[19rem_minmax(0,1fr)] md:items-start md:gap-x-6 [@media(max-height:499px)]:pt-2 [@media(max-height:499px)]:md:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="contents md:flex md:min-w-0 md:flex-col md:gap-5">
            <div className="order-1"><GameProgress game={game} /></div>
            <div className="order-3"><GameNotes game={game} /></div>
          </div>
          {reads && (
            <div className="order-2 flex min-w-0 flex-col gap-5">
              {!ready && <GameTextWaiting failed={failed} onRetry={retry} />}
              {description && <GameText text={description} />}
              <GameShots images={images} title={game.title} fullSize={fullSize} defer={!settled} />
              {storyline && storyline !== description && <GameText text={storyline} label="Storyline" />}
            </div>
          )}
          {/* Each draws stored records of a loose shape: a bad field loses its own part, never the popup. */}
          <div className={cx('order-4 flex min-w-0 flex-col gap-2', reads && 'md:col-span-2')}>
            <Fold id="details" title="Details" open><ErrorBoundary label="Details" action="games_detail_fields"><GameFacts game={game} store={extras} /></ErrorBoundary></Fold>
            {/* Only when two of the series' games are here. */}
            {series && <Fold id="series" title="Series" hint={`${series.series} · ${series.completed} of ${series.games.length} completed`}><GameSeries games={series.games} current={game.id} onOpen={onOpen} /></Fold>}
            {/* Before migration 121 the column is absent (undefined), not null. */}
            {game.igdb_id !== undefined && (
              <Fold id="igdb" title="IGDB" hint={igdbHint(game)}>
                <ErrorBoundary label="IGDB" action="games_detail_igdb">{settled && <GameIgdb game={game} games={games} onOpen={onOpen} onFind={findOnIgdb} />}</ErrorBoundary>
              </Fold>
            )}
            {game.library === 'retro' && (
              <Fold id="screenscraper" title="ScreenScraper" hint={scrapeHint(game)}>
                <ErrorBoundary label="ScreenScraper" action="games_detail_screenscraper">{settled && <GameScrapeRecord game={game} onScrape={scrape} />}</ErrorBoundary>
              </Fold>
            )}
            <Fold id="storage" title="Storage" hint="What it keeps">
              <ErrorBoundary label="Storage" action="games_detail_storage">{settled && <GameStorage gameId={game.id} />}</ErrorBoundary>
            </Fold>
          </div>
        </div>
      </ModalShell>
      <Suspense fallback={null}>
        {sheet === 'edit' && <GameEdit gameId={game.id} onClose={closeSheet} />}
        {sheet === 'platforms' && <GamePlatforms gameId={game.id} onClose={closeSheet} />}
        {sheet === 'provider' && game.library === 'steam' && <ErrorBoundary label="Steam" action="test_game_steam_modal"><SteamGameModal game={toSteamGame(game)} onClose={closeSheet} /></ErrorBoundary>}
        {sheet === 'provider' && game.library === 'playstation' && <ErrorBoundary label="PlayStation" action="test_game_psn_modal"><PsnGameModal game={psnGamesFromLibrary([game])[0]} onClose={closeSheet} /></ErrorBoundary>}
      </Suspense>
    </>
  )
}
