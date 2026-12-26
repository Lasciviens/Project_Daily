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
    throw trouble(service, limit, init, e)
  }
}

/**
 * `fetch` whose answer must BEGIN within `ms`. How long it then takes is the caller's own `signal`'s: for an answer that
 * streams in, like Ask AI's, which a limit on the whole would cut.
 */
export async function fetchStarting(ms: number, service: string, url: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const late = new AbortController()
  const timer = setTimeout(() => late.abort(), ms)
  try {
    return await fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, late.signal]) : late.signal })
  } catch (e) {
    throw trouble(service, late.signal, init, e)
  } finally {
    clearTimeout(timer)
  }
}

/** A service that did not answer, said in plain words: these may be shown as they are (the browser's own text is the `cause`). */
export class ServiceTrouble extends Error {
  /** The limit ran out: the other end may still be at work on it. */
  tooSlow = false
}

function trouble(service: string, limit: AbortSignal, init: RequestInit, e: unknown): unknown {
  if (limit.aborted) return Object.assign(new ServiceTrouble(`${service} took too long to answer — try again in a moment`, { cause: e }), { tooSlow: true })
  if (init.signal?.aborted || !(e instanceof TypeError)) return e
  return new ServiceTrouble(`${service} could not be reached — try again in a moment`, { cause: e })
}

/** The answer as JSON; an error page or an empty body fails in plain words, not with "Unexpected token '<'". */
export const jsonOf = (service: string, res: Response): Promise<unknown> =>
  res.json().catch(() => { throw new ServiceTrouble(`${service} sent an answer this app could not read`) })

/** An edge function's limit in the browser: just past the 150 s the platform lets one run, so it never cuts one off that would still have answered. */
export const EDGE_LIMIT_MS = 160_000
