import { useMemo } from 'react'
import { Check, RotateCcw, Search, Undo2, WandSparkles } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import type { FindResult } from '../../../scraper/ssApi'
import { EXACT_BASES, modeCounts } from '../../../scraper/ssPlan'
import { useAfterScrapeWrite, useApplyBatch, useFindBatch, useKnownNoMatches, useScrapePrefs, useUndoScrape } from '../../../scraper/useScrape'
import { toast } from '../../../../../app/store'
import { Button, Truncate, cx } from '../../../../../shared/ui'
import { Fold } from '../../../popup/Fold'
import { GameThumb } from '../GameThumb'
import { TgBasisBadges, TgCandidateCover, TgChip, TgFlagChips } from './TgScrapeParts'
import { TgRetroMark } from './TgRetroMark'
import { WhichGames } from './WhichGames'
import { playsRetroAchievements, primaryVariant } from './tgScrapeModel'
import { batchMatches as matches, readStopped } from './tgScrapeQueueModel'
import { useScrapeQueueStore } from './tgScrapeQueueStore'

const FIND_CHUNK = 10
const APPLY_CHUNK = 5
const CAP = 200

/** A match safe to pre-tick: ROM identity (or the previous match), and no
 *  marker that exposes a wrong one. */
const safeToTick = (f: FindResult) => {
  const c = f.candidate
  if (!c) return false
  const exact = c.matched_by.some(b => EXACT_BASES.includes(b) || b === 'previous')
  const flagged = c.flags.some(x => x !== 'best dump')
  return exact && !flagged
}

interface ByHandProps {
  games: TgGame[]
  loading: boolean
  /** Opens one game in the review — with its found match, when there is one (no new search). */
  onOpenGame: (id: string, found: FindResult | null) => void
}

/** The by-hand way through the same list as Fix all, folded away under it. */
export function ScrapeByHand(props: ByHandProps) {
  return <Fold card id="scrape-by-hand" title="By hand" hint="Find ten at a time, tick, save"><ByHand {...props} /></Fold>
}

/**
 * Many games at once: find the best match for each (their previous match,
 * else the ROM file, else the title), tick the right ones, save them with your
 * defaults. Nothing is written before Save; only exact matches without a
 * hack/beta/demo marker start ticked. The whole session lives in the page
 * store — closing the fold, or switching to one game and back, keeps every lookup.
 */
