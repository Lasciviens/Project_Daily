// How far down each screen of the Games page was left, by list (its filters and all): in pixels, and for a windowed list
// also as the row that was at the top, which stays true when the grid is laid out anew. In memory only: coming back to a
// tab returns to the same place, a new visit to the page starts at the top.

import type { GridPlace } from './gridWindow'

const depths = new Map<string, number>()
const places = new Map<string, GridPlace | null>()
export const rememberDepth = (key: string, top: number) => { depths.set(key, top) }
export const recalledDepth = (key: string) => depths.get(key) ?? 0
export const rememberPlace = (key: string, place: GridPlace | null) => { places.set(key, place) }
export const recalledPlace = (key: string) => places.get(key) ?? null
export const forgetDepths = () => { depths.clear(); places.clear() }

// A scroll the page makes itself to keep the same games on screen is no new place: its event is passed over.
let own = -1
export function scrollOwn(main: HTMLElement, top: number): void {
  main.scrollTop = top
  own = main.scrollTop
}
export const isOwnScroll = (main: HTMLElement) => main.scrollTop === own
