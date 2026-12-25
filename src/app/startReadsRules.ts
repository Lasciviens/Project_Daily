// Pure rules for the opened page's first reads (openedPageReads.ts): which address starts which page's reads,
// and whether they may go when the gate opens. Checked by scripts/verify-start-reads.cjs.

/** The tab pages with first reads of their own (src/features/<page>/startReads.ts, wired in pages.ts). */
export const READS_PAGES = ['home', 'daily', 'recipes', 'media', 'training'] as const
export type ReadsPage = typeof READS_PAGES[number]

/**
 * The page whose first reads an address starts (`hash` is location.hash). Only the page's own address: a link
 * into it — a day, a tab, a title ("#/daily?date=2026-11-24", "#/training?tab=log") — opens it in a state its
 * reads module can't know, so the page's own hooks read then, as before. "" is Home (the index route).
 */
export function readsPageOf(hash: string): ReadsPage | null {
  const address = hash.replace(/^#\/?/, '')
  const page = address === '' ? 'home' : address
  return (READS_PAGES as readonly string[]).includes(page) ? page as ReadsPage : null
}

export interface ReadsGateFacts {
  /** The account whose stored session started the reads' code loading, and the address then. */
  startedFor: string | null
  startedAt: string
  /** When the gate opened: the stored session (security/storedSession.ts) … */
  storedUser: string | null
  /** … whose answers may be in memory (persist.ts → answersOwner: null after a sign-out) … */
  answersOwner: string | null
  /** … and the address. */
  hashNow: string
}

/**
 * Whether the first reads may go, asked when the gate opens. The gate also opens on a sign-out, which may not read:
 * the same account must still be signed in on this device, and the app must still be on the page the reads are for.
 * A sign-in whose hour is over is renewed first by the client itself; a read never goes out as nobody (client.ts).
 */
export function mayStartReads(f: ReadsGateFacts): boolean {
  if (!f.startedFor) return false
  if (f.storedUser !== f.startedFor || f.answersOwner !== f.startedFor) return false
  const page = readsPageOf(f.startedAt)
  return page !== null && readsPageOf(f.hashNow) === page
}
