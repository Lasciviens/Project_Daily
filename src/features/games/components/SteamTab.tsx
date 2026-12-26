import { useState, useMemo, useCallback } from 'react'
import { differenceInCalendarDays } from 'date-fns'
import { Link } from 'react-router-dom'
import { useQueryClient, useQuery } from '@tanstack/react-query'
import { Gamepad2, SearchX } from 'lucide-react'
import { useSteamProfile, useSteamOwnedGames, useSteamLevelBadges } from '../hooks/useSteam'
import { SteamGameModal } from './SteamGameModal'
import { steamGameHeaderUrl, fetchSteamAppTypes, type SteamGame } from '../api/steamApi'
import { steamKind, isHiddenEntry, visibleEntries, countHidden } from '../providerEntries'
import { InfoBubble } from '../../../shared/components/InfoBubble'
import { ProviderGridSkeleton } from './ProviderSkeletons'
import { ImportProviderButton } from './ImportProviderButton'
import { steamImportRows } from '../api/providerImportRows'
import type { ProviderGameInput } from '../api/gamesApi'
import { formatPlaytime } from '../api/playtimeFormat'
import { useLibraryGames } from '../hooks/useGames'
import { Truncate } from '../../../shared/ui/Truncate'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import { FailedRead } from '../../../shared/components/FailedRead'
import { ListSearch, SortPick, type SortChoice } from '../../../shared/components/ListBar'
import { Button, EmptyState, RefreshButton, Skeleton, SwitchLine } from '../../../shared/ui'
import { daysAgo } from '../../../shared/utils/dayWords'

// Steam integration — read-only proxy through the `steam-api` edge function
// (personal Web API key + SteamID64 in Vault). Everything about the user is a
// live passthrough with no local table; only store metadata is cached
// server-side (`steam_apps`, migration 092) because Steam rate-limits that
// endpoint hard. See docs/features/games.md.

const PERSONA_STATE: Record<number, string> = {
  0: 'Offline', 1: 'Online', 2: 'Busy', 3: 'Away',
  4: 'Snooze', 5: 'Looking to trade', 6: 'Looking to play',
}

type SortKey = 'playtime' | 'recent' | 'name'

const SORTS: readonly SortChoice<SortKey>[] = [
  { value: 'playtime', label: 'By playtime' },
  { value: 'recent', label: 'Last played' },
  { value: 'name', label: 'A → Z' },
]

function relativeDay(unix?: number): string | null {
  return unix ? daysAgo(differenceInCalendarDays(new Date(), new Date(unix * 1000))) : null
}

function NotConfigured() {
  return (
    <div className="max-w-2xl mx-auto text-center py-12 px-4">
      <p className="text-4xl mb-3">🖥️</p>
      <h2 className="text-lead font-bold text-fg mb-1">Steam — not configured yet</h2>
      <p className="text-body text-fg-muted">
        Steam is configured server-side. See <Link to="/settings?tab=subscriptions" className="text-accent-600 underline">Settings → Subscriptions</Link> for its status and setup steps.
      </p>
    </div>
  )
}

function GameCard({ game, onOpen }: { game: SteamGame; onOpen: () => void }) {
  const [imgOk, setImgOk] = useState(true)
  const last = relativeDay(game.rtime_last_played)
  const deck = game.playtime_deck_forever ?? 0
  return (
    <button onClick={onOpen}
      className="card-interactive press-feedback flex flex-col overflow-hidden text-left">
      <div className="bg-surface-2 relative" style={{ aspectRatio: '460/215' }}>
        {imgOk
          ? <img src={steamGameHeaderUrl(game.appid)} alt={game.name} loading="lazy"
                 onError={() => setImgOk(false)} className="w-full h-full object-cover" />
          : <div className="w-full h-full flex items-center justify-center text-2xl">🎮</div>}
        {deck > 0 && (
          <span className="absolute top-1.5 right-1.5 text-micro font-bold bg-black/70 text-white px-1.5 py-0.5 rounded"
            title={`${formatPlaytime(deck)} on Steam Deck`}>🎮 {formatPlaytime(deck)}</span>
        )}
      </div>
      <div className="p-2 flex-1">
        <Truncate as="p" lines={2} className="text-meta font-semibold text-fg leading-snug">{game.name}</Truncate>
        <p className="text-micro text-fg-muted mt-1">
          {formatPlaytime(game.playtime_forever)}
          {game.playtime_2weeks ? ` · ${formatPlaytime(game.playtime_2weeks)} last 2 weeks` : last ? ` · ${last}` : ''}
        </p>
      </div>
    </button>
  )
}

