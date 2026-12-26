import { useState, useMemo, useCallback } from 'react'
import { differenceInCalendarDays } from 'date-fns'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Gamepad2, SearchX } from 'lucide-react'
import {
  usePsnStatus, usePsnProfile, usePsnPlayedGames, usePsnPurchasedGames, usePsnTitles,
} from '../hooks/usePlayStation'
import { PsnGameModal } from './PsnGameModal'
import { InfoBubble } from '../../../shared/components/InfoBubble'
import { ProviderGridSkeleton } from './ProviderSkeletons'
import { parsePlayDurationMinutes, isPsnReauthRequired, type PsnPlayedGame, type PsnTrophyTitle } from '../api/psnApi'
import {
  mergeOwnership, psnKind, isHiddenEntry, visibleEntries, countHidden,
  OWNERSHIP_LABEL, type Ownership,
} from '../providerEntries'
import { psnGamesFromLibrary, psnRecentlyPlayed } from '../api/psnLibraryFallback'
import { useLibraryGames } from '../hooks/useGames'
import { ImportProviderButton } from './ImportProviderButton'
import { psnImportRows } from '../api/providerImportRows'
import { PsnNpssoForm } from './PsnNpssoForm'
import { npssoLifetime, npssoLifetimeLabel } from '../api/psnTokenLifetime'
import { formatPlaytime } from '../api/playtimeFormat'
import type { ProviderGameInput } from '../api/gamesApi'
import { Truncate } from '../../../shared/ui/Truncate'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import { FailedRead } from '../../../shared/components/FailedRead'
import { ListSearch, SortPick, type SortChoice } from '../../../shared/components/ListBar'
import { Button, EmptyState, ProgressBar, RefreshButton, Skeleton, SwitchLine } from '../../../shared/ui'
import { SegmentedControl } from '../../../shared/components/SegmentedControl'
import { num } from '../../../shared/utils/number'
import { daysAgo } from '../../../shared/utils/dayWords'

// PlayStation integration — the community npsso-cookie flow (Sony has no
// official API; see docs/features/games.md's research note).
// UNVERIFIED against a real account in this authoring session — response
// shapes are read defensively with fallbacks.
//
// Two views over two genuinely different Sony datasets, deliberately not
// merged into one grid: the LIBRARY is keyed by store SKU and carries real
// playtime; TROPHIES are keyed by trophy-set id and carry completion. Sony's
// bridge between the two ids takes 5 titles per request, so joining them
// across a whole library is not viable — a game's modal bridges its own id
// on open instead.

type View = 'library' | 'trophies'
type SortKey = 'playtime' | 'recent' | 'name'

const SORTS: readonly SortChoice<SortKey>[] = [
  { value: 'playtime', label: 'By playtime' },
  { value: 'recent', label: 'Last played' },
  { value: 'name', label: 'A → Z' },
]

function relativeDay(iso?: string): string | null {
  return iso ? daysAgo(differenceInCalendarDays(new Date(), new Date(iso))) : null
}

const GRID = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-3'

function GameCard({ game, ownership, onOpen }: {
  game: PsnPlayedGame
  ownership: Ownership | undefined
  onOpen: () => void
}) {
  const [imgOk, setImgOk] = useState(true)
  const minutes = parsePlayDurationMinutes(game.playDuration)
  const last = relativeDay(game.lastPlayedDateTime)
  return (
    <button onClick={onOpen}
      className="card-interactive press-feedback flex flex-col overflow-hidden text-left">
      <div className="bg-surface-2 relative" style={{ aspectRatio: '1/1' }}>
        {game.imageUrl && imgOk
          ? <img src={game.imageUrl} alt={game.name} loading="lazy" onError={() => setImgOk(false)}
                 className="w-full h-full object-cover" />
          : <div className="w-full h-full flex items-center justify-center text-2xl">🎮</div>}
        {/* "PS+ & Own" is a real state and Sony reports it as two separate
            rows for one title — showing only one of them makes a game you
            paid for read as a rental. */}
        {ownership && (
          <span className={`absolute top-1.5 right-1.5 text-micro font-bold px-1.5 py-0.5 rounded text-white ${
            ownership === 'both' ? 'bg-violet-600/90' : ownership === 'plus' ? 'bg-blue-500/90' : 'bg-ink-600/90'
          }`}>{OWNERSHIP_LABEL[ownership]}</span>
        )}
      </div>
      <div className="p-2 flex-1">
        <Truncate as="p" lines={2} className="text-meta font-semibold text-fg leading-snug">{game.name}</Truncate>
        <p className="text-micro text-fg-muted mt-1">
          {minutes > 0 ? formatPlaytime(minutes) : '—'}{last ? ` · ${last}` : ''}
        </p>
      </div>
    </button>
  )
}

