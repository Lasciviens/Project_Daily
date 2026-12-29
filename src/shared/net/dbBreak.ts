// A break for a database that doesn't answer. On 29.12.2026 it stood still for over an hour, and the app kept asking: 335
// requests in under a minute of use, up to 85 at once, each page anew — on a small server that keeps it down. So after a few
// reads without an answer the app stops asking and shows what this device kept; every 20 seconds ONE read goes out to look, and
// with the first answer everything on the screen is read by itself (app/shell/ReadTrouble.tsx), a few at a time at first.
// What the owner taps is never held back: a write goes out as always, and a save that reads first looks at once (`lookNow` in
// useMutationWithFeedback and the outbox). Checked with a made-up clock and the real data client: scripts/verify-db-break.cjs.

/** So many reads in a row without an answer start a break. */
export const BREAK_AFTER = 3
/** How often one read looks whether the database answers again. */
export const LOOK_EVERY_MS = 20_000
/** A read out this long without a word counts as one without an answer (it goes on: a late answer ends the break). */
export const LATE_MS = 12_000
/** After a break: so many reads at once, for so long. */
export const GENTLE_AT_ONCE = 6
export const GENTLE_MS = 30_000
/** A break lasts over a reload: the page opened again would ask everything at once. No longer than this after the last miss. */
const REMEMBERED_MS = 90_000
export const BREAK_KEY = 'lasci.db.break'
/** The error code of a read that was not sent: nobody answered, so what waits for an answer goes on waiting (outbox/rules). */
export const ON_BREAK = 'on_break'

/** The functions that only read (STABLE in the database: the check compares): a POST like the ones that write, but a read. */
export const READ_FUNCTIONS: ReadonlySet<string> = new Set([
  'ai_usage', 'app_convert_preview', 'app_icloud_import_marks', 'app_search', 'app_similar_items', 'app_task_labels', 'connections_status',
  'game_storage_usage', 'goals_progress', 'health_metric_points', 'kobo_bucket_usage', 'notification_feed', 'push_device_kind', 'push_devices',
  'shop_price_stats',
])

export function onlyReads(method: string, url: string): boolean {
  if (method === 'GET' || method === 'HEAD') return true
  const name = /\/rest\/v1\/rpc\/([a-z0-9_]+)/.exec(url)?.[1]
  return method === 'POST' && !!name && READ_FUNCTIONS.has(name)
}

export interface Call {
  read: boolean
  /** The data client's own repeat of a read that got a 503 (after 1, 2 and 4 seconds): the same read, so the same miss. */
  again: boolean
}
export function callOf(input: RequestInfo | URL, init?: RequestInit): Call {
  const req = input instanceof Request ? input : null
  return {
    read: onlyReads((init?.method ?? req?.method ?? 'GET').toUpperCase(), String(req ? req.url : input)),
    again: new Headers(init?.headers ?? req?.headers).has('x-retry-count'),
  }
}

/** No answer of the database: a gateway in front of it, or its own "no connection left". A 500 is an answer (the query failed),
 *  and no way out at all (a dead line) says nothing about the database: such a request never reaches it. */
const noAnswer = (status: number): boolean => status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530)

let missed = 0
let lastHeard = 0
let resting = false
let nextLook = 0
/** The one read that looks, while it is out: does the database answer? */
let look: Promise<boolean> | null = null
let gentleUntil = 0
/** When the app was last brought back to the screen: what was out while it was away says nothing. */
let shownAt = 0
let out = 0
const waiting: (() => void)[] = []
const watchers = new Set<() => void>()

const remember = (at: number | null): void => { try { if (at) localStorage.setItem(BREAK_KEY, String(at)); else localStorage.removeItem(BREAK_KEY) } catch { /* a private window */ } }
const say = (now: boolean): void => { if (resting !== now) { resting = now; watchers.forEach(w => w()) } }

