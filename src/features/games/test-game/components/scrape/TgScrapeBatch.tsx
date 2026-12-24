import { useMemo } from 'react'
import { Check, RotateCcw, Search, Undo2, Wand2 } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore, type ScrapeBatchState } from '../../testGameStore'
import type { FindResult } from '../../../scraper/ssApi'
import { EXACT_BASES, modeCounts } from '../../../scraper/ssPlan'
import { useAfterScrapeWrite, useApplyBatch, useFindBatch, useKnownNoMatches, useScrapePrefs, useUndoScrape } from '../../../scraper/useScrape'
import { toast } from '../../../../../app/store'
import { TgDropdown } from '../TgDropdown'
import { TgCover } from '../TgCover'
import { TgBasisBadges, TgCandidateCover, TgChip, TgFlagChips, TgRetroMark, TgScrapeCard } from './TgScrapeParts'
import { playsRetroAchievements, primaryVariant } from './tgScrapeModel'
import { batchMatches as matches, readStopped } from './tgScrapeQueueModel'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import { TgScrapeQueue } from './TgScrapeQueue'
import { PagedStrip } from '../../../../../shared/ui/ScrollPager'
import { Truncate } from '../../../../../shared/ui/Truncate'

type Filter = ScrapeBatchState['filter']
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'todo', label: 'Not scraped' }, { key: 'old', label: 'Old matches' }, { key: 'no_cover', label: 'No cover' },
  { key: 'no_desc', label: 'No description' }, { key: 'all', label: 'All' },
]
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

/**
 * Many games at once: find the best match for each (their previous match,
 * else the ROM file, else the title), tick the right ones, save them with your
 * defaults. Nothing is written before Save; only exact matches without a
 * hack/beta/demo marker start ticked. The whole session lives in the page
 * store — switching to one game and back keeps every lookup.
 */
