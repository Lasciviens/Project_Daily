// The Games page store's persisted-state upgrades, kept import-free (type
// imports and tgPlaces.ts, itself import-free) so the verify scripts can run
// them through sucrase without zustand or a browser.

import { ALL_PLATFORMS, parseSection, parseStatuses } from './tgPlaces'

export const TG_STORE_VERSION = 6

const ADVANCED_KEYS = ['review', 'duplicates', 'steam', 'playstation']

/** The persisted fields a migration may touch. */
export interface TgPersisted {
  section?: string
  platform?: string
  statuses?: string[]
  sort?: string
  view?: string
  advancedTab?: string
  [key: string]: unknown
}

/**
 * v1: Last played became the default sort. A saved "Title" was only ever the
 * old default, so it moves over once; any other choice stays.
 * v2: Classic library, Tiers, Queue editor and Add & random left Advanced; a
 * saved one of those lands on Needs review.
 * v3: ScreenScraper left Advanced for its own Scrape page.
 * v4: the "Others" platform row is gone (every platform is listed), so a saved
 * Others shelf opens All Games.
 * v5: the Backlog section left the navigation (the Backlog status filter
 * covers it), so a saved Backlog view opens the Library.
 * v6 (the owner's look C, 24.12.2026): Wishlist and Completed are choices of
 * the Library's status filter — a saved one opens the Library with it chosen,
 * on every platform, as that view showed it; Analytics is Stats; a saved
 * Advanced tab opens its own screen; the bookshelf gave way to the cover grid
 * (a saved List stays); the side panel's fold and the detail panel's are
 * forgotten with them.
 */
export function migrateTgPersisted(persisted: unknown, version: number): TgPersisted {
  const p = { ...((persisted ?? {}) as TgPersisted) }
  if (version < 1 && (p.sort == null || p.sort === 'title')) p.sort = 'recent'
  if (version < 3 && !ADVANCED_KEYS.includes(p.advancedTab as string)) {
    // A saved ScreenScraper tab opens the page that replaced it.
    if (p.advancedTab === 'scraper' && p.section === 'advanced') p.section = 'scrape'
    p.advancedTab = 'review'
  }
  if (version < 4 && p.platform === 'others') p.platform = 'all'
  if (version < 5 && p.section === 'backlog') p.section = 'library'
  if (version < 6) {
    if (p.section === 'wishlist' || p.section === 'completed') {
      p.statuses = [p.section]
      p.platform = ALL_PLATFORMS
      p.section = 'library'
    } else if (p.section === 'analytics') p.section = 'stats'
    else if (p.section === 'advanced') p.section = ADVANCED_KEYS.includes(p.advancedTab as string) ? p.advancedTab : 'fix'
    if (p.view !== 'list') p.view = 'grid'
    delete p.advancedTab
    delete p.navCollapsed
    delete p.detailCollapsed
  }
  return p
}

/** What was read back from the device, checked: a section or a status this version does not know is dropped, never opened. */
export function cleanPersisted(p: TgPersisted | null | undefined): TgPersisted {
  const { section, statuses, view, ...rest } = p ?? {}
  return {
    ...rest,
    section: parseSection(section) ?? 'library',
    statuses: parseStatuses(statuses),
    view: view === 'list' ? 'list' : 'grid',
  }
}
