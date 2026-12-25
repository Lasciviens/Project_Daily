import { useEffect, useMemo, useState } from 'react'
import { CheckCheck, Gamepad2, ListChecks, RefreshCw, Search, Square, Wand2 } from 'lucide-react'
import { FieldSelect } from '../../../../../shared/components/FieldSelect'
import { LIST_PICK, PickChevron } from '../../../../../shared/components/ListBar'
import { Button, Card, EmptyState, PageBoard, SkeletonText, Truncate, cx } from '../../../../../shared/ui'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useIgdbBatch, type IgdbFilter, type IgdbLibraryFilter } from '../../../igdb/igdbBatchStore'
import { useIgdbRunner } from '../../../igdb/useIgdbRunner'
import { useIgdbStatus, useRefreshIgdb } from '../../../igdb/useIgdb'
import { TgScrapeCard } from '../scrape/TgScrapeParts'
import { TgIgdbRow } from './TgIgdbRow'
import { TgIgdbSetup } from './TgIgdbSetup'
import { IGDB_BOARD } from '../tgStatsBoards'
import { igdbCandidates, igdbCoverage, igdbFilterCounts, igdbRowMatches, igdbScopes, isIgdbMatched, libraryMatches, needsReview, toLookUp } from './tgIgdbModel'

const FILTERS: { key: IgdbFilter; label: string }[] = [
  { key: 'todo', label: 'Not looked up' }, { key: 'review', label: 'To review' }, { key: 'none', label: 'No match' },
  { key: 'matched', label: 'Matched' }, { key: 'no_length', label: 'No length' }, { key: 'all', label: 'All' },
]
const SCOPE_LABEL: Record<string, string> = { all: 'All games', retro: 'All retro', steam: 'Steam', playstation: 'PlayStation' }
const PAGE = 100
const n = (x: number) => x.toLocaleString('en-GB')
const pct = (part: number, of: number) => (of ? `${Math.round((part / of) * 100)} %` : '—')

/**
 * The IGDB page: bulk-match the library to IGDB for game length, ratings and a
 * link to each game's page. "Match" looks games up 25 at a time; Steam games
 * match by app id and an exact title + platform match saves by itself, the
 * rest wait here with their best result until you tick (or pick another).
 */