export function TgScrapeBatch({ games, loading, onOpenGame }: {
  games: TgGame[]
  loading: boolean
  /** Opens one game in the review — with its found match, when there is one (no new search). */
  onOpenGame: (id: string, found: FindResult | null) => void
}) {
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
  const { prefs } = useScrapePrefs()
  const counts = modeCounts(prefs)
  const replaceFields = Object.entries(prefs.fields).filter(([, p]) => p === 'replace').length

  const systems = useMemo(() => {
    const m = new Map<string, number>()
    for (const g of games) { const s = primaryVariant(g)?.esde_system; if (s) m.set(s, (m.get(s) ?? 0) + 1) }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [games])
  // Rows touched this session stay put (a saved game no longer matches "Not
  // scraped", but its confirmation must not vanish).
  const list = useMemo(
    () => games.filter(g => (found[g.id] || saved[g.id] || matches(g, filter)) && (!system || primaryVariant(g)?.esde_system === system))
      .sort((a, b) => a.title.localeCompare(b.title)),
    [games, filter, system, found, saved],
  )
  const known = useMemo(() => noMatches.data ?? new Set<string>(), [noMatches.data])
  const savedByHand = useMemo(() => new Set(Object.keys(saved).filter(id => saved[id].outcome === 'applied')), [saved])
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
    <div className="flex flex-col gap-4">
      {/* The quick button first (owner, 23.12.2026: "just quick button and fix them all by queue"); the by-hand Find and Save stay below it. */}
      <TgScrapeQueue
        games={games} loading={loading} filter={filter} system={system} known={known} handled={savedByHand}
        manualBusy={finding || saving} onOpenGame={id => onOpenGame(id, null)}
      />
      <TgScrapeCard title="Which games">
        <PagedStrip look="games" noun="filters" role="group" aria-label="Show" className="-mx-1 flex gap-1.5 px-1">
          {FILTERS.map(f => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => update({ filter: f.key })}
              className={`tg-tab min-h-[44px] shrink-0 !px-3 !text-[12.5px] ${filter === f.key ? 'is-active' : 'bg-[var(--tg-panel-2)]'}`}>
              {f.label}
            </button>
          ))}
        </PagedStrip>
        <div className="mt-3 flex items-center justify-between gap-3 text-[13px]">
          <span className="font-medium">System</span>
          <TgDropdown
            value={system || 'all'}
            options={[{ value: 'all', label: 'All systems' }, ...systems.map(([s, n]) => ({ value: s, label: platformInfo(s).name === s ? s : `${platformInfo(s).name} (${s})`, count: n }))]}
            onChange={v => update({ system: v === 'all' ? '' : v })}
            buttonLabel={system ? (platformInfo(system).name === system ? system : platformInfo(system).name) : 'All systems'}
            ariaLabel="System"
            align="end"
          />
        </div>
        <p className="mt-3 text-[12px] leading-snug tg-muted">
          {loading ? 'Loading…' : `${list.length} game${list.length === 1 ? '' : 's'}${earlierMisses.length ? ` · ${earlierMisses.length} had no match last time (set apart)` : ''}.`}{' '}
          Saves use “What to save”: {counts.store} image types copied, {counts.on_demand} online{prefs.snapshot ? ', raw answer kept' : ''};
          {replaceFields ? <b className="font-semibold text-[var(--tg-red)]"> {replaceFields} field{replaceFields === 1 ? ' is' : 's are'} set to Replace</b> : ' fields only fill empty ones'}.
          Each lookup is one ScreenScraper request.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button title={next.length ? `Find matches for the next ${next.length}` : 'All shown games looked up'} type="button" onClick={() => findNext()} disabled={!next.length || finding || queueBusy} className="tg-btn tg-btn-secondary">
            <Search className={`h-4 w-4 ${finding ? 'animate-pulse' : ''}`} aria-hidden />
            {finding ? 'Looking…' : next.length ? `Find · ${next.length}` : 'All matched'}
          </button>
          <button type="button" onClick={saveTicked} disabled={!toSave.length || saving || queueBusy} className="tg-btn tg-btn-primary">
            <Wand2 className={`h-4 w-4 ${saving ? 'animate-pulse' : ''}`} aria-hidden />
            {saving ? 'Saving…' : `Save ${toSave.length} ticked`}
          </button>
        </div>
        {earlierMisses.length > 0 && (
          <button title="Retry misses · — try the earlier misses again" type="button" onClick={() => findNext(earlierMisses.slice(0, FIND_CHUNK).map(g => g.id))} disabled={finding || queueBusy} className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-[12.5px] font-semibold text-[var(--tg-accent)]">
            <RotateCcw className="h-4 w-4" aria-hidden /> Retry misses · {Math.min(earlierMisses.length, FIND_CHUNK)}
          </button>
        )}
        {runId && savedIds.length > 0 && (
          <button type="button" onClick={() => undo.mutate({ runId, gameIds: savedIds, scope: 'run' }, { onSuccess: (r) => {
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
          } })} disabled={undo.isPending} className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 text-[12.5px] font-semibold text-[var(--tg-accent)]">
            <Undo2 className="h-4 w-4" aria-hidden /> Undo this batch ({savedIds.length})
          </button>
        )}
      </TgScrapeCard>

      <ul className="flex flex-col gap-2">
        {visible.map(g => {
          const f = found[g.id]
          const s = saved[g.id]
          const c = f?.candidate
          const tickable = f?.outcome === 'match' && s?.outcome !== 'applied' && !busy(g.id)
          const Row = tickable ? 'label' : 'div'
          return (
            <li key={g.id} className="tg-panel flex items-center gap-2 p-2">
              <Row className={`flex min-w-0 flex-1 items-center gap-3 ${tickable ? 'cursor-pointer' : ''}`}>
                <span className="grid h-11 w-8 shrink-0 place-items-center">
                  {tickable && (
                    <input type="checkbox" checked={!!ticked[g.id]} onChange={e => update(b => ({ ticked: { ...b.ticked, [g.id]: e.target.checked } }))}
                      aria-label={`Save ${c?.values.title ?? 'match'} to ${g.title}`} className="h-5 w-5 accent-[var(--tg-accent)]" />
                  )}
                </span>
                <span className="relative h-[52px] w-[38px] shrink-0"><TgCover game={g} mode="natural" align="center" /></span>
                <span className="min-w-0 flex-1">
                  <Truncate className="text-[13px] font-semibold">{g.title}</Truncate>
                  {!f && <Truncate className="text-[11.5px] tg-muted">{`${platformInfo(g.platformKey).name} · not looked up`}</Truncate>}
                  {f && f.outcome !== 'match' && (
                    <Truncate className={`text-[11.5px] ${f.outcome === 'error' ? 'text-[var(--tg-red)]' : 'tg-muted'}`}>
                      {f.outcome === 'no_match' ? 'No match' : f.outcome === 'unmatchable' ? (f.reason ?? 'Nothing to search with') : `${f.reason ?? 'Error'} — will retry`}
                    </Truncate>
                  )}
                  {c && (
                    <span className="mt-0.5 flex min-w-0 items-start gap-2">
                      <TgCandidateCover candidate={c} regions={prefs.regions} width={120} className="mt-0.5 h-[34px] w-[25px] shrink-0 overflow-hidden rounded" />
                      <span className="min-w-0">
                        {/* The whole match, readable on a phone: title on its own lines, then console and year. */}
                        <Truncate lines={2} className="text-[12px] leading-snug">{`→ ${String(c.values.title ?? '')}`}</Truncate>
                        <span className="mt-0.5 flex flex-wrap gap-1">
                          {c.system.name && <TgChip tone={f?.system?.id != null && c.system.id === f.system.id ? 'good' : 'neutral'}>{c.system.name}</TgChip>}
                          {c.values.release_year ? <TgChip>{String(c.values.release_year)}</TgChip> : null}
                          <TgBasisBadges basis={c.matched_by} /><TgFlagChips flags={c.flags} />{playsRetroAchievements(c) && <TgRetroMark />}
                        </span>
                      </span>
                    </span>
                  )}
                  {busy(g.id) && <span className="mt-0.5 block text-[11.5px] tg-muted">{inFlight[g.id] === 'find' ? 'Looking up…' : 'Saving…'}</span>}
                  {s && (
                    <span className={`mt-0.5 flex items-center gap-1 text-[11.5px] font-semibold ${s.outcome === 'applied' ? 'text-[var(--tg-green)]' : 'text-[var(--tg-red)]'}`}>
                      {s.outcome === 'applied' ? <><Check className="h-3.5 w-3.5" aria-hidden /> Saved · {s.written?.length ?? 0} fields</> : (s.reason ?? s.outcome)}
                    </span>
                  )}
                </span>
              </Row>
              <button type="button" onClick={() => onOpenGame(g.id, f?.outcome === 'match' ? f : null)} className="tg-btn tg-btn-secondary shrink-0 !px-3 !text-[12.5px]">
                {f?.outcome === 'match' ? 'Review' : 'Open'}
              </button>
            </li>
          )
        })}
        {fresh.length > visible.length - touched.length && <li className="py-2 text-center text-[12px] tg-muted">Showing {visible.length} — narrow by system to see the rest.</li>}
      </ul>
    </div>
  )
}