export const databaseOnBreak = (): boolean => resting
export const watchBreak = (w: () => void): (() => void) => { watchers.add(w); return () => { watchers.delete(w) } }
/** The next read looks at once (a tap of the owner's, Try again, the connection or the app coming back). */
export const lookNow = (): void => { nextLook = 0 }

function miss(since: number): void {
  // Another read was answered meanwhile (this one was slow, the database is there), or the app was away while it was out.
  if (lastHeard > since || shownAt > since) return
  missed++
  if (missed < BREAK_AFTER) return
  if (!resting) nextLook = Date.now() + LOOK_EVERY_MS
  remember(Date.now())
  say(true)
}
function heard(): void {
  lastHeard = Date.now()
  missed = 0
  if (!resting) return
  gentleUntil = Date.now() + GENTLE_MS
  remember(null)
  say(false)
}

/** One read, its outcome noted. */
async function ask(send: () => Promise<Response>, again: boolean): Promise<Response> {
  const since = Date.now()
  let counted = again
  const count = () => { if (!counted) { counted = true; miss(since) } }
  // Long overdue: the phone had put the app to sleep, and the timer only rings now.
  const late = setTimeout(() => { if (Date.now() - since < LATE_MS + 3000) count() }, LATE_MS)
  try {
    const res = await send()
    if (noAnswer(res.status)) count(); else heard()
    return res
  } finally {
    clearTimeout(late)
  }
}

async function gently(send: () => Promise<Response>, again: boolean): Promise<Response> {
  if (Date.now() < gentleUntil && out >= GENTLE_AT_ONCE) {
    await new Promise<void>(go => waiting.push(go))
    // It stopped answering again while this one stood in line.
    if (resting) { waiting.shift()?.(); return onBreak() }
  }
  out++
  // Its place is free when it ends, or after 12 seconds: six that hang must not hold up everyone behind them.
  let held = true
  const free = () => { if (held) { held = false; out--; waiting.shift()?.() } }
  const enough = setTimeout(free, LATE_MS)
  try { return await ask(send, again) } finally { clearTimeout(enough); free() }
}

// 504, not 503: the data client would repeat a 503 for seven seconds before it says anything.
const onBreak = (): Response =>
  new Response(JSON.stringify({ code: ON_BREAK, message: 'No answer from the server. The app looks again every 20 seconds.', details: null, hint: null }),
    { status: 504, headers: { 'Content-Type': 'application/json' } })

/** Sends a call to the data: a save always; a read while the database answers, and otherwise only the one whose turn it is to look. */
export async function withBreak({ read, again }: Call, send: () => Promise<Response>): Promise<Response> {
  if (!read) {
    const res = await send()
    if (!noAnswer(res.status)) heard()
    return res
  }
  if (!resting) return gently(send, again)
  // Somebody is looking: what it hears counts for this read too.
  if (look) return (await look) ? gently(send, again) : onBreak()
  // Never further off than one pause, also when the clock was set back.
  if (again || (Date.now() < nextLook && nextLook - Date.now() <= LOOK_EVERY_MS)) return onBreak()
  nextLook = Date.now() + LOOK_EVERY_MS
  let tell: (answers: boolean) => void = () => undefined
  const mine = look = new Promise<boolean>(r => { tell = r })
  // One that hangs makes room for the next look.
  const enough = setTimeout(() => { tell(false); if (look === mine) look = null }, LATE_MS)
  try { return await ask(send, false) } finally { clearTimeout(enough); tell(!resting); if (look === mine) look = null }
}

/** Once, at the start: a break from before a reload goes on, and its first read looks. */
export function startBreak(): void {
  try { resting = Date.now() - Number(localStorage.getItem(BREAK_KEY) ?? 0) < REMEMBERED_MS } catch { /* a private window */ }
  if (typeof window === 'undefined') return   // the checks load the data client without a browser
  window.addEventListener('online', lookNow)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { shownAt = Date.now(); lookNow() } })
}
