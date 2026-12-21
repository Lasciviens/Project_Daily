// Whether this session's password sign-in is recent enough for an iCloud action (the server checks the same:
// icloud-calendar FRESH_SIGN_IN_MS), measured on the TOKEN's own clock — never the phone's (review, 14.12.2026: a phone
// whose clock was off kept asking for the password, the confirm never counted, and the step-up looped). Pure: the api
// hands in the token's claims and the times; the module keeps only which token it saw when, and two one-token marks.

/** Connecting needs a password sign-in this recent (the server checks the same: icloud-calendar FRESH_SIGN_IN_MS). */
export const FRESH_SIGN_IN_MS = 10 * 60_000

/** The server's freshness refusals all say this (icloud-calendar's FRESH_SIGN_IN_TEXT, INVITE_SIGN_IN_TEXT,
 *  IMPORT_PICK_SIGN_IN_TEXT, IMPORT_SEND_SIGN_IN_TEXT). */
const REFUSAL = /password sign-in in the last 10 minutes/

/** Whether an error is the server refusing an action for an old sign-in: the card then asks for the password. */
export function isFreshSignInRefusal(e: unknown): boolean {
  return REFUSAL.test(e instanceof Error ? e.message : typeof e === 'string' ? e : '')
}

/** A JWT's claims (no check: the server checks the token; this only reads when it was made). null when unreadable. */
export function tokenClaims(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')))
    return claims && typeof claims === 'object' && !Array.isArray(claims) ? claims as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** How old the password sign-in is, on the token's clock: its `iat` less the newest `amr` password entry (both the auth
 *  server's seconds), plus the time since this page got the token (measured locally, so an offset clock cancels out).
 *  null: no password entry or no `iat`. */
export function passwordSignInAgeMs(claims: Record<string, unknown> | null, sinceReceivedMs: number): number | null {
  if (!claims) return null
  const iat = Number(claims.iat)
  const at = (Array.isArray(claims.amr) ? claims.amr : [])
    .filter((m: { method?: unknown }) => m?.method === 'password')
    .map((m: { timestamp?: unknown }) => Number(m?.timestamp)).filter(Number.isFinite)
  if (!at.length || !Number.isFinite(iat)) return null
  return Math.max(0, iat - Math.max(...at)) * 1000 + Math.max(0, sinceReceivedMs)
}

/** The page's memory of tokens: when it first saw the current one, the one a password confirm just brought (trusted
 *  once, for the retry), and one the server refused as not fresh (never fresh again; a new sign-in brings a new one). */
export class FreshSignInClock {
  private seen: { token: string; at: number } | null = null
  private trusted: string | null = null
  private refused: string | null = null

  /** A token the page just received (a confirm's sign-in): its age counts from now, and it is trusted once. */
  received(token: string, now: number): void {
    this.seen = { token, at: now }
    this.trusted = token
    if (this.refused === token) this.refused = null
  }

  /** The server refused an action with this token for an old sign-in. */
  refusedWith(token: string | null): void {
    if (!token) return
    this.refused = token
    if (this.trusted === token) this.trusted = null
  }

  /** Whether `token` is fresh now. A token first seen here counts from now (one kept from before the page loaded can
   *  read younger than it is; the server's refusal then shows the password field). */
  fresh(token: string | null | undefined, now: number): boolean {
    if (!token) return false
    if (token === this.refused) return false
    if (token === this.trusted) { this.trusted = null; return true }
    if (this.seen?.token !== token) this.seen = { token, at: now }
    const age = passwordSignInAgeMs(tokenClaims(token), now - this.seen.at)
    return age !== null && age < FRESH_SIGN_IN_MS
  }
}
