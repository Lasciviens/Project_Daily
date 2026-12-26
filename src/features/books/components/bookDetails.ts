import type { Book, BookPatch } from '../types'

export interface DetailsDraft {
  series_index: string; language: string; isbn: string; publisher: string
  published_year: string; page_count: string; description: string
}

export const detailsDraft = (b: Book): DetailsDraft => ({
  series_index: b.series_index ?? '', language: b.language ?? '', isbn: b.isbn ?? '', publisher: b.publisher ?? '',
  published_year: b.published_year ? String(b.published_year) : '', page_count: b.page_count ? String(b.page_count) : '',
  description: (b.description ?? '').replace(/<[^>]+>/g, ''),
})

const whole = (v: string, min: number, max: number): number | null => {
  const n = Number(v.trim())
  return v.trim() && Number.isInteger(n) && n >= min && n <= max ? n : null
}

/** The field whose typed value cannot be saved, or null. */
export function detailsBad(d: DetailsDraft): 'published_year' | 'page_count' | null {
  if (d.published_year.trim() && whole(d.published_year, 1000, 2100) === null) return 'published_year'
  if (d.page_count.trim() && whole(d.page_count, 1, 100000) === null) return 'page_count'
  return null
}
export const DETAILS_PROBLEM = { published_year: 'Year must be a whole year, like 2019', page_count: 'Pages must be a whole number' }

/**
 * The details as a patch (empty = cleared). The description is sent only when
 * it was edited, so opening and saving a book never rewrites it.
 */
export function detailsPatch(d: DetailsDraft, original: DetailsDraft): BookPatch {
  const t = (v: string) => v.trim() || null
  const patch: BookPatch = {
    series_index: t(d.series_index), language: t(d.language), isbn: t(d.isbn)?.replace(/[\s-]/g, '') ?? null,
    publisher: t(d.publisher),
  }
  if (d.description !== original.description) patch.description = t(d.description)
  if (!d.published_year.trim()) patch.published_year = null
  else { const y = whole(d.published_year, 1000, 2100); if (y !== null) patch.published_year = y }
  if (!d.page_count.trim()) patch.page_count = null
  else { const p = whole(d.page_count, 1, 100000); if (p !== null) patch.page_count = p }
  return patch
}

/** A cover picked in the popup and not saved yet: a picture from the device, or a typed link. */
export type NewCover = { file: File; preview: string } | { link: string }
export const isCoverLink = (url: string) => /^https:\/\/\S+$/i.test(url.trim())
export const coverLinkBad = (c: NewCover | null) => !!c && 'link' in c && !!c.link.trim() && !isCoverLink(c.link)

/** A form open while its book changes under it ("Find" writes on the server): each field nobody touched follows the book, each
 *  one that was typed in stays. `base`: the book's fields the form last had. */
export function followBook<T extends object>(typed: T, base: T, now: T): T {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  return Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, same(v, base[k as keyof T]) ? now[k as keyof T] : v])) as T
}
