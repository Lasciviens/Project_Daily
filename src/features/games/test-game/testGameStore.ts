import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  ALL_PLATFORMS, toggleValue, type TgSection, type TgSort, type TgStatusFilter, type TgView,
} from './testGameModel'
import type { PlayStatus } from '../types'
import type { TgaLibrary, TgaTab, TgaWindow } from './components/tgAnalyticsModel'
import type { ApplyResult, FindResult, SearchResponse } from '../scraper/ssApi'
import type { SearchForm } from './components/scrape/tgScrapeModel'
import { TG_STORE_VERSION, migrateTgPersisted } from './tgStoreMigrate'

// UI state for the Games page. Its own store (not the app's useUIStore):
// nothing else in the app reads any of this.
//
// Persisted: where you were (section, platform, view, sort, advanced tab),
// whether the detail overlay is tucked into its tab and whether the page's
// navigation panel is collapsed, so a reload lands back on the same shelf.
// The section and platform are also in the address (useTgUrlSync), which wins
// when it names them. NOT persisted: the search text, the selection and
// whether the details are open — a reload starts with nothing picked and
// nothing covering the games (a stale search restored on reload reads as
// missing games).

export type AdvancedTab = 'review' | 'duplicates' | 'steam' | 'playstation'

/** The Scrape page's two modes: one game at a time, or many. */
export type ScrapeMode = 'search' | 'batch'

/** The last search, remembered with the game and the exact form that made it
 *  — so leaving and coming back costs no ScreenScraper request, and a save
 *  always uses the search that found the result, not a later edit. */
export interface ScrapeSearchState { targetId: string | null; form: SearchForm; response: SearchResponse }

/** "Many games": everything found and saved this session (each lookup cost a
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

/**
 * What a click or Enter on a game did to the tablet/desktop detail overlay:
 * `opened` — it now shows that game expanded, because the user asked for it
 * (it was closed, it was tucked away showing that game, or it already showed
 * it); `swapped` — the open overlay moved to the new game; `tab` — the tucked
 * overlay's tab moved to the new game and stayed tucked.
 */
export type TgActivation = 'opened' | 'swapped' | 'tab'

interface TgState {
  section: TgSection
  platform: string
  /** Wishlist/Completed views: one platform, or all. */
  scopePlatform: string
  /** Multi-select status filter (Library only); empty = every visible game. */
  statuses: PlayStatus[]
  /** Library shows hidden games among the rest (persisted). */
  showHidden: boolean
  /** The open review came from Many games: leaving it goes back there (not persisted). */
  scrapeFromBatch: boolean
  setScrapeFromBatch: (v: boolean) => void
  setShowHidden: (v: boolean) => void
  /** Multi-select genre filter; a game matches ANY of them; empty = all genres. */
  genres: string[]
  /** Multi-select studio filter (developer or publisher); empty = all. */
  studios: string[]
  sort: TgSort
  view: TgView
  search: string
  selectedId: string | null
  /** The selected game's details are showing (tablet/desktop overlay, phone sheet). */
  detailOpen: boolean
  /** The overlay is tucked into its slim tab at the right edge (tablet/desktop). */
  detailCollapsed: boolean
  /** The page's own navigation (sections + platforms) is folded to an icon rail (tablet/desktop). */
  navCollapsed: boolean
  advancedTab: AdvancedTab
  /** Analytics filters: kept here (not persisted) so a tablet↔phone switch,
   *  which remounts the view, doesn't reset them. */
  analyticsPeriod: TgaWindow
  analyticsLibrary: TgaLibrary
  /** Which Analytics tab is open (persisted, like the view). */
  analyticsTab: TgaTab
  /** The Library narrowed to exactly the games behind an Analytics number
   *  (not persisted; any navigation or Clear drops it). */
  libraryScope: { ids: string[]; label: string } | null
  /** The game the Scrape page is working on (not persisted). */
  scrapeTargetId: string | null
  scrapeMode: ScrapeMode
  scrapeSearch: ScrapeSearchState | null
  /** The result open in review (phone: the header shows Back + its title). */
  scrapeReview: { jeuId: string; title: string } | null
  scrapeSettingsOpen: boolean
  scrapeBatch: ScrapeBatchState
  /** A Fix all run, as the Scrape entry of the navigation shows it ("86/214"); null without one. Written by the run
   *  itself (its code loads apart from the page); not persisted — the run keeps its own place on the device. */
  scrapeRun: { text: string; label: string; paused: boolean } | null
  setScrapeRun: (run: { text: string; label: string; paused: boolean } | null) => void
  /** Opens Scrape → Many games, where the Fix all card is. */
  openScrapeRun: () => void

