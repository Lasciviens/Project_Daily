import { useMutation, useQueryClient, type QueryClient, type QueryKey, type UseMutationOptions, type UseMutationResult } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { logError } from '../utils/logError'
import { invalidate, type InvalidationGroup } from '../query/invalidate'
import { dueNow, inOrder, showTap, takeBack } from '../query/instantWrites'
import { afterWaiting } from '../outbox/door'
import { lookNow } from '../net/dbBreak'

// THE mutation primitive (THEME.md §10). Every failure is GUARANTEED to be
// toasted and logged to app_error_logs — forgetting an onError no longer means
// silence, it means the default one. Beyond that, the primitive owns the rest
// of the feedback so call sites never hand-write toast blocks:
//
// - `action`          snake_case logError context ("delete_task"). Required.
// - `successMessage`  the result the user is told when the write succeeds
//                     ("Task saved"). Every user action reports its result
//                     (owner, 13.10.2026), so a hook gives either this or
//   `silent`          the reason it says nothing itself: the write is
//                     automatic (a sync, a debounce), or its caller reports
//                     the result (the delete flow, withProgress). A message
//                     resolving to undefined stays silent for that call.
// - `loadingMessage`  opt-in "Saving…" toast for slow writes, dismissed when
//                     the request settles (kept out of onMutate's context, so
//                     optimistic hooks keep their snapshot there).
// - `invalidates`     groups / keys refreshed after the mutation settles,
//                     success or failure (an optimistic write rolled back
//                     still needs the server truth).
// - `refresh`         'background' (default): the refresh runs on its own and
//                     the mutation resolves as soon as the write answers — the
//                     write's own result decides success, not a re-read.
//                     Before, every save also waited for every list under its
//                     groups to download again (the Google Calendar list
//                     included), which is what kept the UI waiting. 'wait'
//                     only for a flow that reads the refreshed cache right
//                     after (two clicks must see the first one's row).
// - `instant`         the result shows on the tap (THEME §7 "Answer the tap at once"): `patch` writes it into the
//                     cached answers under `root` before the request goes out. It fails → they go back and the
//                     error toast says why. Taps in a row all count: while another of the same action is on its
//                     way (any that shows under the same root) nothing is read again, one that fails takes only
//                     itself back, and the last one to land reads the truth. Taps on one thing (`variables.id`; without one, the whole action) are sent
//                     in order (`lane` names it otherwise): the last is what is stored. onSuccess gets the answers from before the tap. Not with
//                     an onMutate of its own.
// - `logPayload`      false: the input never reaches app_error_logs. Set it
//                     when the input IS a secret (a pasted token, an OAuth
//                     code) — the AI can read that table (security audit).
// A caller's own onSuccess/onError/onSettled still runs after these.
//
// Callers must NOT wrap mutateAsync in their own toast.error — that
// double-toasts. Use try/catch only to stop a multi-step flow: `catch { return }`.
type Target = InvalidationGroup | QueryKey
type Resolve<T, A extends unknown[]> = T | ((...args: A) => T)

type ResultFeedback<TData, TVariables> =
  | { successMessage: Resolve<string | undefined, [TData, TVariables]>; silent?: never }
  | { silent: string; successMessage?: never }

type FeedbackMutationOptions<TData, TVariables, TContext> =
  UseMutationOptions<TData, Error, TVariables, TContext> & ResultFeedback<TData, TVariables> & {
    action: string
    loadingMessage?: Resolve<string | undefined, [TVariables]>
    errorFallback?: string
    invalidates?: Resolve<readonly Target[], [TData | undefined, TVariables]>
    refresh?: 'background' | 'wait'
    logPayload?: boolean
  } & ({ instant?: undefined } | { instant: { root: QueryKey; patch: (qc: QueryClient, variables: TVariables) => void; lane?: (variables: TVariables) => string }; onMutate?: undefined })

/** The one thing a write is about, when its input names one. */
const idOf = (v: unknown) => { const id = (v as { id?: unknown } | null | undefined)?.id; return typeof id === 'string' || typeof id === 'number' ? id : '' }

const resolve = <T, A extends unknown[]>(v: Resolve<T, A> | undefined, ...args: A) =>
  (typeof v === 'function' ? (v as (...a: A) => T)(...args) : v)

export function useMutationWithFeedback<TData, TVariables = void, TContext = unknown>({
  action,
  successMessage,
  loadingMessage,
  errorFallback,
  invalidates,
  refresh = 'background',
  logPayload = true,
  instant,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- a type-level contract only, kept out of useMutation's options
  silent: _silent,
  mutationFn,
  onSuccess,
  onError,
  onSettled,
  ...rest
}: FeedbackMutationOptions<TData, TVariables, TContext>): UseMutationResult<TData, Error, TVariables, TContext> {
  const qc = useQueryClient()
  return useMutation<TData, Error, TVariables, TContext>({
    ...rest,
    ...(instant && {
      mutationKey: [action],
      meta: { instant: instant.root[0] },
      onMutate: async (variables: TVariables) => await showTap(qc, instant.root, () => instant.patch(qc, variables)) as TContext,
    }),
    mutationFn: mutationFn && (async (variables, ctx) => {
      // What was tapped before and still waits on this device goes first (shared/outbox): this write may be about one of them —
      // a delete of a line that is not stored yet would find nothing, and the line would come after it.
      if (rest.networkMode !== 'always') await afterWaiting()
      // While the database gets its break (net/dbBreak) a save that reads first may ask at once.
      lookNow()
      const label = resolve(loadingMessage, variables)
      const tid = label ? toast.loading(label) : undefined
      try {
        return await (instant ? inOrder(`${action}:${instant.lane?.(variables) ?? idOf(variables)}`, () => mutationFn(variables, ctx)) : mutationFn(variables, ctx))
      } finally {
        if (tid !== undefined) toast.dismiss(tid)
      }
    }),
    onSuccess: (data, variables, onMutateResult, context) => {
      const msg = resolve(successMessage, data, variables)
      if (msg) toast.success(msg)
      return onSuccess?.(data, variables, onMutateResult, context)
    },
    onError: (err, variables, onMutateResult, context) => {
      const msg = (err as Error)?.message || errorFallback || 'Something went wrong'
      toast.error(msg)
      logError(`${action}: ${msg}`, logPayload ? { action, payload: variables } : { action })
      if (instant) takeBack(onMutateResult)
      return onError?.(err, variables, onMutateResult, context)
    },
    onSettled: async (data, error, variables, onMutateResult, context) => {
      const changed = resolve(invalidates, data, variables) ?? []
      const targets = instant ? dueNow(qc, instant.root, changed) : changed
      if (targets.length) {
        const refreshed = invalidate(qc, ...targets)
        if (refresh === 'wait') await refreshed
        else void refreshed.catch(() => undefined)
      }
      return onSettled?.(data, error, variables, onMutateResult, context)
    },
  })
}

/**
 * Per-call loading/success copy around a mutateAsync whose hook already
 * toasts + logs errors. Resolves undefined on failure (never re-toasts).
 */
export async function withProgress<T>(run: () => Promise<T>, msg: { loading: string; success?: string }): Promise<T | undefined> {
  const tid = toast.loading(msg.loading)
  try {
    const result = await run()
    toast.dismiss(tid)
    if (msg.success) toast.success(msg.success)
    return result
  } catch {
    toast.dismiss(tid)
    return undefined
  }
}
