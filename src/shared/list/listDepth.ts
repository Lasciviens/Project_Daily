// How far down each list of a page was left, by list (its filters and all): in pixels, and for a windowed list also as
// the row that was at the top, which stays true when the grid is laid out anew. In memory only: coming back to a tab
// returns to the same place, a new visit to the page starts at the top — of that page's lists only (`page`: 'games',
// 'media'), so another page's place is still there for Back.

import type { GridPlace } from './gridWindow'

const depths = new Map<string, number>()
const places = new Map<string, GridPlace | null>()
const of = (page: string, key: string) => `${page}:${key}`
export const rememberDepth = (page: string, key: string, top: number) => { depths.set(of(page, key), top) }
export const recalledDepth = (page: string, key: string) => depths.get(of(page, key)) ?? 0
export const rememberPlace = (page: string, key: string, place: GridPlace | null) => { places.set(of(page, key), place) }
export const recalledPlace = (page: string, key: string) => places.get(of(page, key)) ?? null
export const forgetDepths = (page: string) => {
  for (const kept of [depths, places]) for (const k of [...kept.keys()]) if (k.startsWith(of(page, ''))) kept.delete(k)
}

// A scroll the page makes itself to keep the same titles on screen is no new place: its event is passed over.
let own = -1
export function scrollOwn(main: HTMLElement, top: number): void {
  main.scrollTop = top
  own = main.scrollTop
}
export const isOwnScroll = (main: HTMLElement) => main.scrollTop === own