export function TgIgdbView({ games, counted, loading }: { games: TgGame[]; counted: TgGame[]; loading: boolean }) {
  const status = useIgdbStatus()
  const { filter, library, rows, ticked, running, looking, progress, lastRun, focusId, set } = useIgdbBatch()
  const runner = useIgdbRunner()
  const refresh = useRefreshIgdb()
  // null → follow the focused game; '' → nothing open.
  const [openId, setOpenId] = useState<string | null>(null)
  const open = openId === null ? focusId : openId || null
  const [shown, setShown] = useState(PAGE)
  // Rows worked on by hand (Find, a search, a save) stay where they are until
  // the filter changes, so their result is seen instead of the row vanishing
  // into another tab.
  const [stay, setStay] = useState<Set<string>>(() => new Set())
  const keep = (id: string) => setStay(s => (s.has(id) ? s : new Set(s).add(id)))
  const resetStay = () => setStay(new Set())

  // Platforms left out in Settings are never offered or batch-matched.
  const all = useMemo(() => igdbCandidates(counted), [counted])
  const scopes = useMemo(() => igdbScopes(all).map(s => ({
    value: s.value as IgdbLibraryFilter, count: s.count,
    label: s.kind === 'system' ? platformInfo(s.key).name || s.key : SCOPE_LABEL[s.key] ?? s.key,
  })), [all])
  const pool = useMemo(() => all.filter(g => libraryMatches(g, library)), [all, library])
  const counts = useMemo(() => igdbFilterCounts(pool, rows), [pool, rows])
  const cover = useMemo(() => igdbCoverage(pool), [pool])
  const list = useMemo(() => {
    const l = pool.filter(g => g.id === focusId || stay.has(g.id) || igdbRowMatches(g, filter, rows[g.id]))
      .sort((a, b) => a.title.localeCompare(b.title))
    const f = focusId ? l.findIndex(g => g.id === focusId) : -1
    if (f > 0) l.unshift(...l.splice(f, 1))
    return l
  }, [pool, filter, rows, focusId, stay])
  const pending = useMemo(() => toLookUp(list.filter(g => !stay.has(g.id) || igdbRowMatches(g, filter, rows[g.id])), rows), [list, rows, stay, filter])
  const tickedGames = list.filter(g => ticked[g.id] && rows[g.id]?.pick && !rows[g.id]?.saved && !isIgdbMatched(g))
  const likely = list.filter(g => needsReview(g, rows[g.id]) && rows[g.id]?.pick?.confidence === 'likely' && !ticked[g.id])

  // A game sent here from its detail ("Find on IGDB") opens, and is looked up once.
  useEffect(() => {
    if (!focusId || !status.data?.configured) return
    const g = games.find(x => x.id === focusId)
    if (g && !isIgdbMatched(g) && !useIgdbBatch.getState().rows[g.id]?.decision) void runner.run([g])
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per focus
  }, [focusId, status.data?.configured])

  // Leaving the page drops the focus, so the next visit is the plain list.
  useEffect(() => () => useIgdbBatch.getState().set({ focusId: null }), [])

  if (status.isLoading) return <Card><SkeletonText lines={4} /></Card>
  if (!status.data?.configured) return <div className="max-w-3xl"><TgIgdbSetup error={status.error ? (status.error as Error).message : null} /></div>

  const show = (f: IgdbFilter) => { set({ filter: f, focusId: null }); setShown(PAGE); resetStay() }
  // Rows line up: once one has a tick box, each keeps its room.
  const ticks = list.slice(0, shown).some(g => rows[g.id]?.pick && !rows[g.id]?.saved && !isIgdbMatched(g))
  const more = Math.min(PAGE, list.length - shown)
  const tools = (
    <TgScrapeCard>
      <div className="flex gap-2">
        <FieldSelect value={filter} options={FILTERS.map(f => ({ value: f.key, label: f.label, count: counts[f.key] }))} label="Show" align="start"
          onChange={show} buttonClassName={cx(LIST_PICK, 'min-w-0 flex-1')}>
          {f => <><Truncate>{`${f?.label ?? ''} · ${n(f?.count ?? 0)}`}</Truncate><PickChevron /></>}
        </FieldSelect>
        <FieldSelect value={library} options={scopes} onChange={v => { set({ library: v }); setShown(PAGE); resetStay() }} label="Library or system"
          buttonClassName={cx(LIST_PICK, 'min-w-0 flex-1')}>
          {scope => <><Truncate>{scope?.label ?? 'All games'}</Truncate><PickChevron /></>}
        </FieldSelect>
      </div>

      <p className="mt-3 text-meta text-fg-muted">
        {loading ? 'Loading…' : (
          <><b className="font-semibold text-fg">{n(cover.matched)} of {n(cover.total)}</b> matched ({pct(cover.matched, cover.total)}) · {n(cover.withLength)} with a length · {n(cover.rated)} with a score</>
        )}
      </p>
      {!running && lastRun && (
        <p className="mt-1 text-meta text-fg-muted" aria-live="polite">
          Last run: looked up {lastRun.looked} · <b className="font-semibold text-success">{lastRun.saved} saved</b> (exact)
          {' · '}{lastRun.review} to review · {lastRun.none} no match{lastRun.failed ? ` · ${lastRun.failed} failed — Match again` : ''}
        </p>
      )}
      {running && progress && (
        <div className="mt-2" aria-live="polite">
          <div className="h-2 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-accent-500 transition-[width]" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </div>
          <p className="mt-1 text-meta text-fg-muted">Looked up {progress.done} of {progress.total} · {progress.saved} saved as exact</p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {running && progress ? (
          <Button size="sm" icon={<Square />} tip="Stop after this batch" onClick={runner.stop}>Stop</Button>
        ) : (
          <Button size="sm" variant={tickedGames.length ? 'secondary' : 'primary'} icon={<Search />} disabled={!pending.length || running} onClick={() => void runner.run(pending)}
            tip={pending.length ? `Match ${n(pending.length)} game${pending.length === 1 ? '' : 's'}` : 'All shown games looked up'}>
            {pending.length ? `Match · ${n(pending.length)}` : 'All matched'}
          </Button>
        )}
        {/* Always there, so nothing moves when the first game is ticked. */}
        <Button size="sm" variant={tickedGames.length ? 'primary' : 'secondary'} icon={<Wand2 />} disabled={!tickedGames.length || running} onClick={() => void runner.saveTicked(list)}
          tip={`Save the ${tickedGames.length} ticked`}>Save · {tickedGames.length}</Button>
        {/* The one filter with something to do in it is never only inside the list. */}
        {counts.review > 0 && filter !== 'review' && (
          <Button size="sm" variant="ghost" icon={<ListChecks />} tip={`To review — ${n(counts.review)} found, waiting for your tick`} onClick={() => show('review')}>To review · {n(counts.review)}</Button>
        )}
        {likely.length > 0 && (
          <Button size="sm" variant="ghost" icon={<CheckCheck />} tip={`Tick all ${likely.length} likely`}
            onClick={() => set({ ticked: { ...ticked, ...Object.fromEntries(likely.map(g => [g.id, true])) } })}>Tick likely · {likely.length}</Button>
        )}
        {cover.matched > 0 && (
          <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={refresh.isPending} disabled={running} onClick={() => refresh.mutate()}
            tip="Refresh scores and lengths — ratings and lengths change as IGDB members submit them">Refresh</Button>
        )}
      </div>
    </TgScrapeCard>
  )
  const about = (
    <div className="flex flex-col gap-1.5 px-1 text-meta text-fg-muted">
      <p>Steam games match by their app id; others by title, platform and year. Exact matches save by themselves; nothing you set (title, cover, notes) is changed.</p>
      <p>Game data from <a href="https://www.igdb.com" target="_blank" rel="noreferrer" className="font-semibold text-accent-600">IGDB.com</a>. Lengths and member scores are submitted by IGDB members.</p>
    </div>
  )

  return (
    <PageBoard
      layout={IGDB_BOARD}
      sections={{
        tools, about,
        list: list.length === 0 ? (
          <Card><EmptyState icon={<Gamepad2 />} title={filter === 'review' ? 'Nothing to review' : 'No games here'} description="Pick another filter or library." /></Card>
        ) : (
          <Card padded={false}>
            <ul className="divide-y divide-line">
              {list.slice(0, shown).map(g => (
                <TgIgdbRow key={g.id} game={g} row={rows[g.id]} ticked={!!ticked[g.id]} tickRoom={ticks} busy={!!looking[g.id]}
                  open={open === g.id} onToggle={() => { keep(g.id); setOpenId(open === g.id ? '' : g.id) }}
                  onLookUp={() => { keep(g.id); void runner.run([g]) }} onSavePick={(c, m) => { keep(g.id); return runner.savePick(g, c, m) }} />
              ))}
            </ul>
            {list.length > shown && (
              <div className="border-t border-line p-2.5 text-center">
                <Button size="sm" onClick={() => setShown(x => x + PAGE)} tip={`Show ${more} more of ${n(list.length - shown)}`}>More · {more}</Button>
              </div>
            )}
          </Card>
        ),
      }}
    />
  )
}
