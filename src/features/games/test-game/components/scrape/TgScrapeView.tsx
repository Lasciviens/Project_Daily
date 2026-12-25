import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '../../../../../shared/ui'
import type { TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { useBreakpoint } from '../../../../../shared/hooks/useBreakpoint'
import type { SsCandidate } from '../../../scraper/ssTypes'
import { useMutationWithFeedback } from '../../../../../shared/hooks/useMutationWithFeedback'
import { useHistoryDismiss } from '../../../../../shared/hooks/useHistoryDismiss'
import { searchScreenScraper, type FindResult } from '../../../scraper/ssApi'
import { SS_KEYS, useRomHashes, useScrapePrefs } from '../../../scraper/useScrape'
import { formForGame, formProblem, formToRequest, primaryVariant, type SearchForm } from './tgScrapeModel'
import { readStopped } from './tgScrapeQueueModel'
import { TgScrapeTarget } from './TgScrapeTarget'
import { TgScrapeSearchForm } from './TgScrapeSearchForm'
import { TgScrapeResults } from './TgScrapeResults'
import { TgScrapeReview } from './TgScrapeReview'
import { FixAllLists } from './FixAllLists'
import { FixAllPicks } from './FixAllPicks'
import { FixAllRun } from './FixAllRun'
import { FixAllStart } from './FixAllStart'
import { ScrapeByHand } from './ScrapeByHand'
import { TgScrapeRecent } from './TgScrapeRecent'
import { TgScrapeEmpty } from './TgScrapeParts'
import { TgScrapeServers } from './TgScrapeServers'

/**
 * Scrape, one game (More) or many (Fix → Not scraped): pick a game, search ScreenScraper by name and/or ROM, read
 * the results, open one, choose field by field and file by file what to save.
 * The detail's Scrape button lands here with the game already picked and the
 * search already running — one search, everywhere.
 *
 * The last search (with the game and the exact form that made it) and the
 * batch session live in the page store, so switching modes or leaving the
 * page never throws away lookups that cost ScreenScraper requests.
 * Phone and tablet: steps (search → review; Back returns). Desktop: side by side.
 */
export function TgScrapeView({ games, counted, loading, layout }: {
  games: TgGame[]
  /** `games` minus platforms left out in Settings: what the lists and batches offer. */
  counted: TgGame[]
  loading: boolean
  layout: 'desktop' | 'phone'
}) {
  const bp = useBreakpoint()
  // Results and review side by side only with real width for both; a tablet
  // (even landscape, beside the sidebar) gets the step flow — a 130–390px
  // review pane was unusable.
  const wide = layout === 'desktop' && bp === 'desktop'
  const targetId = useTestGameStore(s => s.scrapeTargetId)
  const setTarget = useTestGameStore(s => s.setScrapeTarget)
  // One game (More → Scrape one) or many (Fix → Not scraped): the open screen says which.
  const one = useTestGameStore(s => s.section === 'scrape')
  const setSection = useTestGameStore(s => s.setSection)
  const search = useTestGameStore(s => s.scrapeSearch)
  const setSearch = useTestGameStore(s => s.setScrapeSearch)
  const review = useTestGameStore(s => s.scrapeReview)
  const setReview = useTestGameStore(s => s.setScrapeReview)
  const { prefs } = useScrapePrefs()
  // A review opened from Not scraped returns there (the bar's button and Back).
  const fromBatch = useTestGameStore(s => s.scrapeFromBatch)
  const setFromBatch = useTestGameStore(s => s.setScrapeFromBatch)
  const setFromList = useTestGameStore(s => s.setScrapeFromList)

  const retro = useMemo(() => games.filter(g => g.library === 'retro'), [games])
  // Lists and batches skip left-out platforms; a game opened by id (from its
  // detail) still opens here.
  const retroCounted = useMemo(() => counted.filter(g => g.library === 'retro'), [counted])
  const target = useMemo(() => retro.find(g => g.id === targetId) ?? null, [retro, targetId])

  // The size and hashes the Odin sent for the picked game's file: read for this one game (no list carries them).
  const variant = primaryVariant(target)
  const fileRead = useRomHashes(variant?.esde_path ? variant.id : null)
  const hashes = fileRead.data ?? null
  const fileKnown = !variant?.esde_path || fileRead.isFetched

  // The form being edited — seeded from the target, or from the last search
  // when it was made for this target.
  const [form, setForm] = useState<SearchForm>(() => (search && search.targetId === targetId ? search.form : formForGame(target, hashes)))
  const [formOpen, setFormOpen] = useState(() => !(search && search.targetId === targetId))
  const [seenTarget, setSeenTarget] = useState<string | null | undefined>(targetId)
  if (seenTarget !== targetId && (!targetId || target || !loading)) {
    setSeenTarget(targetId)
    setForm(search && search.targetId === targetId ? search.form : formForGame(target, hashes))
    setFormOpen(!(search && search.targetId === targetId))
  }
  // They arrive a moment after the game is picked, and join a form nothing was typed into yet.
  const [filledFor, setFilledFor] = useState<string | null>(null)
  if (target && hashes && filledFor !== target.id && seenTarget === target.id) {
    setFilledFor(target.id)
    if (JSON.stringify(form) === JSON.stringify(formForGame(target))) setForm(formForGame(target, hashes))
  }

  // Only the latest search may land, and only for the game it was made for:
  // a slow earlier answer must never fill the list under another game.
  const seq = useRef(0)
  const runSearchMut = useMutationWithFeedback({
    mutationKey: SS_KEYS.searchByHand,
    action: 'screenscraper_search',
    silent: 'a lookup: the results are the answer',
    mutationFn: async (v: { f: SearchForm; targetId: string | null; id: number }) => ({ ...v, response: await searchScreenScraper({ ...formToRequest(v.f), ...(v.targetId ? { game_id: v.targetId } : {}) }) }),
    onSuccess: ({ f, targetId: tid, id, response }) => {
      // Only the latest search, and only while its game is still the one
      // picked — even from an unmounted page (the store is the truth).
      if (id !== seq.current || tid !== useTestGameStore.getState().scrapeTargetId) return
      // Refused before anything was found: that is no search result. The form
      // stays as it is, the reason stands over it, and nothing is remembered.
      if (response.stopped && !response.candidates.length) return
      setSearch({ targetId: tid, form: f, response })
      setReview(null)
      if (!wide) setFormOpen(false)
    },
  })
  const searching = runSearchMut.isPending
  // ScreenScraper's no to the last search of this game (a search that starts clears it).
  const last = runSearchMut.data
  const refused = (last && last.targetId === targetId ? readStopped(last.response.stopped) : null)?.message ?? null
  const doSearch = useCallback((f: SearchForm) => {
    if (formProblem(f)) return
    seq.current += 1
    runSearchMut.mutate({ f, targetId, id: seq.current })
  }, [runSearchMut, targetId])

  // A new target runs its own search once — never on a mode switch, a remount
  // or a return to the page when the stored results are already for it. It
  // waits for the file's hashes (a small read; a failed one counts as none), so
  // what is asked is what the form shows.
  const autoFor = useRef<string | null>(search?.targetId ?? null)
  useEffect(() => {
    if (!target || !one || !fileKnown || autoFor.current === target.id) return
    autoFor.current = target.id
    seq.current += 1 // anything in flight for the previous game is now stale
    if (search?.targetId === target.id) return
    const f = formForGame(target, hashes)
    if (!formProblem(f)) runSearchMut.mutate({ f, targetId: target.id, id: seq.current })
  }, [target, one, search?.targetId, runSearchMut, fileKnown, hashes])

  const results = search && search.targetId === targetId ? search.response : null
  // Without a game the screen opens on "Pick a game"; the form comes with one, or when it is asked for.
  const [justSearch, setJustSearch] = useState(false)
  const waiting = !target && !results && !justSearch
  const searchForm = search && search.targetId === targetId ? search.form : form
  const picked: SsCandidate | null = review ? results?.candidates.find(c => c.jeu_id === review.jeuId) ?? null : null

  // Phone/tablet: a review is a step of its own — it opens at the top, Back
  // (hardware, edge swipe, the bar's Results) returns to the results at the
  // spot you left them, instead of leaving Games.
  const topRef = useRef<HTMLDivElement>(null)
  const resultsTop = useRef(0)
  const scroller = () => topRef.current?.closest<HTMLElement>('[data-app-scroller]') ?? null
  const pick = (c: SsCandidate | null) => {
    if (c && !wide) resultsTop.current = scroller()?.scrollTop ?? 0
    setReview(c ? { jeuId: c.jeu_id, title: String(c.values.title ?? `#${c.jeu_id}`) } : null)
  }
  const reviewId = picked?.jeu_id ?? null
  const seenReview = useRef(reviewId)
  useLayoutEffect(() => {
    if (wide || seenReview.current === reviewId) return
    seenReview.current = reviewId
    scroller()?.scrollTo({ top: reviewId ? 0 : resultsTop.current })
  }, [reviewId, wide])
  useHistoryDismiss(!wide && !!picked && !fromBatch, () => setReview(null))
  // Opened from Not scraped: Back (the browser's, the bar's button) goes back
  // there — setScrapeReview(null) opens that screen (testGameStore).
  useHistoryDismiss(fromBatch && one, () => setReview(null))

  // From Not scraped: a game with a found match opens straight into its review
  // (the lookup is reused as a one-result search — no new request).
  const openFromBatch = (id: string, found: FindResult | null) => {
    const game = retro.find(g => g.id === id) ?? null
    if (found?.candidate) {
      autoFor.current = id
      setSearch({
        targetId: id, form: formForGame(game),
        response: { status: 'ok', candidates: [found.candidate], outcomes: [], system: found.system ?? null, requests: 0, remaining_today: null },
      })
    }
    setTarget(id)
    setSection('scrape')
    setFromList(true)
    if (found?.candidate) { setFromBatch(true); pick(found.candidate) }
  }

  // Kept mounted (a batch in progress survives a switch to one game) but
  // really hidden — a bare `hidden` attribute would lose to `flex`.
  const batch = (
    <div hidden={one} className={one ? 'hidden' : 'flex flex-col gap-3'}>
      {/* The quick button first (owner, 23.12.2026: "just quick button and fix them all by queue"), then what it left for a tap; by hand comes last, folded away. */}
      <FixAllStart games={retroCounted} loading={loading} />
      <FixAllRun games={retroCounted} />
      <FixAllPicks games={retroCounted} onOpenGame={id => openFromBatch(id, null)} />
      <FixAllLists games={retroCounted} onOpenGame={id => openFromBatch(id, null)} />
      <ScrapeByHand games={retroCounted} loading={loading} onOpenGame={openFromBatch} />
      <TgScrapeRecent />
    </div>
  )

  const reviewEl = picked ? (
    <TgScrapeReview
      key={`${target?.id ?? 'none'}:${picked.jeu_id}:${picked.matched_by.join(',')}:${picked.rom_id ?? ''}`}
      game={target}
      candidate={picked}
      prefs={prefs}
      searchForm={searchForm}
      wide={wide}
      onBack={fromBatch ? () => window.history.back() : wide ? undefined : () => setReview(null)}
    />
  ) : null

  const folded = !formOpen && results
    ? <TgScrapeSearchForm form={searchForm} onChange={setForm} onSearch={() => doSearch(form)} searching={searching} hasTarget={!!target} open={false} onOpen={() => setFormOpen(true)} />
    : null
  const left = (
    <div className="flex flex-col gap-3">
      <TgScrapeTarget
        games={retroCounted} target={target} loading={loading} onPick={(id) => setTarget(id)}
        footer={target ? folded : null}
      />
      {/* Over the form, not under it: on a phone the results' place is below the fold. */}
      {refused && <p role="alert" data-tone="danger" className="tone-soft rounded-row px-3 py-2 text-body text-danger">{refused}</p>}
      {/* Browsing without a game: the folded search (with Edit) sits on its own. */}
      {!target && folded && <div className="card">{folded}</div>}
      {waiting && !loading && <Button size="sm" variant="ghost" className="self-start" icon={<Search />} tip="Just search — without a game: you can look at results, not save them" onClick={() => setJustSearch(true)}>Just search</Button>}
      {!waiting && (formOpen || !results) && (
        <TgScrapeSearchForm form={form} onChange={setForm} onSearch={() => doSearch(form)} searching={searching} hasTarget={!!target} open onOpen={() => setFormOpen(true)} />
      )}
      <TgScrapeResults
        response={results} searching={searching} error={runSearchMut.error?.message ?? null} refused={refused}
        pickedId={picked?.jeu_id ?? null} onPick={pick} canApply={!!target} systemHint={results?.system ?? null}
      />
      <TgScrapeRecent />
    </div>
  )

  if (wide) {
    // One game on a wide screen is two panes side by side, each with its own scroll and the review's Save bar in
    // reach: the one screen of the page that sizes itself to the window (its top bar, the tabs and the bar above it).
    return (
      <div ref={topRef} className="flex flex-col gap-3">
        <TgScrapeServers />
        {batch}
        {one && (
          // -m-1 p-1: room for the cards' own edge inside a box that scrolls.
          <div className="grid h-[calc(100dvh-12.5rem)] min-h-[26rem] grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(22rem,27rem)_minmax(0,1fr)]">
            <div className="scroll-y -m-1 min-h-0 overflow-y-auto overscroll-contain p-1 pb-4">{left}</div>
            <div className="flex min-h-0 flex-col">
              {reviewEl ?? <TgScrapeEmpty hasTarget={!!target} hasResults={!!results?.candidates.length} />}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div ref={topRef} className="flex flex-col gap-3">
      <TgScrapeServers />
      {batch}
      {one && (reviewEl ?? left)}
    </div>
  )
}
