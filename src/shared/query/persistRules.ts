// Pure rules for the device copy of the app's last answers (persist.ts): what may be kept, for how long,
// and when a kept copy may be shown. Checked by scripts/verify-query-persist.cjs.

/** A kept answer older than this is dropped: a page not opened for a week starts empty, as before. */
export const KEEP_MS = 7 * 24 * 60 * 60_000

/**
 * Answers that never go to the device, by the first part of their query key:
 * - where the phone is (`geolocation`, the stops near it, the weather there) — never stored;
 * - signed links to private files (`signed-urls`): they open the file for an hour without a session;
 * - Apple Calendar's status and its queue (`icloud`: one of its reads sends an item — it must run, never replay);
 * - the Developer page's logs (large, and they name every save);
 * - Ask AI's chats (`ai-chat`): what the owner asked and what came back;
 * - the AI ledger's rows (`ai-calls`): a call's text is what the owner asked and what came back;
 * - the weekly reports (`ai-reports`): the owner's own week, written out;
 * - the Diary's day stories (`ai-day-stories`): the owner's own day, written out;
 * - the suggestions (`ai-suggestions`): ideas a model wrote from the owner's use of the assistant;
 * - what the AI learned (`ai-learn`): the owner's corrections, saved answers and notes;
 * - a workout's picture addresses (`hevy-workout-pictures`): a picture that can show the owner's body, open to anyone who holds the address;
 * - when each connection last worked (`connections`): "Stopped" is only true at the moment it is read;
 * - live or one-off outside answers (departures, trips, a stop search, a stop's position, where a vehicle is, one news article).
 */
export const NEVER_KEPT: ReadonlySet<string> = new Set([
  'geolocation', 'nearby-stops', 'weather', 'signed-urls', 'icloud', 'audit-logs', 'error-logs', 'ai-calls', 'ai-chat', 'ai-reports', 'ai-day-stories', 'ai-suggestions', 'ai-learn', 'hevy-workout-pictures',
  'departures', 'trip', 'trip-via', 'stopSearch', 'stop-directions', 'stop-position', 'vehicles', 'news-article', 'connections',
])

/**
 * Answers that never go to the device though the rest under the same name does, by the first two parts of
 * their query key:
 * - a game's description and storyline (`games`, `texts`, …) and the ones read ahead for the games on screen
 *   (`games`, `texts-ahead`): they are read again when a game is opened, and kept for every opened game they would
 *   grow the copy back by what the library's lists stopped downloading (docs/features/games.md). The owner's own
 *   notes and game log are columns of the library's rows, which are kept.
 * - the earlier items found while a title is typed (`items`, `similar`): one answer per word typed, of no use later.
 */
export const NEVER_KEPT_UNDER: ReadonlyMap<string, ReadonlySet<string>> = new Map([['games', new Set(['texts', 'texts-ahead'])], ['items', new Set(['similar'])]])

export interface KeptQueryFacts {
  queryKey: readonly unknown[]
  status: string
  dataUpdatedAt: number
  /** `gcTime: 0` marks an answer its own hook wants gone at once (an undo plan, a move preview). */
  gcTime?: number
}

/**
 * Whether an answer of this kind can be in the device copy at all, whatever its state: not on a never-kept list,
 * not one its hook wants gone at once. A change to an answer that can't be changes nothing in the copy, so
 * persist.ts saves nothing for it (a game's texts on every opened game, a departure board every half minute).
 */
export function mayKeep(q: Pick<KeptQueryFacts, 'queryKey' | 'gcTime'>): boolean {
  if (q.gcTime === 0) return false
  const [root, part] = q.queryKey
  if (typeof root !== 'string' || NEVER_KEPT.has(root)) return false
  return !(typeof part === 'string' && NEVER_KEPT_UNDER.get(root)?.has(part))
}

/** Whether one answer goes into the device copy: a successful read, not on a never-kept list, read within the week. */
export function keepsQuery(q: KeptQueryFacts, now: number): boolean {
  if (q.status !== 'success') return false
  if (!mayKeep(q)) return false
  return q.dataUpdatedAt > 0 && now - q.dataUpdatedAt <= KEEP_MS
}

/** The film and series library's keys (qk.media.movies / qk.media.tv): a title's row can carry TMDB's stored answer. */
const LIBRARY_ROOTS: ReadonlySet<string> = new Set(['movies', 'tv'])

/** TMDB's whole answer (credits, providers, videos — tens of KB a title) narrowed to what the app reads of it. */
function narrowTmdb(row: unknown): unknown {
  if (!row || typeof row !== 'object' || !('metadata_json' in row)) return row
  const meta = (row as { metadata_json?: unknown }).metadata_json
  if (!meta || typeof meta !== 'object') return row
  const lang = (meta as { original_language?: unknown }).original_language
  return { ...row, metadata_json: typeof lang === 'string' ? { original_language: lang } : {} }
}

/**
 * What one kept answer holds on the device: the library's rows keep of `metadata_json` only the original language
 * (the one field the app reads, libraryModel) — the whole TMDB answer made the copy megabytes, written again after
 * every change. Since 23.12.2026 the reads themselves ask for no more than that (media/api/libraryColumns.ts); this
 * stays the copy's own guard. Anything else as it is.
 */
export function keptData(queryKey: readonly unknown[], data: unknown): unknown {
  const root = queryKey[0]
  if (typeof root !== 'string' || !LIBRARY_ROOTS.has(root) || !Array.isArray(data)) return data
  return data.map(row => {
    if (!row || typeof row !== 'object') return row
    const r = row as { movie?: unknown; tv_series?: unknown }
    return {
      ...narrowTmdb(row) as object,
      ...('movie' in r ? { movie: narrowTmdb(r.movie) } : {}),
      ...('tv_series' in r ? { tv_series: narrowTmdb(r.tv_series) } : {}),
    }
  })
}

/**
 * The big answers few pages ask for, kept packed (packedAnswers.ts): Health's raw points (qk.health.metricSeries /
 * metricBatch), thousands of rows each, and the Games library's lists, over a thousand games with every field. As rows
 * they cost every start, whichever page opens, and every save.
 */
const PACKED: ReadonlyMap<unknown, ReadonlySet<unknown>> = new Map([
  ['health', new Set(['metric-series', 'metric-batch'])],
  ['games', new Set(['all', 'library'])],
])
export function packsAnswer(queryKey: readonly unknown[]): boolean {
  return PACKED.get(queryKey[0])?.has(queryKey[1]) ?? false
}

export interface KeptCopyFacts {
  /** The app build that wrote the copy (kept for the record; a copy outlives an update — see persist.ts). */
  build: string
  /** The account the answers belong to. */
  userId: string
  savedAt: number
}

/**
 * Whether a kept copy may be shown: for the account signed in on this device now, within the week. Anything
 * else is deleted, never shown. The build is not asked: an update used to empty the copy, so every page was
 * slow once after every update (owner, 16.11.2026: "every page … takes around 1+ s"); an answer whose shape an
 * update changed is caught where it is drawn instead (persist.ts → keptAnswersRenderError).
 */
export function mayShowCopy(copy: Partial<KeptCopyFacts> | null | undefined, now: { userId: string | null; at: number }): boolean {
  if (!copy || !now.userId) return false
  if (typeof copy.userId !== 'string' || copy.userId !== now.userId) return false
  if (typeof copy.build !== 'string') return false
  if (typeof copy.savedAt !== 'number' || copy.savedAt > now.at || now.at - copy.savedAt > KEEP_MS) return false
  return true
}
