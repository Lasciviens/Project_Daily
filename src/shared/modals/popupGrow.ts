import { useContext, useLayoutEffect, useState, type RefObject } from 'react'
import { EntityRequestContext } from './popupTrail'
import type { EntityModalRequest } from './types'

// A popup grows out of the card or cover that opened it and shrinks back into
// it when it closes (THEME.md §7). This file is the part every page downloads:
// thin doors for the modal store and ModalShell. The work behind them
// (popupGrowEngine.ts, with its CSS) is not needed to draw a page, so ModalHost
// loads it once the open page has its data — until it is there, and wherever
// it says no, a popup opens and closes as it always did.

type Engine = typeof import('./popupGrowEngine')
let engine: Engine | null = null
let loading: Promise<void> | null = null

/** Loads the engine, once. Offline or a stale chunk: popups stay as they were. */
function load(): Promise<void> {
  loading ??= import('./popupGrowEngine').then(m => { engine = m }, () => {})
  return loading
}

/** For `useIdlePreload` (ModalHost): the engine comes at the first quiet moment after the page has drawn. */
export const POPUP_GROW_PARTS = [{ preload: load }] as const

/** The modal store calls this for every request it opens. */
export function notePopupOrigin(request: EntityModalRequest): void {
  if (engine) engine.noteOrigin(request)
  else void load() // a popup opened before the quiet moment: this one opens as before, the next can grow
}

/** The modal store closes an entity popup through this: `apply` takes it off the stack, now or as it shrinks back. */
export function closeWithShrink(request: EntityModalRequest, apply: () => void): void {
  if (engine) engine.closeWithShrink(request, apply)
  else apply()
}

/**
 * ModalShell's side. `grows`: this popup grows out of its origin, so its own
 * enter transition stays off (never both). Decided once, when it mounts, and
 * only for a popup the host renders — one that unmounts on close and so has no
 * leave transition to lose. `dragged()` marks a close by dragging the sheet down.
 */
export function usePopupGrow(hostRendered: boolean, root: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>) {
  const request = useContext(EntityRequestContext)
  const [grows] = useState(() => !!engine && hostRendered && request != null && engine.willGrow(request))
  useLayoutEffect(() => {
    if (engine && hostRendered && request) engine.mounted(request, root.current, panel.current, grows)
  }, [request, hostRendered, grows, root, panel])
  const dragged = () => { if (request) engine?.dragged(request) }
  return { grows, dragged }
}
