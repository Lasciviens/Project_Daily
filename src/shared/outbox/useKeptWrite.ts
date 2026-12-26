import { useMemo } from 'react'
import { useQueryClient, type QueryClient, type QueryKey, type UseMutationResult } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../hooks/useMutationWithFeedback'
import { toast } from '../../app/store'
import { takeBack } from '../query/instantWrites'
import { expect, sendOrKeep, takeTapBack, WAITING, type KeptWrite } from './door'
import type { Tap } from './rules'

type Said<A, V> = string | undefined | ((answer: A, v: V) => string | undefined)

// One tap is one call: its id and time are made on the tap, before anything waits, and every step uses the same.
const taps = new WeakMap<object, Tap>()
let last = 0
function tapOf(v: object): Tap {
  const have = taps.get(v)
  if (have) return have
  // Never the same moment twice: the order of the taps is read from it after a restart.
  last = Math.max(Date.now(), last + 1)
  const tap = { id: crypto.randomUUID(), at: new Date(last).toISOString() }
  taps.set(v, tap)
  return tap
}

interface Options<V extends object, A> {
  /** The answers its `show` changes (useMutationWithFeedback's `instant`). */
  root: QueryKey
  /** What the owner is told when the database answered; a hook that says it itself (an Undo toast) leaves it out. */
  success?: Said<A, V>
  /** What is said when it waits, with an Undo: "Milk added". The line over the page counts it either way; left out, that is all. */
  waiting?: (v: V) => string | undefined
  /** Only with an answer of the database. */
  onStored?: (answer: A, v: V) => void
  onRefused?: (v: V) => void
  logPayload?: boolean
}

/**
 * A tap that is never lost (outbox.ts): useMutationWithFeedback for a write that can wait on this device. It shows at once;
 * with a connection it ends like any other mutation, without one it ends as `WAITING` — done for the screen, sent later.
 */
export function useKeptWrite<V extends object, A>(write: KeptWrite<V, A>, { root, success, waiting, onStored, onRefused, logPayload }: Options<V, A>): UseMutationResult<A | typeof WAITING, Error, V> {
  const qc = useQueryClient()
  const m = useMutationWithFeedback<A | typeof WAITING, V>({
    action: write.name,
    // It must run without a connection too: that is when it writes the tap down.
    networkMode: 'always',
    logPayload,
    successMessage: (r, v) => (r === WAITING ? undefined : typeof success === 'function' ? success(r, v) : success),
    instant: { root, patch: (c: QueryClient, v: V) => write.show(c, v, tapOf(v)), ...(write.alone && { lane: (v: V) => tapOf(v).id }) },
    mutationFn: v => sendOrKeep(write, v, tapOf(v)),
    onSuccess: (r, v, before) => {
      if (r === WAITING) {
        const said = waiting?.(v)
        // Undo before it was ever sent: it goes from the device and from the screen, and nothing is asked of the server.
        if (said) {
          toast.undo(`${said} · sent later`, () => {
            void takeTapBack(tapOf(v).id).then(gone => (gone ? takeBack(before) : toast.info('It may be stored already — undo it once you are back online')))
          })
        }
        return
      }
      write.after?.(qc, r, v)
      onStored?.(r, v)
    },
    onError: (_e, v) => onRefused?.(v),
    // Without an answer there is nothing to read again; what waits is read once it is sent.
    invalidates: r => (r === WAITING ? [] : write.invalidates),
  })
  const { mutate, mutateAsync } = m
  // A copy for each call — the same object tapped twice is two taps — and the outbox knows of it from the tap on.
  return useMemo(() => {
    const made = (v: V) => { const copy = { ...v }; expect(write, copy, tapOf(copy)); return copy }
    return {
      ...m,
      mutate: (v: V, o?: Parameters<typeof mutate>[1]) => mutate(made(v), o),
      mutateAsync: (v: V, o?: Parameters<typeof mutateAsync>[1]) => mutateAsync(made(v), o),
    } as typeof m
  }, [m, mutate, mutateAsync, write])
}
