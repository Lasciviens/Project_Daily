// Pure rules of the outbox (outbox.ts): what a kept tap looks like, which failures mean "the server was not reached",
// what the line over the page says. Checked by scripts/verify-outbox.cjs.
import { ON_BREAK } from '../net/dbBreak'
import { NOT_RENEWED } from '../net/notRenewed'

/** One tap: its own id — which is also the id of what it makes, so sending it twice makes it once — and when it was. */
export interface Tap {
  id: string
  at: string
  /** It was on its way before: it may be stored, only its answer never came. */
  tried?: true
  /** Whose tap it is. A write that makes a new row names this account, so the database refuses it under any other session. */
  userId?: string
}

/** A tap waiting on this device. What the device gives back is input: read by `readWaiting`, its `input` by its own write. */
export interface Waiting extends Tap { name: string; userId: string; input: unknown }

/** Older than this it is not sent any more, and the app says so. A phone left in a drawer for a month is not "offline for a while". */
export const KEEP_MS = 30 * 24 * 60 * 60_000
/** A tap whose answer takes longer than this is kept and sent again: on a bad line the browser never says "offline". */
export const SEND_MS = 12_000
/** While something waits and the app is open, it tries again after these. */
export const RETRY_MS = [5_000, 15_000, 30_000, 60_000]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
/** The ids of `n` things one tap makes: its own, then the ones after it. The same tap always makes the same ids. */
export function tapIds(tap: Tap, n: number): string[] {
  const head = tap.id.slice(0, 24), tail = parseInt(tap.id.slice(24), 16)
  return Array.from({ length: n }, (_, i) => head + ((tail + i) % 2 ** 48).toString(16).padStart(12, '0'))
}
/** YYYY-MM-DD, a real day. */
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && (d => !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v))(new Date(`${v}T12:00:00Z`))
/** HH:MM. */
export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
/** A text no longer than a person types. */
export const isText = (v: unknown, max = 1000): v is string => typeof v === 'string' && v.length <= max

/** An object with none but these fields. */
export function fieldsOf(raw: unknown, allowed: readonly string[]): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return Object.keys(raw).every(k => allowed.includes(k)) ? raw as Record<string, unknown> : null
}

/** A record of this device as one of this account's waiting taps; null when it is anything else. */
export function readWaiting(raw: unknown, userId: string, names: ReadonlySet<string>): Waiting | null {
  const r = fieldsOf(raw, ['id', 'at', 'name', 'userId', 'input', 'tried'])
  if (!r || !isUuid(r.id) || r.userId !== userId || typeof r.name !== 'string' || !names.has(r.name)) return null
  if (typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at)) || Date.parse(r.at) > Date.now() + 24 * 60 * 60_000) return null
  return { id: r.id, at: new Date(r.at).toISOString(), name: r.name, userId, input: r.input, ...(r.tried === true && { tried: true }) }
}

/** Sent a while after the tap: a time the database would stamp itself is the tap's, not the sending's. */
export const sentLate = (tap: Tap, now = Date.now()): boolean => now - Date.parse(tap.at) > 60_000

export const tooOld = (w: Tap, now: number): boolean => now - Date.parse(w.at) > KEEP_MS

/** The order of the taps is the order they are stored in. */
export const inTapOrder = (list: readonly Waiting[]): Waiting[] => [...list].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))

const NO_LINE = /failed to fetch|load failed|networkerror|network request failed|network connection was lost|internet connection appears to be offline|fetch failed|the request timed out/i
/** PostgREST has no connection to the database (000–003); the database stopped it for time, a lock or a restart; the sign-in
 *  could not be renewed, or a gateway answered (integrations/supabase/client.ts); a read before the write was not sent, as the
 *  database gets its break (net/dbBreak.ts). */
const NOT_NOW = new Set(['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', '57014', '55P03', '40001', '40P01', '53300', '57P01', '57P02', '57P03', 'not_renewed', 'not_reached', ON_BREAK])

/** No connection at all, for any call. */
export const noLine = (err: unknown): boolean => NO_LINE.test(String((err as { message?: unknown } | null)?.message ?? '')) || (err as { message?: unknown } | null)?.message === NOT_RENEWED

/** Whether a failure means that nobody answered — it is sent again later. Anything else is the server's own no. */
export function notReached(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { message?: unknown; code?: unknown; name?: unknown }
  if (e.name === 'OutboxTimeout' || e.name === 'AuthRetryableFetchError') return true
  if (typeof e.code === 'string' && NOT_NOW.has(e.code)) return true
  return noLine(e)
}

/** A tap that may be stored already met a later change of the same thing. */
export const CHANGED_SINCE = 'it has changed since your tap'
export const DELETED_SINCE = 'it was deleted since your tap'

/** For a `send` that can't go yet although the server answers (a database update still missing): the tap goes on waiting, and
 *  the ones behind it don't wait for it. */
export const notYet = (why: string): Error => Object.assign(new Error(why), { name: 'NotYet' })
export const isNotYet = (err: unknown): boolean => err instanceof Error && err.name === 'NotYet'

export const changes = (n: number): string => `${n} change${n === 1 ? '' : 's'}`

export interface Line { tone: 'danger' | 'success'; text: string }
/** The one line about the connection (OfflineBanner). `kept`: taps on this device; `paused`: writes only the open app holds;
 *  `saved`: what was just sent. Null: nothing to say. */
export function lineOf(s: { online: boolean; back: boolean; kept: number; paused: number; sending: number; saved: number; unreached: boolean }): Line | null {
  const danger = (text: string): Line => ({ tone: 'danger', text })
  const success = (text: string): Line => ({ tone: 'success', text })
  if (!s.online) {
    if (s.paused > 0) return danger(`You're offline — ${changes(s.paused + s.kept)} waiting. Keep the app open`)
    return danger(s.kept > 0 ? `You're offline — ${changes(s.kept)} kept, sent later` : 'You\'re offline — ticks, shopping and food are kept')
  }
  const lead = s.back ? 'Back online — ' : ''
  const cap = (text: string) => (lead ? lead + text : text[0].toUpperCase() + text.slice(1))
  if (s.kept > 0 && s.unreached) return danger(`No answer from the server — ${changes(s.kept)} kept, sent later`)
  if (s.sending > 0) return success(cap(`saving ${changes(s.sending)}`))
  if (s.saved > 0) return success(cap(`${changes(s.saved)} saved`))
  return s.back ? success('Back online') : null
}
