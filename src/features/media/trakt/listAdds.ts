import { addToTraktList, type ListItemRef } from './traktApi'

/** One request carries up to this many titles, and Trakt takes one write a second. */
const CHUNK = 100
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Any number of titles onto one Trakt list; answers how many Trakt doesn't know. */
export async function addAllToTraktList(listId: number, items: readonly ListItemRef[], opts?: { fill?: boolean }): Promise<number> {
  let notFound = 0
  for (let i = 0; i < items.length; i += CHUNK) {
    if (i) await wait(1100)
    notFound += (await addToTraktList(listId, items.slice(i, i + CHUNK).map(({ type, tmdb }) => ({ type, tmdb })), opts)).notFound ?? 0
  }
  return notFound
}
