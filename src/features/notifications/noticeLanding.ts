// A push's address carries the notices it delivered (217: `notice=<id>` or `notices=<id>,…`, notificationKinds'
// withNoticeIds), so opening the push reads them. The address is input like any other: only uuids, at most 50. Pure.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The notice ids an address carries (each a uuid, once, at most 50). */
export function noticeIdsFromSearch(q: URLSearchParams): string[] {
  const raw = [...q.getAll('notice'), ...q.getAll('notices').flatMap(v => v.split(','))].map(x => x.trim().toLowerCase())
  return [...new Set(raw.filter(x => UUID.test(x)))].slice(0, 50)
}

/** The title a push about a film or show opens (218: noticeRoute's `/media?tmdb=<id>&type=<movie|tv>`), or null. The
 *  address is input: a positive whole number of at most 10 digits and one of two words, nothing else. */
export function noticeTitleFromSearch(q: URLSearchParams): { tmdbId: number; mediaType: 'movie' | 'tv' } | null {
  const raw = q.get('tmdb') ?? ''
  const type = q.get('type')
  if (!/^[1-9][0-9]{0,9}$/.test(raw) || (type !== 'movie' && type !== 'tv')) return null
  const tmdbId = Number(raw)
  return tmdbId <= 2_147_483_647 ? { tmdbId, mediaType: type } : null
}
