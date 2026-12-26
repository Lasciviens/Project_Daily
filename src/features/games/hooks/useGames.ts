import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { confirmDelete } from '../../../shared/modals'
import { unpackUnder } from '../../../shared/query/packedAnswers'
import { qk } from '../../../shared/query/keys'
import {
  fetchGameDetail,
  createGame, updateGame, reorderQueue, addToQueue, removeFromQueue,
  addPlatform, updatePlatform, setPrimaryVariant, setPlayStatus,
} from '../api/gamesApi'
import { QUEUE_QK, STATS_QK } from './useGameLibrary'
import { nextQueuePosition, patchGameData, statusPatch } from '../api/gameCachePatch'
import { textsOf, textsPatch } from '../api/gameColumns'
import { TEXTS_QK, aheadTexts, forgetAhead, gameTextsQuery, hasAnyText, openedTexts, type TextsRow } from './gameTexts'
import type { Game, GamePatch, GameTexts, CreateGameInput, GamePlatformInput, PlayStatus } from '../types'

// The library's lists and the small reads other pages show live in useGameLibrary.ts, so Home, Daily, the Diary and
// the plan popup don't download this file; the Games page imports them from here as before.
export {
  LIBRARY_STALE_MS, allGamesQuery, libraryGamesQuery, useAllGames, useLibraryGames, useLibraryEntry,
  useGameStats, usePlayQueue, useLastPlayed, lastPlayedQuery,
} from './useGameLibrary'


// Every mutation below reaches the WHOLE 'games' namespace rather than one
// narrow key — the same reasoning this app applies to schedule mutations
// (.claude/rules/planning.md: "never give a view its own private query key"). One-row edits
// (status, rating, queue) patch every cached read optimistically and mark the
// big lists stale without refetching them (settleRowEdit); create, delete and
// platform changes still refetch everything.

/** Everything under ['games'] now — the explicit "Refresh library". */
export function useRefreshGames() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['games'] })
}

export function useGameDetail(id: string | null, opts?: { refetchOnMount?: boolean | 'always' }) {
  return useQuery({
    queryKey: ['games', 'detail', id], queryFn: () => fetchGameDetail(id!), enabled: !!id, staleTime: 60_000,
    ...(opts?.refetchOnMount !== undefined && { refetchOnMount: opts.refetchOnMount }),
  })
}

const NO_TEXTS: GameTexts = Object.freeze(textsOf(null))

/** What a screen knows of an opened game's long texts. */
export interface OpenedTexts {
  /** The words (all null until they are read — see `ready`). */
  texts: GameTexts
  /** The words are here, or the list row already says the game has none. */
  ready: boolean
  /** A read failed and there is nothing to show from an earlier one (it may still be trying again). */
  failed: boolean
  /** Reads the words again (after `failed`). */
  retry: () => void
}

/**
 * The long texts of an opened game (description, storyline): the lists hold only their first character
 * (types.ts → TextStart), so the words are one small read per game, kept for the session. The row decides first:
 * one whose starts are both empty has no long text — that is the answer at once, nothing is asked, and nothing an
 * earlier read left in the cache is shown (a scrape undone, a text cleared elsewhere). The read is usually
 * answered before it is needed — started by the press on the card, or found among the texts read ahead for the
 * games on screen (gameTexts.ts) — so the words are there with the rest of the detail. `game` is the list row
 * (null: nothing open).
 */
export function useGameTexts(game: TextsRow | null): OpenedTexts {
  const qc = useQueryClient()
  const id = game?.id ?? null
  const has = !!game && hasAnyText(game)
  const q = useQuery({
    ...gameTextsQuery(id ?? ''),
    enabled: has,
    // What was read ahead for this row is the read's first answer (and its age: an old one is read again).
    initialData: () => (game && has ? aheadTexts(qc, game)?.texts : undefined),
    initialDataUpdatedAt: () => (game && has ? aheadTexts(qc, game)?.at : undefined),
  })
  const { data, isError, failureCount, refetch } = q
  return useMemo(() => ({ ...openedTexts({ has, data, isError, failureCount }), retry: () => { void refetch() } }), [data, isError, failureCount, has, refetch])
}

