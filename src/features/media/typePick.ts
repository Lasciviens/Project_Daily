import type { MediaType, TypePick } from './types'
import { num } from '../../shared/utils/number'

// All | Shows | Movies: the type switch's three choices and their words. Pure (scripts/verify-media-search.cjs).

/** In the switch's order. */
export const TYPE_PICKS: readonly TypePick[] = ['all', 'tv', 'movie']
export const TYPE_NAME: Record<TypePick, string> = { all: 'All', tv: 'Shows', movie: 'Movies' }
/** The same inside a sentence. */
export const TYPE_NOUN: Record<TypePick, string> = { all: 'titles', tv: 'shows', movie: 'movies' }

const TYPES: Record<TypePick, readonly MediaType[]> = { all: ['movie', 'tv'], tv: ['tv'], movie: ['movie'] }
/** The types a pick covers (the same array each time, so it can stand among a hook's dependencies). */
export const typesOf = (pick: TypePick): readonly MediaType[] => TYPES[pick]
export const covers = (pick: TypePick, type: MediaType) => TYPES[pick].includes(type)

/** A pick as an address or this device's storage has it; null: none, or nothing we know. */
export const pickFrom = (v: unknown): TypePick | null => TYPE_PICKS.find(p => p === v) ?? null

/** Among films and shows a show's cover says so, first on its line. */
export const kindMark = (type: MediaType, mixed: boolean) => (mixed && type === 'tv' ? 'TV' : null)

/** How many of each were found, as the switch shows it: "…" while one is still asked, "!" when one failed. All is both. */
export function foundCounts(found: Record<MediaType, number | '…' | '!'>): Record<TypePick, string> {
  const { movie, tv } = found, say = (n: number | string) => (typeof n === 'number' ? num(n) : n)
  const all = typeof movie === 'number' && typeof tv === 'number' ? movie + tv : movie === '!' || tv === '!' ? '!' : '…'
  return { all: say(all), tv: say(tv), movie: say(movie) }
}
