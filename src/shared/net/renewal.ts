// The renewal of the sign-in: its access lasts an hour, then the server gives a new one. Without a connection supabase-js
// gives up after half a minute, says "no session" and keeps saying it for a minute after the connection is back
// (REFRESH_FAILURE_COOLDOWN_MS). The app opened in the metro then showed the login page, with a sign-in that was as good as
// ever; the app left open there asked the database as nobody, which answers with empty lists. So a renewal waits for the
// server here, and supabase-js only ever hears what the server says: it asks again until there is an answer, at once when
// the connection returns. A sign-in the server has ended is ended. What needs the sign-in meanwhile waits with it, for a
// while (client.ts → SIGN_IN_WAIT_MS).

/** One try. Longer than a slow line needs; a lost answer is asked for again (the server gives the same renewal twice). */
const TRY_MS = 15_000
const PAUSES_MS = [500, 1000, 2000, 4000, 8000]
/** A try out this long is taken for lost when someone asks again or the connection comes back. */
const LOST_MS = 2500
/** What a sign-out still gives a slow line, so the server hears of it and ends the sign-in everywhere. */
const GRACE_MS = 4000

/** A sign-out does not wait: it ends the sign-in on this device whether the server hears of it or not. */
let patient = true
/** The server could not be reached at the last try. */
let trouble = false
/** Ends the pause between two tries … */
let wake: (() => void) | null = null
/** … or a try that hangs; `cut` any try. */
let giveUp: (() => void) | null = null
let cut: (() => void) | null = null
const watchers = new Set<() => void>()

function say(now: boolean): void {
  if (trouble === now) return
  trouble = now
  watchers.forEach(w => w())
}

/** A sign-out: one more try, and a renewal the server does not answer then ends the sign-in on this device. */
export function stopWaiting(): void {
  patient = false
  say(false)
  if (wake) wake()
  else if (navigator.onLine === false) cut?.()
  else setTimeout(() => cut?.(), GRACE_MS)
}

/** Asks now: not after the pause, nor after a try that hangs (a "Try again", the connection or the app coming back). */
export function askNow(): void {
  if (wake) wake()
  else giveUp?.()
}

export const renewalTrouble = (): boolean => trouble
export const watchRenewal = (w: () => void): (() => void) => { watchers.add(w); return () => { watchers.delete(w) } }

function pause(ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(() => wake?.(), ms)
    wake = () => { wake = null; clearTimeout(timer); resolve() }
  })
}

/** One try, given up after its time — or when it is asked for anew and has been out for long. */
async function once(send: (signal: AbortSignal) => Promise<Response>): Promise<Response> {
  const stop = new AbortController(), since = Date.now()
  const timer = setTimeout(() => stop.abort(), patient ? TRY_MS : GRACE_MS)
  cut = () => stop.abort()
  giveUp = () => { if (Date.now() - since > LOST_MS) stop.abort() }
  try { return await send(stop.signal) } finally { cut = giveUp = null; clearTimeout(timer) }
}

/**
 * `send` until the server answers. A 5xx or a "too many requests" is no answer: it says nothing about the sign-in.
 * `replaced`: asked before every try — what to answer when this browser holds another sign-in by now, or none (another
 * window renewed it, or signed out). An old token sent again hours later would end the whole sign-in, everywhere: the
 * server takes it for a stolen one.
 */
export async function renewPatiently(send: (signal: AbortSignal) => Promise<Response>, replaced: () => Response | null): Promise<Response> {
  const seen = () => { if (document.visibilityState === 'visible') askNow() }
  window.addEventListener('online', askNow)
  document.addEventListener('visibilitychange', seen)
  try {
    for (let n = 0; ; n++) {
      const other = replaced()
      if (other) { say(false); return other }
      const answer = await once(send).catch(() => null)
      if (answer && answer.status < 500 && answer.status !== 429) { say(false); return answer }
      // In the server's own words for a sign-in that is over: anything else supabase-js would try for half a minute more.
      if (!patient) return new Response(JSON.stringify({ error_code: 'session_not_found', msg: 'Signed out on this device' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      say(true)
      await pause(PAUSES_MS[Math.min(n, PAUSES_MS.length - 1)])
    }
  } finally {
    window.removeEventListener('online', askNow)
    document.removeEventListener('visibilitychange', seen)
  }
}
