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
  storedLive: boolean
  /** … whose answers may be in memory (persist.ts → answersOwner: null after a sign-out) … */
  answersOwner: string | null
  /** … and the address. */
  hashNow: string
}

/**
 * Whether the first reads may go, asked when the gate opens. The gate also opens on a sign-out and, with an
 * expired stored session, at the wait's cap — neither may read: the same account must still be signed in on
 * this device with its access running (an expired session has been renewed by then, or nothing is read on its
 * hint — guardian review, 16.11.2026), and the app must still be on the page the reads are for.
 */
export function mayStartReads(f: ReadsGateFacts): boolean {
  if (!f.startedFor) return false
  if (f.storedUser !== f.startedFor || f.answersOwner !== f.startedFor) return false
  if (!f.storedLive) return false
  const page = readsPageOf(f.startedAt)
  return page !== null && readsPageOf(f.hashNow) === page
}