type QC = ReturnType<typeof useQueryClient>
type Snapshot = [readonly unknown[], unknown][]
/** What an optimistic edit needs to undo itself, and the reads it interrupted. */
interface EditCtx { snapshot: Snapshot; interrupted: string[]; /** An answer the edit wrote where there was none: taken out again if the save fails. */ seeded?: readonly unknown[] | null }

function invalidateAllGames(qc: QC) {
  qc.invalidateQueries({ queryKey: ['games'] })
}

/**
 * Patch one row in every cached games read (optimistic), returning what to
 * restore on failure. In-flight reads are cancelled first so a slow refetch
 * cannot land the old value over the patch.
 */
async function beginEdit(qc: QC, apply: () => readonly unknown[] | null | void): Promise<EditCtx> {
  // Reads cancelled here are re-run when the edit settles — a cancelled
  // first load must never be left stuck without data.
  const interrupted = qc.getQueryCache().findAll({ queryKey: ['games'], fetchStatus: 'fetching' }).map(q => q.queryHash)
  // The library's lists may still be packed (an edit made on Home or Daily): they take the change too.
  unpackUnder(qc, 'games')
  await qc.cancelQueries({ queryKey: ['games'] })
  const snapshot = qc.getQueriesData({ queryKey: ['games'] })
  const seeded = apply() ?? null
  return { snapshot, interrupted, seeded }
}

function patchGameCaches(qc: QC, id: string, patch: object): Promise<EditCtx> {
  return beginEdit(qc, () => {
    const seeded = patchTexts(qc, id, patch)
    qc.setQueriesData({ queryKey: ['games'] }, d => patchGameData(d, id, patch))
    return seeded
  })
}

/**
 * A long text edited (a description or a storyline, in the record's edit form): the opened game's texts get it
 * too — the lists hold only a text's start. On a game not opened yet whose texts are known all the same — its row
 * says it has none, or they were read ahead — the answer is written here (those texts plus the edit) before the
 * row's start changes: otherwise the first read of the texts would race the save and could show the text from
 * before it. Returns the key it wrote for the first time. (Notes and the game log are a list row's own columns.)
 */
function patchTexts(qc: QC, id: string, patch: object): readonly unknown[] | null {
  const edit = textsPatch(patch)
  if (!edit) return null
  const key = [...TEXTS_QK, id]
  const row = cachedRow(qc, id)
  // What was read ahead for the game is from before this edit: used once here at most, then dropped.
  const ahead = row ? aheadTexts(qc, row)?.texts : undefined
  forgetAhead(qc, id)
  const known = qc.getQueryData<GameTexts>(key)
  if (known) { qc.setQueryData<GameTexts>(key, { ...known, ...edit }); return null }
  if (!row) return null
  // Not opened yet, but its texts are known: read ahead for this row, or none at all.
  const before = ahead ?? (hasAnyText(row) ? null : NO_TEXTS)
  if (!before) return null
  qc.setQueryData<GameTexts>(key, { ...before, ...edit })
  return key
}

function restore(qc: QC, ctx: EditCtx | undefined) {
  for (const [key, data] of ctx?.snapshot ?? []) qc.setQueryData(key, data)
  if (ctx?.seeded) qc.removeQueries({ queryKey: ctx.seeded, exact: true })
}

/**
 * After a one-row edit: the big list reads are only marked stale (the patch
 * already shows the change — no multi-megabyte refetch per tap; they refresh
 * on the next focus or visit), while the small reads that derive from many
 * rows — queue, stats, the open detail — refetch now.
 */
function settleRowEdit(qc: QC, ctx: EditCtx | undefined) {
  qc.invalidateQueries({ queryKey: ['games'], refetchType: 'none' })
  qc.invalidateQueries({ queryKey: QUEUE_QK })
  qc.invalidateQueries({ queryKey: STATS_QK })
  qc.invalidateQueries({ queryKey: ['games', 'detail'] })
  qc.invalidateQueries({ queryKey: TEXTS_QK })
  qc.invalidateQueries({ queryKey: qk.goals.all })
  const interrupted = new Set(ctx?.interrupted ?? [])
  if (interrupted.size) qc.refetchQueries({ predicate: q => interrupted.has(q.queryHash) })
}

