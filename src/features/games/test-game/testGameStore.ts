import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { toggleValue, type TgSort, type TgStatusFilter, type TgView } from './testGameModel'
import { ALL_PLATFORMS, type TgPlace, type TgSection } from './tgPlaces'
import type { PlayStatus } from '../types'
import type { TgaLibrary, TgaTab, TgaWindow } from './components/tgAnalyticsModel'
import type { ApplyResult, FindResult, SearchResponse } from '../scraper/ssApi'
import type { SearchForm } from './components/scrape/tgScrapeModel'
import { TG_STORE_VERSION, cleanPersisted, migrateTgPersisted, type TgPersisted } from './tgStoreMigrate'

// UI state for the Games page. Its own store (not the app's useUIStore):
// nothing else in the app reads any of this.
//
// Persisted: where you were (section, platform, status, view, sort, Stats
// tab), so a restart lands back on the same list. The section, platform and
// status are also in the address (useTgUrlSync), which wins when it names
// them. NOT persisted: the search text and the genre and studio filters (a
// stale search restored on reload reads as missing games). The opened game is
// a popup of its own (openGame.ts), not a state of this page.

/** The last search, remembered with the game and the exact form that made it
 *  — so leaving and coming back costs no ScreenScraper request, and a save
 *  always uses the search that found the result, not a later edit. */
export interface ScrapeSearchState { targetId: string | null; form: SearchForm; response: SearchResponse }

/** Not scraped (many games): everything found and saved this session (each lookup cost a
 *  request, so it survives switching modes or opening a game). */
export interface ScrapeBatchState {
  filter: 'todo' | 'no_cover' | 'no_desc' | 'old' | 'all'
  system: string
  found: Record<string, FindResult>
  ticked: Record<string, boolean>
  saved: Record<string, ApplyResult>
  runId: string | null
  /** Games a lookup or save is running for — kept in the store, not the
   *  component, so leaving the page mid-run neither loses the results nor
   *  lets the same games be sent twice. */
  inFlight: Record<string, 'find' | 'save'>
}
export const EMPTY_BATCH: ScrapeBatchState = { filter: 'todo', system: '', found: {}, ticked: {}, saved: {}, runId: null, inFlight: {} }

/** `short`: the same for a phone's narrow tab ("40%"). */
export interface ScrapeRunMark { text: string; short: string; label: string; paused: boolean }

interface TgState {
  section: TgSection
  /** The Library's platform filter; ALL_PLATFORMS = every one. */
  platform: string
  /** Multi-select status filter (Library only); empty = every visible game. */
  statuses: PlayStatus[]
  /** Library shows hidden games among the rest (persisted). */
  showHidden: boolean
  /** The open review came from Not scraped: leaving it goes back there (not persisted). */
  scrapeFromBatch: boolean
  setScrapeFromBatch: (v: boolean) => void
  /** The game being scraped was opened from Not scraped's list: the bar's way back goes there (not persisted). */
  scrapeFromList: boolean
  setScrapeFromList: (v: boolean) => void
  setShowHidden: (v: boolean) => void
  /** Multi-select genre filter; a game matches ANY of them; empty = all genres. */
  genres: string[]
  /** Multi-select studio filter (developer or publisher); empty = all. */
  studios: string[]
  sort: TgSort
  view: TgView
  search: string
  /** Stats' filters: kept here (not persisted) so a tablet↔phone switch,
   *  which remounts the view, doesn't reset them. */
  analyticsPeriod: TgaWindow
  analyticsLibrary: TgaLibrary
  /** Which Stats tab is open (persisted, like the view). */
  analyticsTab: TgaTab
  /** The Library narrowed to exactly the games behind a Stats number
   *  (not persisted; opening another screen or Clear drops it). */
  libraryScope: { ids: string[]; label: string } | null
  /** The game the Scrape page is working on (not persisted). */
  scrapeTargetId: string | null
  scrapeSearch: ScrapeSearchState | null
  /** The result open in review (its screen's bar shows Back). */
  scrapeReview: { jeuId: string; title: string } | null
  scrapeSettingsOpen: boolean
  scrapeBatch: ScrapeBatchState
  /** A Fix all run, as the Fix tab shows it ("86/214"); null without one. Written by the run
   *  itself (its code loads apart from the page); not persisted — the run keeps its own place on the device. */
  scrapeRun: ScrapeRunMark | null
  setScrapeRun: (run: ScrapeRunMark | null) => void
  /** What is left to fix, for the Fix tab; null until it is counted (its code comes after the library). Not persisted. */
  fixLeft: number | null
  setFixLeft: (n: number | null) => void
  /** Opens Fix → Not scraped at the run's waiting picks (the Fix all card's Pick); the list clears it when it is there. */
  picksAsked: boolean
  openPicks: () => void
  clearPicksAsked: () => void

