// A push's address carries the notices it delivered (217: `notice=<id>` or `notices=<id>,…`, notificationKinds'
// withNoticeIds), so opening the push reads them. The address is input like any other: only uuids, at most 50. Pure.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The notice ids an address carries (each a uuid, once, at most 50). */
export function noticeIdsFromSearch(q: URLSearchParams): string[] {
  const raw = [...q.getAll('notice'), ...q.getAll('notices').flatMap(v => v.split(','))].map(x => x.trim().toLowerCase())
  return [...new Set(raw.filter(x => UUID.test(x)))].slice(0, 50)
}