function TrophyCard({ title, onOpen }: { title: PsnTrophyTitle; onOpen: () => void }) {
  const [imgOk, setImgOk] = useState(true)
  // Sony omits the counts entirely on some titles, and psn-api's own types
  // don't admit it — a missing object here used to take the whole grid down.
  const t = title.earnedTrophies ?? { bronze: 0, silver: 0, gold: 0, platinum: 0 }
  return (
    <button onClick={onOpen}
      className="card-interactive press-feedback flex flex-col overflow-hidden text-left">
      <div className="bg-surface-2" style={{ aspectRatio: '1/1' }}>
        {title.trophyTitleIconUrl && imgOk
          ? <img src={title.trophyTitleIconUrl} alt={title.trophyTitleName} loading="lazy"
                 onError={() => setImgOk(false)} className="w-full h-full object-cover" />
          : <div className="w-full h-full flex items-center justify-center text-2xl">🏆</div>}
      </div>
      <div className="p-2 flex-1">
        <Truncate as="p" lines={2} className="text-meta font-semibold text-fg leading-snug">{title.trophyTitleName}</Truncate>
        <div className="flex items-center gap-1.5 mt-1 text-micro text-fg-muted">
          {t.platinum > 0 && <span title="Platinum">🏆{t.platinum}</span>}
          <span>🥇{t.gold}</span><span>🥈{t.silver}</span><span>🥉{t.bronze}</span>
        </div>
        <ProgressBar value={(title.progress ?? 0) / 100} tone="success" label={`${title.trophyTitleName}, trophies earned`} className="mt-1.5" />
      </div>
    </button>
  )
}

// A dead session can also surface from a LIST call rather than from the gate:
// the profile query may still be serving a cached success when the library
// call is the first to hit Sony's rejection. Wherever it lands, it reads as
// the same actionable sentence rather than one more "couldn't load".
function LoadError({ error, what }: { error: unknown; what: string }) {
  if (isPsnReauthRequired(error)) {
    return (
      <div className="max-w-md mx-auto py-8">
        <p className="text-body text-fg-muted text-center mb-3">Your PlayStation session expired.</p>
        <div className="group-box p-4">
          <PsnNpssoForm />
        </div>
      </div>
    )
  }
  return (
    <FailedRead what={what} error={error} where="Games → PlayStation" />
  )
}

