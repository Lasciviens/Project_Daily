// The shapes trakt-api's `snapshot` action returns (mirrors
// supabase/functions/trakt-api/index.ts) and the library slice the preview
// compares them with. Type-only, so scripts can load the pure modules.

import type { LocalNote, TraktNote } from './traktNotes'

export interface TraktIds {
  trakt: number
  slug: string | null
  tmdb: number | null
  imdb: string | null
  tvdb: number | null
}

export interface TraktItem {
  type: 'movie' | 'show'
  ids: TraktIds
  title: string
  year: number | null
}

/** [season, episode, plays, lastWatchedAt] */
export type TraktEpisodeTuple = [number, number, number, string | null]

export interface TraktSnapshot {
  /** Optional reads that failed (favorites, Continue watching); the rest is complete. */
  warnings?: string[]
  fetchedAt: string
  username: string | null
  lastActivities: unknown
  watchedMovies: { item: TraktItem; plays: number; lastWatchedAt: string | null }[]
  watchedShows: { item: TraktItem; plays: number; lastWatchedAt: string | null; resetAt: string | null; episodes: TraktEpisodeTuple[] }[]
  watchlist: { item: TraktItem; rank: number | null; listedAt: string | null }[]
  ratings: { item: TraktItem; rating: number; ratedAt: string | null }[]
  favorites: { item: TraktItem; listedAt: string | null }[]
  dropped: { item: TraktItem }[]
  playback: { item: TraktItem; season: number | null; episode: number | null; progress: number; pausedAt: string | null }[]
  /** The lists that did not hold as many rows as Trakt itself counts (24.12.2026): what they leave out is no removal. */
  short?: HeldKind[]
  /** The notes on movies and shows themselves (the `snapshot` action only; null = could not be read, see warnings). */
  notes?: TraktNote[] | null
}

/** One of Trakt's lists, as what is missing from it would leave here. */
export type HeldKind = 'films' | 'shows' | 'filmWishes' | 'showWishes' | 'filmRatings' | 'showRatings' | 'watches'
/** Why it waits: Trakt listed nothing at all of it, its list stopped early, or it is more than a sync removes by itself. */
export type HeldWhy = 'empty' | 'short' | 'many'
/** `ids`: what exactly would go, so a yes covers that and nothing else; `more`: others of that list did not fit, and wait
 *  too. They stay on the server (trakt_sync_state). */
export interface Held { what: HeldKind; why: HeldWhy; count: number; ids?: string[]; more?: true }
/** What the owner answered Keep to, by list: it stays here in silence until Trakt lists it again or it is gone here. */
export interface KeptIds { what: HeldKind; ids: string[] }

export interface TraktStatus {
  connected: boolean
  username: string | null
  connectedAt: string | null
  lastSyncAt: string | null
  lastError?: string | null
  /** `lastError` is what an import left for the next one (it stopped early on purpose), not a failure. */
  importStopped?: boolean
  /** What the import left for the next one; null once an import has finished. */
  importLeft?: string | null
  /** Trakt no longer takes the stored sign-in: Connect again keeps the outbox (Disconnect would empty it). */
  needsReconnect?: boolean
  /** The last sync/import result (trakt_sync_state.last_result). */
  lastResult?: {
    kind: 'import' | 'sync'; at: string; drained?: { left: number; notFound: number }
    /** What a sync would remove here and waits for the owner's OK with: how many, and which lists they come from (24.12.2026). */
    heldBack?: number; held?: Held[]
    /** The mark of the question about them (null: nothing to answer). */
    question?: string | null
    /** How many things stay here that Trakt no longer has: the owner's Keep, or an import that could not send them. */
    keptHere?: number
    /** The lists that were not taken as whole: they stay as they are here, and no yes covers them. */
    short?: HeldKind[]
    /** Notes (migration 136): `warning` says why some stay in the app only (e.g. Trakt's note limit); `left` wait for the next sync. */
    notes?: { warning?: string | null; error?: string | null; left?: number } | null
    /** The Queue's sweep (207): Completed films it took out; a failure is in the last error. */
    queue?: { removed?: number; error?: string } | null
  } | null
  /** Changes made here, waiting to be sent to Trakt. */
  pending: number
  /** Of those, the ones Trakt did not take when they were tried: which titles, and why. */
  stuck?: string | null
  syncing?: boolean
  /** Trakt's whole history has been read since migration 149 (or the last connect): placeholders no longer wait for its dates. */
  historyLinked?: boolean
  /** TMDB's read token is set on the function (false = new titles and show states stop; the card says so). */
  tmdbToken?: boolean
  notConfigured?: boolean
}

// ── The app's side, reduced to what matching needs ──────────────────────────
/** `rewatchRound`: the round being watched again (migration 149); a rewatching title stays Watching. */
export interface LocalMovie { tmdbId: number; title: string; year: number | null; status: string; repeatCount: number; rating: number | null; watchedAt?: string | null; watchlistRank?: number | null; note?: string | null; rewatchRound?: number | null; watches?: (string | null)[] }
export interface LocalShow { tmdbId: number; title: string; year: number | null; status: string; rating: number | null; watchlistRank?: number | null; note?: string | null; rewatchRound?: number | null }
/** `watches`: each watch's own date (migration 149), oldest first, when known — the import sends those dates. */
export interface LocalEpisode { tmdbId: number; season: number; episode: number; repeatCount: number; watchedAt?: string | null; watches?: (string | null)[] }
export interface LocalLibrary { movies: LocalMovie[]; shows: LocalShow[]; episodes: LocalEpisode[]; notes?: LocalNote[] }
