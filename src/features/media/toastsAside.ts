import { useToastStore, type Toast, type ToastAction } from '../../app/store'

const BUTTONS_MS = 10_000

/**
 * A question whose words must be read first. On a phone a message stands over every popup (THEME §10: its Undo works
 * there), and so over the text of a low sheet; the ones on screen step aside while it is open and come back after it, each
 * with its buttons and its time again. One that still counts (a run) stays.
 */
export async function toastsAside<T>(ask: () => Promise<T>): Promise<T> {
  const store = useToastStore.getState(), aside = store.toasts.filter(t => t.type !== 'loading')
  for (const t of aside) store.dismiss(t.id)
  try { return await ask() } finally { aside.forEach(back) }
}

function back(t: Toast) {
  const { show, dismiss } = useToastStore.getState()
  // Its own button closes the message it knew; this is a new one.
  const closing = (a: ToastAction | undefined) => a && { ...a, onClick: () => { a.onClick(); dismiss(id) } }
  const id = show(t.message, t.type, t.action ? BUTTONS_MS : undefined, closing(t.action), closing(t.extra))
}