  /** Opens a screen. The Library's own filters stay as they were left: they are on screen there. */
  setSection: (s: TgSection) => void
  /** The whole Library: no platform, status, genre or studio filter, no list from Stats. */
  openWholeLibrary: () => void
  /** What the address asks for (a link, Back, Forward). */
  applyPlace: (place: TgPlace) => void
  setPlatform: (p: string) => void
  /** Exactly one status ('all' clears). */
  setStatus: (s: TgStatusFilter) => void
  /** Exactly one genre, or none (null) — a Stats row. */
  setGenre: (g: string | null) => void
  setStatuses: (list: PlayStatus[]) => void
  setGenres: (list: string[]) => void
  toggleGenre: (g: string) => void
  toggleStudio: (studio: string) => void
  setStudios: (list: string[]) => void
  /** Drops every status, genre and studio filter and a list from Stats (not the platform, the search or the sort). */
  clearFilters: () => void
  setSort: (s: TgSort) => void
  setView: (v: TgView) => void
  setSearch: (q: string) => void
  setAnalyticsPeriod: (p: TgaWindow) => void
  setAnalyticsLibrary: (l: TgaLibrary) => void
  setAnalyticsTab: (t: TgaTab) => void
  setLibraryScope: (scope: { ids: string[]; label: string } | null) => void
  /** Opens Scrape on one game (the detail's Scrape button). */
  openScrape: (gameId: string | null) => void
  setScrapeTarget: (gameId: string | null) => void
  setScrapeSearch: (s: ScrapeSearchState | null) => void
  setScrapeReview: (r: { jeuId: string; title: string } | null) => void
  setScrapeSettingsOpen: (open: boolean) => void
  updateScrapeBatch: (patch: Partial<ScrapeBatchState> | ((b: ScrapeBatchState) => Partial<ScrapeBatchState>)) => void
}

/** Opening a screen: a list from Stats is dropped; leaving a screen also closes its ScreenScraper review. */
const move = (s: { section: TgSection }, section: TgSection) => ({
  section, libraryScope: null, ...(s.section !== section && { scrapeReview: null, scrapeFromBatch: false, scrapeFromList: false }),
})

