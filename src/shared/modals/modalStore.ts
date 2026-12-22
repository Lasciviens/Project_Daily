import { create } from 'zustand'
import { closeWithShrink, notePopupOrigin } from './popupGrow'
import type { EntityModalRequest } from './types'

export interface ModalEntry { key: number; request: EntityModalRequest }

interface ModalStore {
  stack: ModalEntry[]
  open: (request: EntityModalRequest) => number
  /** Closes one entry (default: the top one). */
  close: (key?: number) => void
  closeAll: () => void
}

let seq = 0

// A confirm closed from outside (a route change closes the whole stack) answers
// "no", so the flow awaiting it ends. One already answered keeps its answer.
function answerRemoved(before: ModalEntry[], after: ModalEntry[]) {
  for (const e of before) if (e.request.kind === 'confirm' && !after.includes(e)) e.request.resolve(false)
}

// Bottom-to-top stack of open entity modals. An entry mounts once and unmounts
// on close (never toggles `open` on a live instance) — useHistoryDismiss keys
// its Back entry on that lifecycle.
export const useModalStore = create<ModalStore>((set, get) => ({
  stack: [],
  open: (request) => {
    const key = ++seq
    // A popup opened by pressing a card or cover grows out of it (popupGrow.ts).
    notePopupOrigin(request)
    set(s => ({ stack: [...s.stack, { key, request }] }))
    return key
  },
  close: (key) => {
    const stack = get().stack
    const entry = key == null ? stack[stack.length - 1] : stack.find(e => e.key === key)
    if (!entry) return
    // Read the stack again when it runs: a shrinking popup leaves a frame later,
    // and another popup may have opened or closed by then.
    closeWithShrink(entry.request, () => {
      const before = get().stack
      const after = before.filter(e => e !== entry)
      set({ stack: after })
      answerRemoved(before, after)
    })
  },
  closeAll: () => {
    const before = get().stack
    set({ stack: [] })
    answerRemoved(before, [])
  },
}))
