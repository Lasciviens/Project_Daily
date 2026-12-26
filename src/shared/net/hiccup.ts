import { NOT_RENEWED } from './notRenewed'

/** Answers that say nothing about the call itself: too many at once, a gateway, a server on its way up or down. */
const HICCUPS = new Set([408, 425, 429, 500, 502, 503, 504, ...Array.from({ length: 11 }, (_, i) => 520 + i)])

/**
 * The database's own words come as its JSON with a code. A gateway answers with a page of HTML or with nothing, which
 * supabase-js hands on as the message, without the status: a save would read it as the server's no, and a tap that waits
 * (shared/outbox) would be thrown away. It is said for what it is.
 */
export async function orHiccup(res: Response): Promise<Response> {
  if (!HICCUPS.has(res.status)) return res
  const said = await res.clone().json().then((b: unknown) => (b as { code?: unknown } | null)?.code, () => null)
  if (typeof said === 'string' && res.status !== 429) return res
  return new Response(JSON.stringify({ message: NOT_RENEWED, code: 'not_reached' }), { status: res.status, headers: { 'Content-Type': 'application/json' } })
}
