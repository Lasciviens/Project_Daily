import type { TitleServices } from './api/titleStateApi'
import { ON_MINE } from './libraryFilters'
import type { LibraryItem } from './libraryModel'
import type { MediaType } from './types'

// Which services stream a title in Norway, from what the daily check stored (names) and the services the owner picked
// (TMDB's ids). Pure (scripts/verify-media-library.cjs).

/** A name as the daily check stores it (at most 40 plain characters), so the picker's own spelling finds it. */
const keyOf = (name: string) => name.slice(0, 40).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}+]/gu, '')

/** The names of the picked services, out of TMDB's list for Norway. */
export const namesOf = (picked: readonly number[], list: readonly { provider_id: number; provider_name: string }[]) =>
  list.filter(p => picked.includes(p.provider_id)).map(p => p.provider_name)

/** One type's titles by TMDB id → their services, `ON_MINE` first when one of them is the owner's; null: not checked yet. */
export function servicesById(rows: readonly TitleServices[], type: MediaType, mine: readonly string[]): ReadonlyMap<number, readonly string[] | null> {
  const own = new Set(mine.map(keyOf))
  return new Map(rows.filter(r => r.media_type === type).map(r => [r.tmdb_id,
    r.providers?.some(p => own.has(keyOf(p))) ? [ON_MINE, ...r.providers] : r.providers]))
}

/** Each type's services by TMDB id (films and shows number theirs apart); a type not read yet has none here. */
export type KnownServices = Partial<Record<MediaType, ReturnType<typeof servicesById>>>
export const withServices = (items: readonly LibraryItem[], known: KnownServices | undefined): readonly LibraryItem[] =>
  (known ? items.map(i => { const of = known[i.mediaType]; return of ? { ...i, services: of.get(i.tmdbId) ?? null } : i }) : items)