function RecentStrip({ games, onOpen }: { games: SteamGame[]; onOpen: (g: SteamGame) => void }) {
  if (!games.length) return null
  return (
    <div className="mb-5">
      <h3 className="section-label mb-2">Last 2 weeks</h3>
      <PagedStrip noun="games" className="flex gap-2 pb-1">
        {games.map(g => (
          <button key={g.appid} onClick={() => onOpen(g)}
            className="group-box press-feedback w-44 shrink-0 [@media(hover:hover)]:hover:bg-surface-hover overflow-hidden text-left">
            <div className="bg-surface-2" style={{ aspectRatio: '460/215' }}>
              <img src={steamGameHeaderUrl(g.appid)} alt={g.name} loading="lazy" className="w-full h-full object-cover" />
            </div>
            <div className="p-2">
              <Truncate as="p" className="text-micro font-semibold text-fg">{g.name}</Truncate>
              <p className="text-micro text-accent-600 font-medium">{formatPlaytime(g.playtime_2weeks ?? 0)} this period</p>
            </div>
          </button>
        ))}
      </PagedStrip>
    </div>
  )
}

const GRID = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3'

export function SteamTab() {
  const qc = useQueryClient()
  const profile = useSteamProfile()
  const owned = useSteamOwnedGames()
  // Two Steam round trips for one line of header text — queued behind the
  // library rather than competing with it for the first paint.
  const levelBadges = useSteamLevelBadges(!!owned.data)
  // Last played by default: "what was I on?" is the question a library is
  // opened with far more often than "what have I sunk the most hours into",
  // and the all-time leader never changes.
  const [sort, setSort] = useState<SortKey>('recent')
  const [search, setSearch] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [openGame, setOpenGame] = useState<SteamGame | null>(null)

  // Derived, not fetched: GetOwnedGames already returns `playtime_2weeks`.
  const recentGames = useMemo(
    () => (owned.data?.games ?? [])
      .filter(g => (g.playtime_2weeks ?? 0) > 0)
      .sort((a, b) => (b.playtime_2weeks ?? 0) - (a.playtime_2weeks ?? 0))
      .slice(0, 12),
    [owned.data])

  // Store types for what is already cached. Enabled only once the library has
  // landed — it is a read of our OWN table, but there is nothing to ask about
  // before then, and the tab's whole design is one thing at a time.
  const appTypes = useQuery({
    queryKey: ['steam', 'app-types', owned.data?.games.length ?? 0],
    queryFn: () => fetchSteamAppTypes((owned.data?.games ?? []).map(g => g.appid)),
    enabled: (owned.data?.games.length ?? 0) > 0,
    staleTime: 10 * 60_000,
  })
  const kindOfApp = useCallback(
    (g: SteamGame) => steamKind(appTypes.data?.get(g.appid)),
    [appTypes.data],
  )
  // Our OWN rows for this library, so an explicit "hide" (stored as a status,
  // migration 102) is honoured here and not just inside the modal that set it.
  const { byRef } = useLibraryGames('steam')
  const isHidden = useCallback(
    (g: SteamGame) => isHiddenEntry(kindOfApp(g), byRef.get(String(g.appid))?.play_status),
    [kindOfApp, byRef],
  )
  const hiddenCount = useMemo(
    () => countHidden(owned.data?.games ?? [], isHidden),
    [owned.data, isHidden],
  )

  const games = useMemo(() => {
    let gs = visibleEntries(owned.data?.games ?? [], isHidden, showHidden)
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      gs = gs.filter(g => g.name?.toLowerCase().includes(q))
    }
    return [...gs].sort((a, b) => {
      if (sort === 'name') return (a.sort_as ?? a.name).localeCompare(b.sort_as ?? b.name)
      if (sort === 'recent') return (b.rtime_last_played ?? 0) - (a.rtime_last_played ?? 0)
      return b.playtime_forever - a.playtime_forever
    })
  }, [owned.data, sort, search, showHidden, isHidden])

  if ((profile.error as Error)?.message === 'not_configured') return <NotConfigured />

  const player = profile.data
  // Summed in MINUTES (Steam's own unit) rather than pre-rounded to hours,
  // so the formatter still has the remainder to show.
  const totalMinutes = (owned.data?.games ?? []).reduce((s, g) => s + g.playtime_forever, 0)

  const importRows: ProviderGameInput[] = steamImportRows(owned.data?.games ?? [])

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div className="flex items-center gap-3">
          {player?.avatarfull && <img src={player.avatarfull} alt="" className="w-11 h-11 rounded-control border border-line" />}
          <div>
            <p className="text-body font-bold text-fg">{player?.personaname ?? (profile.isLoading ? <Skeleton className="my-0.5 h-4 w-28" /> : 'Steam')}</p>
            {player && (
              <p className="text-meta text-fg-muted">
                {player.gameextrainfo ? `▶ Playing ${player.gameextrainfo}` : (PERSONA_STATE[player.personastate] ?? '—')}
                {levelBadges.data?.level != null && ` · Level ${levelBadges.data.level}`}
              </p>
            )}
            {player && (player.loccountrycode || player.timecreated) && (
              <p className="text-micro text-fg-muted">
                {[
                  player.loccountrycode,
                  player.timecreated ? `since ${new Date(player.timecreated * 1000).getFullYear()}` : null,
                ].filter(Boolean).join(' · ')}
                {player.profileurl && (
                  <a href={player.profileurl} target="_blank" rel="noreferrer" className="ml-1.5 text-accent-600 hover:underline">profile ↗</a>
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ImportProviderButton library="steam" source="steam" games={importRows} />
          <RefreshButton what="your Steam games" onClick={() => { void qc.invalidateQueries({ queryKey: ['steam'] }) }} busy={owned.isFetching} />
        </div>
      </div>

      {recentGames.length > 0 && <RecentStrip games={recentGames} onOpen={setOpenGame} />}

      {owned.isLoading && <ProviderGridSkeleton what="your Steam games" className={GRID} shape="aspect-[460/215] w-full" />}
      {owned.error && (owned.error as Error).message !== 'not_configured' && (
        <FailedRead what="your Steam games" error={owned.error} where="Games → Steam" onRetry={() => { void owned.refetch() }} retrying={owned.isFetching} />
      )}
      {!owned.isLoading && !owned.error && (owned.data?.games.length ?? 0) === 0 && (
        <EmptyState bordered icon={<Gamepad2 />} title="No games found" description="“Game details” may be private on your Steam profile." />
      )}

      {(owned.data?.games.length ?? 0) > 0 && (
        <>
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <ListSearch name="steam-games" label="Search games" placeholder="Search games" value={search} onChange={setSearch} className="min-w-[9rem] max-w-xs flex-1" />
            <SortPick value={sort} options={SORTS} onChange={setSort} />
            {/* Only offered once something is actually hidden: a toggle that
                would change nothing is noise. */}
            {hiddenCount > 0 && (
              <SwitchLine dense on={showHidden} onChange={setShowHidden} label="Show hidden">
                Show hidden ({hiddenCount})
                <InfoBubble label="What counts as hidden?">
                  Entries whose Steam store page says they are DLC, a demo, a soundtrack, a video
                  or a tool, plus anything you have hidden yourself from a game's own panel.
                  Most of a large library has never had its store page fetched — Steam rate-limits
                  that hard — and anything unclassified stays visible, because hiding it would
                  look like the app losing your library.
                </InfoBubble>
              </SwitchLine>
            )}
            <p className="text-meta text-fg-muted ml-auto">
              {games.length} games · {formatPlaytime(totalMinutes)} played
            </p>
          </div>
          {games.length === 0 && search.trim() !== '' && (
            <EmptyState bordered icon={<SearchX />} title="No games match" action={<Button tip="Clear the search" onClick={() => setSearch('')}>Clear</Button>} />
          )}
          <div className={GRID}>
            {games.map(g => <GameCard key={g.appid} game={g} onOpen={() => setOpenGame(g)} />)}
          </div>
        </>
      )}

      {openGame && <SteamGameModal game={openGame} onClose={() => setOpenGame(null)} />}
    </div>
  )
}