export const useTestGameStore = create<TgState>()(
  persist(
    (set) => ({
      section: 'library',
      platform: ALL_PLATFORMS,
      statuses: [],
      showHidden: false,
      setShowHidden: (showHidden) => set({ showHidden }),
      genres: [],
      studios: [],
      sort: 'recent',
      view: 'grid',
      search: '',
      analyticsPeriod: 'all',
      analyticsLibrary: 'all',
      analyticsTab: 'overview',
      libraryScope: null,
      scrapeTargetId: null,
      scrapeSearch: null,
      scrapeReview: null,
      scrapeSettingsOpen: false,
      scrapeBatch: EMPTY_BATCH,
      scrapeRun: null,
      setScrapeRun: (scrapeRun) => set(s => (s.scrapeRun?.text === scrapeRun?.text && s.scrapeRun?.paused === scrapeRun?.paused && s.scrapeRun?.label === scrapeRun?.label ? {} : { scrapeRun })),
      fixLeft: null,
      setFixLeft: (fixLeft) => set({ fixLeft }),
      picksAsked: false,
      openPicks: () => set(s => ({ ...move(s, 'unscraped'), picksAsked: true })),
      clearPicksAsked: () => set({ picksAsked: false }),

      // Re-opening the screen you are on keeps an open ScreenScraper review.
      setSection: (section) => set(s => move(s, section)),
      openWholeLibrary: () => set(s => ({
        ...move(s, 'library'), platform: ALL_PLATFORMS, statuses: [], genres: [], studios: [],
      })),
      applyPlace: ({ section, platform, statuses }) => set(s => ({
        ...(s.section !== section && move(s, section)),
        ...(section === 'library' && { platform, statuses }),
      })),
      setPlatform: (platform) => set(s => ({
        ...(s.section !== 'library' && move(s, 'library')), platform,
      })),
      setStatus: (status) => set({ statuses: status === 'all' ? [] : [status] }),
      setGenre: (genre) => set({ genres: genre ? [genre] : [] }),
      setStatuses: (statuses) => set({ statuses }),
      setGenres: (genres) => set({ genres }),
      toggleGenre: (genre) => set(s => ({ genres: toggleValue(s.genres, genre) })),
      toggleStudio: (studio) => set(s => ({ studios: toggleValue(s.studios, studio) })),
      setStudios: (studios) => set({ studios }),
      clearFilters: () => set({ statuses: [], genres: [], studios: [], libraryScope: null }),
      setSort: (sort) => set({ sort }),
      setView: (view) => set({ view }),
      setSearch: (search) => set({ search }),
      setAnalyticsPeriod: (analyticsPeriod) => set({ analyticsPeriod }),
      setAnalyticsLibrary: (analyticsLibrary) => set({ analyticsLibrary }),
      setAnalyticsTab: (analyticsTab) => set({ analyticsTab }),
      setLibraryScope: (libraryScope) => set({ libraryScope }),
      openScrape: (scrapeTargetId) => set(s => ({ ...move(s, 'scrape'), scrapeTargetId, scrapeReview: null, scrapeFromBatch: false })),
      setScrapeTarget: (scrapeTargetId) => set(s => (s.scrapeTargetId === scrapeTargetId ? {} : { scrapeTargetId, scrapeReview: null, scrapeFromBatch: false })),
      setScrapeSearch: (scrapeSearch) => set({ scrapeSearch }),
      // Leaving a review opened from Not scraped (any Back) returns there.
      setScrapeReview: (scrapeReview) => set(s => (scrapeReview === null && s.scrapeFromBatch && s.section === 'scrape'
        ? move(s, 'unscraped')
        : { scrapeReview })),
      scrapeFromBatch: false,
      setScrapeFromBatch: (scrapeFromBatch) => set({ scrapeFromBatch }),
      scrapeFromList: false,
      setScrapeFromList: (scrapeFromList) => set({ scrapeFromList }),
      setScrapeSettingsOpen: (scrapeSettingsOpen) => set({ scrapeSettingsOpen }),
      updateScrapeBatch: (patch) => set(s => ({ scrapeBatch: { ...s.scrapeBatch, ...(typeof patch === 'function' ? patch(s.scrapeBatch) : patch) } })),
    }),
    {
      name: 'test-game-ui-v1',
      // The upgrades (and why each exists) live in tgStoreMigrate.ts.
      version: TG_STORE_VERSION,
      migrate: (persisted, version) => migrateTgPersisted(persisted, version) as unknown as TgState,
      partialize: (s) => ({
        section: s.section, platform: s.platform, statuses: s.statuses, sort: s.sort, view: s.view,
        analyticsTab: s.analyticsTab, showHidden: s.showHidden,
      }),
      merge: (persisted, current) => ({ ...current, ...(cleanPersisted(persisted as TgPersisted) as Partial<TgState>), scrapeReview: null }),
    },
  ),
)