function ConnectedView() {
  const qc = useQueryClient()
  const profile = usePsnProfile(true)
  const played = usePsnPlayedGames(true)
  // Enrichment (PS Plus badges) — queued behind the library, and Sony's
  // most fragile endpoint, so it must never gate the page.
  const purchased = usePsnPurchasedGames(!!played.data)
  const [view, setView] = useState<View>('library')
  // The trophy-set list is a separate Sony dataset — only fetched if the
  // user actually switches to that view.
  const titles = usePsnTitles(view === 'trophies')

  // Last played by default, like Steam: a library is opened to answer "what
  // was I on?" far more often than "what have I sunk the most hours into".
  const [sort, setSort] = useState<SortKey>('recent')
  const [search, setSearch] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [openGame, setOpenGame] = useState<PsnPlayedGame | null>(null)
  const [openTitle, setOpenTitle] = useState<PsnTrophyTitle | null>(null)

  // Bought, in the catalogue, or BOTH. An earlier version kept only the
  // PS_PLUS rows, which is exactly the half that makes a purchase invisible.
  const ownershipByTitleId = useMemo(
    () => mergeOwnership(purchased.data?.games ?? []),
    [purchased.data],
  )

  // Our own saved rows: the fallback the grid paints from while Sony is still
  // being reached, AND the source of an explicit per-title "hide".
  const { games: dbGames, byRef } = useLibraryGames('playstation')
  const usingSavedLibrary = !played.data && dbGames.length > 0
  const sourceGames = useMemo(
    () => played.data ?? psnGamesFromLibrary(dbGames),
    [played.data, dbGames],
  )

  const isHidden = useCallback(
    (g: PsnPlayedGame) => isHiddenEntry(psnKind(g.category), byRef.get(g.titleId)?.play_status),
    [byRef],
  )
  const hiddenCount = useMemo(() => countHidden(sourceGames, isHidden), [sourceGames, isHidden])

  // PSN exposes NO per-period playtime — only a cumulative lifetime total and
  // the last session's timestamp — so this is "played in the last two weeks",
  // not "hours in the last two weeks". Steam's equivalent strip really does
  // have the hours; claiming the same here would be inventing a number.
  const recentGames = useMemo(
    () => psnRecentlyPlayed(visibleEntries(sourceGames, isHidden, showHidden)).slice(0, 12),
    [sourceGames, isHidden, showHidden],
  )

  const games = useMemo(() => {
    let gs = visibleEntries(sourceGames, isHidden, showHidden)
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      gs = gs.filter(g => g.name?.toLowerCase().includes(q))
    }
    return [...gs].sort((a, b) => {
      if (sort === 'name') return (a.name ?? '').localeCompare(b.name ?? '')
      if (sort === 'recent') {
        return new Date(b.lastPlayedDateTime ?? 0).getTime() - new Date(a.lastPlayedDateTime ?? 0).getTime()
      }
      return parsePlayDurationMinutes(b.playDuration) - parsePlayDurationMinutes(a.playDuration)
    })
  }, [sourceGames, sort, search, showHidden, isHidden])

  const p = profile.data?.profile
  const summary = profile.data?.summary
  const avatar = p?.avatars?.find(a => a.size === 'l')?.url ?? p?.avatars?.[0]?.url
  // Summed in MINUTES, not pre-rounded to hours: rounding first threw away
  // the remainder the formatter is meant to show.
  const totalMinutes = sourceGames.reduce((s, g) => s + parsePlayDurationMinutes(g.playDuration), 0)

  // PSN reports playtime as an ISO-8601 duration and keys games by store SKU
  // (npTitleId). Converted to seconds here so `games.play_seconds` has one
  // unit whatever the provider. `imageUrl` is a public Sony CDN URL with no
  // credentials in it, unlike ScreenScraper's, so it can be stored as-is.
  const importRows: ProviderGameInput[] = psnImportRows(played.data ?? [])

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div className="flex items-center gap-3">
          {avatar && <img src={avatar} alt="" className="w-11 h-11 rounded-control border border-line" />}
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-body font-bold text-fg">{p?.onlineId ?? (profile.isLoading ? <Skeleton className="my-0.5 h-4 w-28" /> : 'PlayStation')}</p>
              {p?.isPlus && (
                <span className="chip">PS Plus</span>
              )}
            </div>
            {summary?.earnedTrophies && (
              <p className="text-meta text-fg-muted">
                Level {summary.trophyLevel} · 🏆 {summary.earnedTrophies.platinum} platinum ·{' '}
                {num(summary.earnedTrophies.bronze + summary.earnedTrophies.silver +
                  summary.earnedTrophies.gold + summary.earnedTrophies.platinum)} trophies
              </p>
            )}
            {(profile.data?.region || p?.aboutMe) && (
              <p className="text-micro text-fg-muted">
                {[profile.data?.region?.name, p?.aboutMe].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ImportProviderButton library="playstation" source="psn" games={importRows} />
          <RefreshButton what="your PlayStation games" onClick={() => { void qc.invalidateQueries({ queryKey: ['psn'] }) }} busy={played.isFetching} />
        </div>
      </div>

      <div className="mb-4"><SegmentedControl view fit label="PlayStation views" value={view} onChange={setView} options={[{ value: 'library', label: 'Library' }, { value: 'trophies', label: 'Trophies' }]} /></div>

      {view === 'library' && (
        <>
          {/* Grey cards only when there is genuinely nothing to show. With a
              saved library the grid paints immediately and the refresh runs
              behind it. */}
          {played.isLoading && sourceGames.length === 0 && (
            <ProviderGridSkeleton what="your PlayStation games" className={GRID} shape="aspect-square w-full" />
          )}
          {played.error && sourceGames.length === 0 && <LoadError error={played.error} what="your PlayStation games" />}
          {!played.isLoading && !played.error && games.length === 0 && sourceGames.length === 0 && (
            <EmptyState bordered icon={<Gamepad2 />} title="No played games found" />
          )}
          {sourceGames.length > 0 && (
            <>
              {usingSavedLibrary && (
                <p className="text-micro text-fg-muted mb-2">
                  Showing your saved library{played.isLoading ? ' — refreshing from PlayStation…' : ''}
                  {played.error ? ' — PlayStation could not be reached just now.' : ''}
                </p>
              )}
              {recentGames.length > 0 && !search.trim() && (
                <div className="mb-4">
                  <h3 className="section-label mb-2">
                    Last 2 weeks
                    <InfoBubble label="Why no hours?">
                      PlayStation only reports a game's LIFETIME total and the date of its last
                      session — there is no per-period playtime anywhere in its API. So this is
                      what you played recently, not how long you played it. Steam's own strip can
                      show hours because Steam actually sends them.
                    </InfoBubble>
                  </h3>
                  <PagedStrip noun="games" className="flex gap-2 pb-1">
                    {recentGames.map(g => (
                      <button key={g.titleId} onClick={() => setOpenGame(g)}
                        className="group-box press-feedback w-32 shrink-0 [@media(hover:hover)]:hover:bg-surface-hover overflow-hidden text-left">
                        <div className="bg-surface-2 aspect-square">
                          {g.imageUrl
                            ? <img src={g.imageUrl} alt={g.name} loading="lazy" className="w-full h-full object-cover" />
                            : <div className="w-full h-full flex items-center justify-center text-2xl">🎮</div>}
                        </div>
                        <div className="p-2">
                          <Truncate as="p" className="text-micro font-semibold text-fg">{g.localizedName || g.name}</Truncate>
                          <p className="text-micro text-accent-600 font-medium">{relativeDay(g.lastPlayedDateTime) ?? '—'}</p>
                        </div>
                      </button>
                    ))}
                  </PagedStrip>
                </div>
              )}
              <div className="flex items-center gap-2 mb-3 flex-wrap">
                <ListSearch name="psn-games" label="Search games" placeholder="Search games" value={search} onChange={setSearch} className="min-w-[9rem] max-w-xs flex-1" />
                <SortPick value={sort} options={SORTS} onChange={setSort} />
                {/* Only offered when Sony actually flagged something as not a
                    game — a toggle that would change nothing is noise. */}
                {hiddenCount > 0 && (
                  <SwitchLine dense on={showHidden} onChange={setShowHidden} label="Show hidden">
                    Show hidden ({hiddenCount})
                    <InfoBubble label="What counts as hidden?">
                      Entries Sony's own category says are apps or media players rather than games,
                      plus anything you have hidden yourself from a game's own panel. Anything Sony
                      does not classify stays visible — hiding what is merely unclassified would
                      look like the app losing your library.
                    </InfoBubble>
                  </SwitchLine>
                )}
                <p className="text-meta text-fg-muted ml-auto">
                  {games.length} games · {formatPlaytime(totalMinutes)} played
                </p>
              </div>
              {/* PS Plus provenance comes from Sony's most fragile call. If
                  it came back empty or partial, say so — otherwise a missing
                  PS Plus badge reads as "this game isn't from PS Plus". */}
              {(purchased.data?.note || purchased.error) && (
                <p className="text-meta text-fg-muted mb-2">
                  ⚠ PS Plus data {purchased.data?.note?.startsWith('partial') ? 'loaded only partially' : 'could not be loaded'} — badges may be missing.
                </p>
              )}
              {games.length === 0 && search.trim() !== '' && (
                <EmptyState bordered icon={<SearchX />} title="No games match" action={<Button tip="Clear the search" onClick={() => setSearch('')}>Clear</Button>} />
              )}
              <div className={GRID}>
                {games.map(g => (
                  <GameCard key={g.titleId} game={g} ownership={ownershipByTitleId.get(g.titleId)}
                    onOpen={() => setOpenGame(g)} />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {view === 'trophies' && (
        <>
          {titles.isLoading && <ProviderGridSkeleton what="your trophies" className={GRID} shape="aspect-square w-full" />}
          {titles.error && <LoadError error={titles.error} what="your trophies" />}
          {(titles.data?.length ?? 0) > 0 && (
            <>
              <p className="text-meta text-fg-muted mb-3">{titles.data!.length} games</p>
              <div className={GRID}>
                {titles.data!.map(t => (
                  <TrophyCard key={t.npCommunicationId} title={t} onOpen={() => setOpenTitle(t)} />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {openGame && (
        <PsnGameModal game={openGame}
          purchased={(purchased.data?.games ?? []).find(x => x.titleId === openGame.titleId)}
          ownership={ownershipByTitleId.get(openGame.titleId)}
          onClose={() => setOpenGame(null)} />
      )}
      {openTitle && <PsnGameModal title={openTitle} onClose={() => setOpenTitle(null)} />}
    </div>
  )
}

// AGENTS.md's "connections live in one place" rule says a feature page may
// LINK to Settings → Subscriptions but must never carry its own connect UI.
// This is a deliberate, narrow exception the user asked for (2026-09-25), and
// it serves the rule's actual purpose rather than defeating it: the rule
// exists so "is X connected?" has one answer and reconnecting isn't a hunt
// across pages. Re-authenticating an ALREADY-configured integration, at the
// exact point where it just failed, is recovery in place — not a second
// status widget. The form is the same component Connections renders, so there
// is one implementation; first-time connect and disconnect stay there only.
function NotConnected({ expired, detail }: { expired?: boolean; detail?: string }) {
  return (
    <div className="max-w-md mx-auto py-12 px-4">
      <div className="text-center">
        <p className="text-4xl mb-3">🎮</p>
        <h2 className="text-lead font-bold text-fg mb-1">
          {expired ? 'PlayStation session expired' : 'PlayStation is not connected'}
        </h2>
      </div>
      {expired ? (
        <>
          <p className="text-body text-fg-muted text-center">
            Sony stopped accepting the stored session{detail ? ` (“${detail}”)` : ''}. This is expected
            rather than a fault: Sony guards its login with a reCAPTCHA, so the token behind this
            integration cannot be renewed automatically and has to be pasted again every month or two.
          </p>
          <div className="mt-4 group-box p-4">
            <PsnNpssoForm />
          </div>
          <p className="text-micro text-fg-muted mt-3 text-center">
            Also available in{' '}
            <Link to="/settings?tab=subscriptions" className="text-accent-600 underline">Settings → Subscriptions</Link>,
            along with every other integration.
          </p>
        </>
      ) : (
        <p className="text-body text-fg-muted text-center">
          Connect it in{' '}
          <Link to="/settings?tab=subscriptions" className="text-accent-600 underline">Settings → Subscriptions</Link>,
          where every integration is managed.
        </p>
      )}
    </div>
  )
}

// Shown while the session still WORKS but its token is about to die. The
// renewal needs a desktop browser and a manual paste, so a warning that only
// arrives at the moment of failure arrives too late to be useful — this is
// the window in which the user can still choose when to do it.
function ExpiringSoonBanner({ label }: { label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div data-tone="warn" className="mb-3 tone-soft rounded-row px-3 py-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-meta text-warn">
          PSN token expires in {label}. Renewing early replaces it — nothing else changes.
        </p>
        <button type="button" onClick={() => setOpen(o => !o)}
          className="text-meta font-semibold text-accent-600 underline min-h-[44px] px-1">
          {open ? 'Hide' : 'Renew now'}
        </button>
      </div>
      {open && (
        <div className="mt-2 group-box p-3">
          <PsnNpssoForm onConnected={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}

// The session is already dead, but a saved library is still worth showing —
// so this sits ABOVE the grid rather than replacing it, unlike the full-page
// panel used when there is nothing to show at all.
function ExpiredBanner({ detail }: { detail?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div data-tone="danger" className="mb-3 tone-soft rounded-row px-3 py-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-meta text-danger">
          PSN token expired{detail ? ` (“${detail}”)` : ''} — this library is your last saved copy
          and will not refresh until you paste a fresh token.
        </p>
        <button type="button" onClick={() => setOpen(o => !o)}
          className="text-meta font-semibold text-accent-600 underline min-h-[44px] px-1">
          {open ? 'Hide' : 'Reconnect'}
        </button>
      </div>
      {open && (
        <div className="mt-2 group-box p-3">
          <PsnNpssoForm onConnected={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}

export function PlayStationTab() {
  const status = usePsnStatus()
  // `status` only proves a psn_tokens ROW exists — it has never asked Sony
  // whether that session still works, which is why an expired one used to
  // sail straight into ConnectedView and crash there. The profile query is
  // the first real call, so it is what actually decides.
  const profile = usePsnProfile(!!status.data?.connected)
  // …but none of that should stand between the user and a library we already
  // have. Once anything is saved, the connection state only decides which
  // NOTE sits above the grid, never whether the grid renders at all.
  const { games: dbGames, isLoading: dbLoading } = useLibraryGames('playstation')
  const hasSaved = dbGames.length > 0

  if (!hasSaved) {
    if (status.isLoading || dbLoading) return <ProviderGridSkeleton what="your PlayStation games" className={GRID} shape="aspect-square w-full" />
    if (!status.data?.connected) return <NotConnected />
    if (isPsnReauthRequired(profile.error)) {
      return <NotConnected expired detail={profile.error.sonyMessage} />
    }
  }

  const reauth = isPsnReauthRequired(profile.error) ? profile.error : null
  const life = npssoLifetime(status.data?.npssoExpiresAt)
  const label = npssoLifetimeLabel(life)
  return (
    <>
      {reauth && <ExpiredBanner detail={reauth.sonyMessage} />}
      {!reauth && life.state === 'soon' && label && <ExpiringSoonBanner label={label} />}
      <ConnectedView />
    </>
  )
}