function ByHand({ games, loading, onOpenGame }: ByHandProps) {
  const batch = useTestGameStore(s => s.scrapeBatch)
  const update = useTestGameStore(s => s.updateScrapeBatch)
  const { filter, system, found, ticked, saved, runId, inFlight } = batch
  const find = useFindBatch()
  const applyBatch = useApplyBatch()
  const refreshAfter = useAfterScrapeWrite()
  const undo = useUndoScrape()
  const noMatches = useKnownNoMatches(true)
  // "Fix all" sends one call at a time: while it runs (or its last call is
  // still out), the buttons here wait — and it waits for theirs.
  const queueBusy = useScrapeQueueStore(s => !!s.queue && (s.queue.status === 'running' || !!s.queue.step))
  const running = useScrapeQueueStore(s => !!s.queue)
  const { prefs } = useScrapePrefs()
  const counts = modeCounts(prefs)
  const replaceFields = Object.entries(prefs.fields).filter(([, p]) => p === 'replace').length

  // Rows touched this session stay put (a saved game no longer matches "Not
  // scraped", but its confirmation must not vanish).
  const list = useMemo(
    () => games.filter(g => (found[g.id] || saved[g.id] || matches(g, filter)) && (!system || primaryVariant(g)?.esde_system === system))
      .sort((a, b) => a.title.localeCompare(b.title)),
    [games, filter, system, found, saved],
  )
  const known = useMemo(() => noMatches.data ?? new Set<string>(), [noMatches.data])
  const touched = list.filter(g => found[g.id] || saved[g.id])
  const fresh = list.filter(g => !found[g.id] && !saved[g.id] && !known.has(g.id))
  const earlierMisses = list.filter(g => !found[g.id] && !saved[g.id] && known.has(g.id))
  // What is rendered is exactly what lookups and saves may touch.
  const visible = [...touched, ...fresh.slice(0, Math.max(0, CAP - touched.length))].sort((a, b) => a.title.localeCompare(b.title))
  const busy = (id: string) => !!inFlight[id]
  const finding = Object.values(inFlight).includes('find')
  const saving = Object.values(inFlight).includes('save')
  const done = (id: string) => saved[id]?.outcome === 'applied'
  const retryable = visible.filter(g => found[g.id]?.outcome === 'error' && !busy(g.id))
  const next = [...retryable, ...visible.filter(g => !found[g.id] && !saved[g.id] && !busy(g.id))].slice(0, FIND_CHUNK)
  // A failed save stays ticked and can simply be saved again.
  const toSave = visible.filter(g => ticked[g.id] && found[g.id]?.outcome === 'match' && !done(g.id) && !busy(g.id))

  // Results land in the page store even if this component is gone by then
  // (a tab switch mid-lookup): the promise, not a component callback, writes them.
  const mark = (ids: string[], what: 'find' | 'save' | null) => update(b => {
    const f = { ...b.inFlight }
    for (const id of ids) { if (what) f[id] = what; else delete f[id] }
    return { inFlight: f }
  })

  const findNext = (ids = next.map(g => g.id)) => {
    if (!ids.length || finding) return
    mark(ids, 'find')
    find.mutateAsync(ids).then(r => {
      if (r.status === 'quota_exhausted') { toast.warning(r.message ?? "Today's ScreenScraper allowance is nearly used up."); return }
      update(b => {
        const f = { ...b.found }; const t = { ...b.ticked }
        // A game that waits was not decided: it stays "not looked up", for the next Find.
        for (const x of r.results ?? []) { if (x.waiting) continue; f[x.game_id] = x; if (x.outcome === 'match') t[x.game_id] = safeToTick(x) }
        return { found: f, ticked: t }
      })
      const why = readStopped(r.stopped)?.message ?? r.results?.find(x => x.waiting)?.reason
      if (why) toast.warning(why)
    }).catch(() => { /* the mutation already toasted */ }).finally(() => mark(ids, null))
  }

  const saveTicked = async () => {
    if (saving || !toSave.length) return
    const run = runId ?? crypto.randomUUID()
    const all = toSave.map(g => g.id)
    update({ runId: run })
    mark(all, 'save')
    try {
      for (let i = 0; i < toSave.length; i += APPLY_CHUNK) {
        const chunk = toSave.slice(i, i + APPLY_CHUNK)
        const items = chunk.map(g => {
          const f = found[g.id]!
          return { game_id: g.id, jeu_id: f.candidate!.jeu_id, system: f.system?.id ?? null, rom_filename: f.rom_filename ?? null, matched_by: f.candidate!.matched_by }
        })
        try {
          const r = await applyBatch.mutateAsync({ items, runId: run })
          update(b => ({ saved: { ...b.saved, ...Object.fromEntries(r.results.filter(x => !x.waiting).map(x => [x.game_id, x])) } }))
          mark(chunk.map(g => g.id), null)
          // Refused: nothing more is sent, and the games not saved stay ticked.
          const stopped = readStopped(r.stopped)
          if (stopped) { toast.warning(stopped.message); break }
          if (r.not_started?.length) { toast.warning(`${r.not_started.length} game${r.not_started.length === 1 ? '' : 's'} not started (time limit) — press Save again.`); break }
        } catch { break } // the mutation already toasted
      }
    } finally {
      mark(all, null)
      // One library refresh for the whole save, not one per chunk.
      refreshAfter(all)
    }
  }

  const savedIds = Object.keys(saved).filter(id => saved[id].outcome === 'applied')

  return (
    <div className="@container flex flex-col gap-3">
      {/* With a run there, its card stands where the start card's choices were. */}
      {running && <WhichGames games={games} />}
      <p className="text-meta text-fg-muted">
        {loading ? 'Loading…' : `${list.length} game${list.length === 1 ? '' : 's'}${earlierMisses.length ? ` · ${earlierMisses.length} not found last time (set apart)` : ''}.`}{' '}
        Saves use “What to save”: {counts.store} image types copied, {counts.on_demand} online{prefs.snapshot ? ', raw answer kept' : ''};
        {replaceFields ? <b className="font-semibold text-danger"> {replaceFields} field{replaceFields === 1 ? ' is' : 's are'} set to Replace</b> : ' fields only fill empty ones'}.
      </p>
      <div className="grid grid-cols-2 gap-2 @[40rem]:flex">
        <Button icon={<Search className={cx(finding && 'animate-pulse')} />} onClick={() => findNext()} disabled={!next.length || finding || queueBusy} title={next.length ? `Find matches for the next ${next.length}` : 'All shown games looked up'}>
          {finding ? 'Looking…' : next.length ? `Find · ${next.length}` : 'All matched'}
        </Button>
        <Button variant={toSave.length ? 'primary' : 'secondary'} icon={<WandSparkles className={cx(saving && 'animate-pulse')} />} onClick={() => { void saveTicked() }} disabled={!toSave.length || saving || queueBusy} title={`Save the ${toSave.length} ticked`}>
          {saving ? 'Saving…' : `Save · ${toSave.length}`}
        </Button>
        {earlierMisses.length > 0 && (
          <Button variant="ghost" icon={<RotateCcw />} title={`Retry misses — look ${Math.min(earlierMisses.length, FIND_CHUNK)} of the games not found last time up again`} onClick={() => findNext(earlierMisses.slice(0, FIND_CHUNK).map(g => g.id))} disabled={finding || queueBusy}>
            Retry misses · {Math.min(earlierMisses.length, FIND_CHUNK)}
          </Button>
        )}
        {runId && savedIds.length > 0 && (
          <Button variant="ghost" icon={<Undo2 />} title={`Undo batch — put back the ${savedIds.length} saved here`} disabled={undo.isPending} onClick={() => undo.mutate({ runId, gameIds: savedIds, scope: 'run' }, { onSuccess: (r) => {
            // Exactly the games the server reverted leave the Saved list; a
            // game it kept (edited since, newer scrape) stays marked Saved.
            const reverted = new Set(r.reverted_ids ?? [])
            if (r.status === 'ok' && reverted.size) {
              update(b => {
                const left = Object.fromEntries(Object.entries(b.saved).filter(([id]) => !reverted.has(id)))
                // A new run for anything saved from here on: the undone applies stay
                // their own run's history.
                return { saved: left, runId: null }
              })
            }
          } })}>
            Undo batch · {savedIds.length}
          </Button>
        )}
      </div>

      <ul className="divide-y divide-line border-t border-line @[60rem]:grid @[60rem]:grid-cols-2 @[60rem]:gap-x-6">
        {visible.map(g => {
          const f = found[g.id]
          const s = saved[g.id]
          const c = f?.candidate
          const tickable = f?.outcome === 'match' && s?.outcome !== 'applied' && !busy(g.id)
          const Row = tickable ? 'label' : 'div'
          return (
            <li key={g.id} className="flex items-center gap-2 py-2">
              <Row className={cx('flex min-w-0 flex-1 items-start gap-2.5', tickable && 'cursor-pointer')}>
                {tickable && (
                  <input type="checkbox" checked={!!ticked[g.id]} onChange={e => update(b => ({ ticked: { ...b.ticked, [g.id]: e.target.checked } }))}
                    aria-label={`Save ${c?.values.title ?? 'match'} to ${g.title}`} className="mt-4 h-5 w-5 shrink-0 accent-accent-500" />
                )}
                <GameThumb game={g} fit="contain" className="h-14 w-10" />
                {c && <TgCandidateCover candidate={c} regions={prefs.regions} width={120} className="h-14 w-10 shrink-0 overflow-hidden rounded-md bg-surface-2" />}
                <span className="min-w-0 flex-1">
                  <Truncate lines={2} className="text-body font-semibold text-fg">{g.title}</Truncate>
                  {!f && <Truncate className="text-meta text-fg-muted">{`${platformInfo(g.platformKey).name} · not looked up`}</Truncate>}
                  {f && f.outcome !== 'match' && (
                    <Truncate className={cx('text-meta', f.outcome === 'error' ? 'text-danger' : 'text-fg-muted')}>
                      {f.outcome === 'no_match' ? 'Not found' : f.outcome === 'unmatchable' ? (f.reason ?? 'Nothing to search with') : `${f.reason ?? 'Error'} — will retry`}
                    </Truncate>
                  )}
                  {c && (
                    <>
                      <Truncate lines={2} className="text-meta text-fg-2">{`→ ${String(c.values.title ?? '')}`}</Truncate>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {c.system.name && <TgChip tone={f?.system?.id != null && c.system.id === f.system.id ? 'good' : 'neutral'}>{c.system.name}</TgChip>}
                        {c.values.release_year ? <TgChip>{String(c.values.release_year)}</TgChip> : null}
                        <TgBasisBadges basis={c.matched_by} /><TgFlagChips flags={c.flags} />{playsRetroAchievements(c) && <TgRetroMark />}
                      </span>
                    </>
                  )}
                  {busy(g.id) && <span className="block text-meta text-fg-muted">{inFlight[g.id] === 'find' ? 'Looking up…' : 'Saving…'}</span>}
                  {s && (
                    <span className={cx('flex items-center gap-1 text-meta font-semibold', s.outcome === 'applied' ? 'text-success' : 'text-danger')}>
                      {s.outcome === 'applied' ? <><Check className="h-3.5 w-3.5" aria-hidden /> Saved · {s.written?.length ?? 0} fields</> : (s.reason ?? s.outcome)}
                    </span>
                  )}
                </span>
              </Row>
              <Button size="sm" className="shrink-0" title={f?.outcome === 'match' ? `Review the match found for ${g.title}` : `Open ${g.title} — scrape it by itself`} onClick={() => onOpenGame(g.id, f?.outcome === 'match' ? f : null)}>
                {f?.outcome === 'match' ? 'Review' : 'Open'}
              </Button>
            </li>
          )
        })}
        {fresh.length > visible.length - touched.length && <li className="py-2 text-center text-meta text-fg-muted">Showing {visible.length} — narrow by system to see the rest.</li>}
      </ul>
    </div>
  )
}