/** The cached row, from whichever read holds it (for the status rule's current dates). */
function cachedRow(qc: QC, id: string): Game | undefined {
  for (const [, d] of qc.getQueriesData<unknown>({ queryKey: ['games'] })) {
    const rows = Array.isArray(d) ? d : null
    const hit = rows?.find(r => (r as Game)?.id === id)
    if (hit) return hit as Game
  }
  return undefined
}

export function useCreateGame() {
  const qc = useQueryClient()
  return useMutationWithFeedback<Game, CreateGameInput>({
    action: 'create_game',
    successMessage: g => `${g.title} added`,
    mutationFn: createGame,
    onSuccess: () => invalidateAllGames(qc),
  })
}

/**
 * A one-row edit (rating, notes, flags, …), shown at once in every cached
 * read. `scopeId` (e.g. `game-<id>`) runs a game's writes one at a time, so
 * rapid taps land in the order they were made.
 */
/** What a one-row edit tells you. */
function gameEditMessage(patch: GamePatch): string {
  const keys = Object.keys(patch)
  if (keys.length === 1) {
    if ('rating' in patch) return patch.rating == null ? 'Rating cleared' : 'Rating saved'
    if ('play_notes' in patch) return 'Notes saved'
    if ('needs_review' in patch) return patch.needs_review ? 'Marked for review' : 'Review mark removed'
    if ('is_iconic' in patch || 'is_coop' in patch) return 'Saved'
  }
  return 'Game saved'
}

export function useUpdateGame(scopeId?: string) {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, { id: string; patch: GamePatch }, EditCtx>({
    action: 'update_game',
    successMessage: (_d, v) => gameEditMessage(v.patch),
    ...(scopeId && { scope: { id: scopeId } }),
    mutationFn: ({ id, patch }) => updateGame(id, patch),
    onMutate: ({ id, patch }) => patchGameCaches(qc, id, patch),
    onError: (_e, _v, ctx) => restore(qc, ctx),
    onSettled: (_d, _e, _v, ctx) => settleRowEdit(qc, ctx),
  })
}

export function useSetPlayStatus(scopeId?: string) {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, { id: string; status: PlayStatus }, EditCtx>({
    action: 'set_play_status',
    ...(scopeId && { scope: { id: scopeId } }),
    successMessage: (_d, v) => `Marked as ${v.status}`,
    mutationFn: ({ id, status }) => setPlayStatus(id, status),
    // The same dates the server stamps (statusPatch), so an auto-promoted
    // Playing that is confirmed leaves the "undecided" group immediately.
    onMutate: ({ id, status }) => patchGameCaches(qc, id, statusPatch(cachedRow(qc, id) ?? null, status, new Date().toISOString())),
    onError: (_e, _v, ctx) => restore(qc, ctx),
    onSettled: (_d, _e, _v, ctx) => settleRowEdit(qc, ctx),
  })
}

/**
 * Deletes a game with Undo (its platforms come back too). The screens ask
 * with their own dialog (Hide instead / Delete anyway), so the flow does not
 * ask again. ScreenScraper's history of the game can't be written back from
 * here — Undo says so.
 */
export function useDeleteGame() {
  return useRowsDelete({
    table: 'games', action: 'delete_game', invalidates: [['games']],
    names: {
      scrape_decisions: 'its ScreenScraper history',
      game_scrape_records: 'its ScreenScraper record',
      esde_play_baseline: 'its last ES-DE sync figures (the next sync starts fresh)',
    },
  })
}

