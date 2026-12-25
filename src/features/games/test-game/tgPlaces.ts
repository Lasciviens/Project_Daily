// Where the owner is on the Games page, and how the address and the saved state name it. Import-free but for types:
// scripts/verify-games-places.cjs runs it (with tgStoreMigrate.ts) through sucrase.

import type { PlayStatus } from '../types'

/**
 * Every screen of the page. Four are its tabs (Library, Queue, Fix, Stats); `unscraped`, `duplicates` and `review` open
 * inside Fix; the rest are under More (the lead's proposal of 24.12.2026, answered by the owner with "Ok").
 */
export type TgSection =
  | 'library' | 'queue' | 'fix' | 'stats'
  | 'unscraped' | 'duplicates' | 'review'
  | 'scrape' | 'igdb' | 'steam' | 'playstation'
export type TgTab = 'library' | 'queue' | 'fix' | 'stats'

export const ALL_PLATFORMS = 'all'

export const TG_SECTIONS: readonly TgSection[] = [
  'library', 'queue', 'fix', 'stats', 'unscraped', 'duplicates', 'review', 'scrape', 'igdb', 'steam', 'playstation',
]

const FIX_SCREENS: readonly TgSection[] = ['fix', 'unscraped', 'duplicates', 'review']

/** The tab a screen belongs to; null for the ones under More. */
export function tabOf(section: TgSection): TgTab | null {
  if (section === 'library' || section === 'queue' || section === 'stats') return section
  return FIX_SCREENS.includes(section) ? 'fix' : null
}

/** The statuses the filter knows (the ones a link may name). */
export const PLAY_STATUSES: readonly PlayStatus[] = ['playing', 'completed', 'backlog', 'wishlist', 'dropped', 'hidden']

/** What the address holds: the screen and, for the Library, its platform and statuses. */
export interface TgPlace { section: TgSection; platform: string; statuses: PlayStatus[] }

const place = (section: TgSection, platform = ALL_PLATFORMS, statuses: PlayStatus[] = []): TgPlace => ({ section, platform, statuses })

/** Addresses from before the look of 24.12.2026 and what they open now: Wishlist and Completed are choices of the status filter. */
const OLD_SECTIONS: Record<string, { section: TgSection; statuses?: PlayStatus[] }> = {
  wishlist: { section: 'library', statuses: ['wishlist'] },
  completed: { section: 'library', statuses: ['completed'] },
  analytics: { section: 'stats' },
  // Advanced held Needs review and Duplicates (Fix) and Steam and PlayStation (More).
  advanced: { section: 'fix' },
}

const clean = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/** Known statuses only, each once, in the filter's order. */
export function parseStatuses(v: unknown): PlayStatus[] {
  const named = Array.isArray(v) ? v.map(x => clean(typeof x === 'string' ? x : '')) : clean(typeof v === 'string' ? v : '').split(',').map(clean)
  return PLAY_STATUSES.filter(s => named.includes(s))
}

export function parseSection(v: unknown): TgSection | null {
  const k = clean(typeof v === 'string' ? v : '')
  return (TG_SECTIONS as readonly string[]).includes(k) ? k as TgSection : null
}

/**
 * The place an address asks for, or null when it names nothing (a plain /games). Once it names anything it is the whole
 * place: a missing section is the Library, a missing platform is All, a missing status is every status. An unknown
 * section falls back to the Library; an unknown platform is kept (the page falls back to All once the library has
 * loaded and shows it has none of it).
 */
export function placeFromUrl(section: string | null, platform: string | null, status: string | null): TgPlace | null {
  if (section == null && platform == null && status == null) return null
  const old = OLD_SECTIONS[clean(section)]
  const to = old?.section ?? parseSection(section) ?? 'library'
  if (to !== 'library') return place(to)
  return place('library', clean(platform) || ALL_PLATFORMS, old?.statuses ?? parseStatuses(status))
}

/** The query a place is written as; null leaves the part out (the whole Library is a plain /games). */
export function urlFromPlace(p: TgPlace): { section: string | null; platform: string | null; status: string | null } {
  if (p.section !== 'library') return { section: p.section, platform: null, status: null }
  return {
    section: null,
    platform: p.platform && p.platform !== ALL_PLATFORMS ? p.platform : null,
    status: p.statuses.length ? parseStatuses(p.statuses).join(',') : null,
  }
}