  setSection: (s: TgSection) => void
  setPlatform: (p: string) => void
  setScopePlatform: (p: string) => void
  /** Exactly one status ('all' clears) — the header tabs and "Show all games". */
  setStatus: (s: TgStatusFilter) => void
  /** Exactly one genre, or none (null) — Analytics rows, "Clear filters". */
  setGenre: (g: string | null) => void
  setStatuses: (list: PlayStatus[]) => void
  setGenres: (list: string[]) => void
  toggleStatus: (s: PlayStatus) => void
  toggleGenre: (g: string) => void
  toggleStudio: (studio: string) => void
  setStudios: (list: string[]) => void
  /** Drops every status, genre and studio filter and an Analytics hand-off (not the search or the sort). */
  clearFilters: () => void
  setSort: (s: TgSort) => void
  setView: (v: TgView) => void
  setSearch: (q: string) => void
  /** Moves the selection only (arrow keys): an open overlay follows, a closed one stays closed. */
  select: (id: string | null) => void
  /** Selects a game and shows its details expanded (the phone's tap, a restored sheet). */
  openDetail: (id: string) => void
  /** A click or Enter on a game at tablet/desktop width — see TgActivation. */
  activateGame: (id: string) => TgActivation
  closeDetail: () => void
  setDetailCollapsed: (collapsed: boolean) => void
  setNavCollapsed: (collapsed: boolean) => void
  setAdvancedTab: (t: AdvancedTab) => void
  setAnalyticsPeriod: (p: TgaWindow) => void
  setAnalyticsLibrary: (l: TgaLibrary) => void
  setAnalyticsTab: (t: TgaTab) => void
  setLibraryScope: (scope: { ids: string[]; label: string } | null) => void
  /** Opens the Scrape page on a game (the detail's Scrape button, a batch row). */
  openScrape: (gameId: string | null) => void
  setScrapeTarget: (gameId: string | null) => void
  setScrapeMode: (m: ScrapeMode) => void
  setScrapeSearch: (s: ScrapeSearchState | null) => void
  setScrapeReview: (r: { jeuId: string; title: string } | null) => void
  setScrapeSettingsOpen: (open: boolean) => void
  updateScrapeBatch: (patch: Partial<ScrapeBatchState> | ((b: ScrapeBatchState) => Partial<ScrapeBatchState>)) => void
}

// Moving to another section or platform is navigation, not filtering: the
// open game belongs to the shelf being left, so its details close with it.
const LEAVE_SHELF = { selectedId: null, detailOpen: false } as const