export function useReorderQueue({ report = true }: { report?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, { id: string; play_order: number }[], EditCtx>({
    action: 'reorder_play_queue',
    successMessage: () => (report ? 'Queue order saved' : undefined),
    mutationFn: reorderQueue,
    // Every cached read gets the new positions at once (the Library, the
    // provider libraries and the queue all read play_order), then only the
    // small reads refetch — a drag no longer reloads the whole library.
    onMutate: (updates) => beginEdit(qc, () => {
      for (const u of updates) qc.setQueriesData({ queryKey: ['games'] }, d => patchGameData(d, u.id, { play_order: u.play_order }))
    }),
    onError: (_e, _v, ctx) => restore(qc, ctx),
    onSettled: (_d, _e, _v, ctx) => settleRowEdit(qc, ctx),
  })
}

export function useAddToQueue() {
  const qc = useQueryClient()
  return useMutationWithFeedback<number, string, EditCtx>({
    action: 'add_to_play_queue',
    successMessage: (_d, id) => `${cachedRow(qc, id)?.title ?? 'Game'} added to the queue`,
    mutationFn: addToQueue,
    onMutate: (id) => {
      const next = nextQueuePosition(qc.getQueriesData({ queryKey: ['games'] }).map(([, d]) => d))
      return patchGameCaches(qc, id, { play_order: next })
    },
    // The server's own position (it read the real maximum), over the guess.
    onSuccess: (order, id) => { qc.setQueriesData({ queryKey: ['games'] }, d => patchGameData(d, id, { play_order: order })) },
    onError: (_e, _v, ctx) => restore(qc, ctx),
    onSettled: (_d, _e, _v, ctx) => settleRowEdit(qc, ctx),
  })
}

/** One write for however many; every cached row is patched at once. */
function useRemoveFromQueue() {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, string[], EditCtx>({
    action: 'remove_from_play_queue',
    silent: 'the delete flow reports the result',
    mutationFn: removeFromQueue,
    onMutate: (ids) => beginEdit(qc, () => {
      for (const id of ids) qc.setQueriesData({ queryKey: ['games'] }, d => patchGameData(d, id, { play_order: null }))
    }),
    onError: (_e, _v, ctx) => restore(qc, ctx),
    onSettled: (_d, _e, _v, ctx) => settleRowEdit(qc, ctx),
  })
}

/** Takes games out of the Play Queue, the same from its rows, "Remove N finished" and the game's popup: asks, then Undo puts each back in its place. */
export function useTakeOffQueue() {
  const { mutateAsync: remove, isPending } = useRemoveFromQueue()
  const { mutateAsync: putBack } = useReorderQueue({ report: false })
  const run = useCallback((games: readonly Pick<Game, 'id' | 'play_order'>[], q: { title: string; done: string }) => {
    const places = games.flatMap(g => (g.play_order == null ? [] : [{ id: g.id, play_order: g.play_order }]))
    return confirmDelete({
      title: q.title, message: places.length === 1 ? 'The game itself stays in your library.' : 'The games themselves stay in your library.', confirmLabel: 'Remove',
      remove: async () => { await remove(places.map(p => p.id)); return places },
      restore: async () => { await putBack(places) },
      done: q.done, restored: 'Back in the queue',
    })
  }, [remove, putBack])
  return { run, busy: isPending }
}

export function useAddPlatform() {
  const qc = useQueryClient()
  return useMutationWithFeedback<unknown, { gameId: string; input: GamePlatformInput }>({
    action: 'add_game_platform',
    successMessage: 'Platform added',
    mutationFn: ({ gameId, input }) => addPlatform(gameId, input),
    onSuccess: () => invalidateAllGames(qc),
  })
}

export function useUpdatePlatform() {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, { id: string; patch: Partial<GamePlatformInput> }>({
    action: 'update_game_platform',
    successMessage: 'Platform saved',
    mutationFn: ({ id, patch }) => updatePlatform(id, patch),
    onSuccess: () => invalidateAllGames(qc),
  })
}

/** Removes a platform from a game with Undo (the screen's own dialog asks first). */
export function useDeletePlatform() {
  return useRowsDelete({
    table: 'game_platforms', action: 'delete_game_platform', invalidates: [['games']],
    // Service-only bookkeeping (migration 240): Undo can't write it back; the next ES-DE sync restarts it.
    names: { esde_play_baseline: 'its last ES-DE sync figures (the next sync starts fresh)' },
  })
}

export function useSetPrimaryVariant() {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, { gameId: string; platformId: string }>({
    action: 'set_primary_variant',
    successMessage: 'Main platform saved',
    mutationFn: ({ gameId, platformId }) => setPrimaryVariant(gameId, platformId),
    onSuccess: () => invalidateAllGames(qc),
  })
}
