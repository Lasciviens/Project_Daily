/**
 * `fetch` with a limit: the whole answer, its body too, arrives within `ms`, or the call fails and says so. Next to the
 * caller's own `signal`, never instead of it. Every call the browser makes to an outside service goes through here
 * (scripts/verify-service-limits.cjs); the edge functions have their own (serviceCall.ts).
 */
export async function fetchWithin(ms: number, service: string, url: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const limit = AbortSignal.timeout(ms)
  try {
    const res = await fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit })
    const body = await res.arrayBuffer()
    return new Response(body.byteLength ? body : null, res)
  } catch (e) {
    if (limit.aborted) throw new Error(`${service} took too long to answer — try again in a moment`, { cause: e })
    throw e
  }
}

/** The answer as JSON; an error page or an empty body fails in plain words, not with "Unexpected token '<'". */
export const jsonOf = (service: string, res: Response): Promise<unknown> =>
  res.json().catch(() => { throw new Error(`${service} sent an answer this app could not read`) })

/** An edge function's limit in the browser: just past the 150 s the platform lets one run, so it never cuts one off that would still have answered. */
export const EDGE_LIMIT_MS = 160_000