export const useTestGameStore = create<TgState>()(
  persist(
    (set, get) => ({
      section: 'library',
      platform: ALL_PLATFORMS,
      scopePlatform: ALL_PLATFORMS,
      statuses: [],
      showHidden: false,
      setShowHidden: (showHidden) => set({ showHidden }),
      genres: [],
      studios: [],
      sort: 'recent',
      view: 'shelf',
      search: '',
      selectedId: null,
      detailOpen: false,
      detailCollapsed: false,
      navCollapsed: false,
      advancedTab: 'review',
      analyticsPeriod: 'all',
      analyticsLibrary: 'all',
      analyticsTab: 'overview',
      libraryScope: null,
      scrapeTargetId: null,
      scrapeMode: 'search',
      scrapeSearch: null,
      scrapeReview: null,
      scrapeSettingsOpen: false,
      scrapeBatch: EMPTY_BATCH,
      scrapeRun: null,
      setScrapeRun: (scrapeRun) => set(s => (s.scrapeRun?.text === scrapeRun?.text && s.scrapeRun?.paused === scrapeRun?.paused && s.scrapeRun?.label === scrapeRun?.label ? {} : { scrapeRun })),
      openScrapeRun: () => set(s => ({
        section: 'scrape', scrapeMode: 'batch', scrapeReview: null, scrapeFromBatch: false, statuses: [], scopePlatform: ALL_PLATFORMS, libraryScope: null,
        ...(s.section !== 'scrape' && LEAVE_SHELF),
      })),

      // Changing section resets the per-section narrowing: a "Playing" tab
      // carried into Completed, or a platform chip carried into Wishlist,
      // would silently show an empty view.
      // "Library" in the nav means the WHOLE library: it drops a platform or
      // genre picked elsewhere (an Analytics row, a sidebar shelf), which
      // otherwise lingered as a filter the user had to find and clear.
      // Re-tapping the section you are on keeps an open ScreenScraper review.
      setSection: (section) => set(s => ({
        section, statuses: [], scopePlatform: ALL_PLATFORMS, libraryScope: null, ...(s.section !== section && { scrapeReview: null, ...LEAVE_SHELF }),
        ...(section === 'library' && { platform: ALL_PLATFORMS, genres: [], studios: [], ...(s.platform !== ALL_PLATFORMS && LEAVE_SHELF) }),
      })),
      setPlatform: (platform) => set(s => ({
        platform, section: 'library', statuses: [], libraryScope: null,
        ...((s.platform !== platform || s.section !== 'library') && LEAVE_SHELF),
      })),
      setScopePlatform: (scopePlatform) => set({ scopePlatform }),
      setStatus: (status) => set({ statuses: status === 'all' ? [] : [status] }),
      setGenre: (genre) => set({ genres: genre ? [genre] : [] }),
      setStatuses: (statuses) => set({ statuses }),
      setGenres: (genres) => set({ genres }),
      toggleStatus: (status) => set(s => ({ statuses: toggleValue(s.statuses, status) })),
      toggleGenre: (genre) => set(s => ({ genres: toggleValue(s.genres, genre) })),
      toggleStudio: (studio) => set(s => ({ studios: toggleValue(s.studios, studio) })),
      setStudios: (studios) => set({ studios }),
      clearFilters: () => set({ statuses: [], genres: [], studios: [], libraryScope: null }),
      setSort: (sort) => set({ sort }),
      setView: (view) => set({ view }),
      setSearch: (search) => set({ search }),
      select: (selectedId) => set({ selectedId }),
      openDetail: (selectedId) => set({ selectedId, detailOpen: true, detailCollapsed: false }),
      activateGame: (id) => {
        const { detailOpen, detailCollapsed, selectedId } = get()
        // Closed, or tucked away showing this very game: open it expanded.
        if (!detailOpen || (detailCollapsed && selectedId === id)) {
          set({ selectedId: id, detailOpen: true, detailCollapsed: false })
          return 'opened'
        }
        if (selectedId === id) return 'opened'
        set({ selectedId: id })
        return detailCollapsed ? 'tab' : 'swapped'
      },
      closeDetail: () => set({ detailOpen: false }),
      setDetailCollapsed: (detailCollapsed) => set({ detailCollapsed }),
      setNavCollapsed: (navCollapsed) => set({ navCollapsed }),
      setAnalyticsPeriod: (analyticsPeriod) => set({ analyticsPeriod }),
      setAnalyticsLibrary: (analyticsLibrary) => set({ analyticsLibrary }),
      setAnalyticsTab: (analyticsTab) => set({ analyticsTab }),
      setLibraryScope: (libraryScope) => set({ libraryScope }),
      openScrape: (scrapeTargetId) => set(s => ({
        scrapeTargetId, scrapeMode: 'search', section: 'scrape', scrapeReview: null,
        ...(s.section !== 'scrape' && LEAVE_SHELF),
      })),
      setScrapeTarget: (scrapeTargetId) => set(s => (s.scrapeTargetId === scrapeTargetId ? {} : { scrapeTargetId, scrapeReview: null, scrapeFromBatch: false })),
      // Re-tapping the active mode tab is not a reason to drop the review.
      setScrapeMode: (scrapeMode) => set(s => (s.scrapeMode === scrapeMode ? {} : { scrapeMode, scrapeReview: null, scrapeFromBatch: false })),
      setScrapeSearch: (scrapeSearch) => set({ scrapeSearch }),
      // Leaving a review opened from Many games (any Back) returns to Many games.
      setScrapeReview: (scrapeReview) => set(s => (scrapeReview === null && s.scrapeFromBatch && s.scrapeMode === 'search'
        ? { scrapeReview: null, scrapeMode: 'batch', scrapeFromBatch: false }
        : { scrapeReview })),
      scrapeFromBatch: false,
      setScrapeFromBatch: (scrapeFromBatch) => set({ scrapeFromBatch }),
      setScrapeSettingsOpen: (scrapeSettingsOpen) => set({ scrapeSettingsOpen }),
      updateScrapeBatch: (patch) => set(s => ({ scrapeBatch: { ...s.scrapeBatch, ...(typeof patch === 'function' ? patch(s.scrapeBatch) : patch) } })),
      setAdvancedTab: (advancedTab) => set(s => ({ advancedTab, section: 'advanced', ...(s.section !== 'advanced' && LEAVE_SHELF) })),
    }),
    {
      name: 'test-game-ui-v1',
      // The upgrades (and why each exists) live in tgStoreMigrate.ts.
      version: TG_STORE_VERSION,
      migrate: (persisted, version) => migrateTgPersisted(persisted, version) as unknown as TgState,
      partialize: (s) => ({
        section: s.section, platform: s.platform, sort: s.sort, view: s.view,
        advancedTab: s.advancedTab, detailCollapsed: s.detailCollapsed, analyticsTab: s.analyticsTab,
        navCollapsed: s.navCollapsed, showHidden: s.showHidden,
      }),
      // Earlier versions persisted the selection; a reload must not bring it
      // (or open details) back.
      merge: (persisted, current) => ({ ...current, ...(persisted as Partial<TgState>), selectedId: null, detailOpen: false, scrapeReview: null }),
    },
  ),
)
