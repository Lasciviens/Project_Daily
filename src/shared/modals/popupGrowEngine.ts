import { flushSync } from 'react-dom'
import { POPUP_GROW_NAME, POPUP_ORIGIN_ATTR, mayGrow, mayShrink, pressOpens, takesPlace } from './popupGrowRules'
import type { EntityModalRequest } from './types'
import './popupGrow.css'

// The work behind "a popup grows out of the card that opened it" (THEME.md §7).
// Loaded by popupGrow.ts once the open page has its data, never with the first download:
//   1. a card or cover says it is an origin: data-popup-origin="" (popupGrowRules.ts);
//   2. noteOrigin: the modal store tells it every request it opens, and it keeps
//      the origin of the press that opened it;
//   3. mounted: ModalShell hands over its panel, and the browser morphs the
//      origin into it with one view transition; closeWithShrink morphs it back.
// Where the browser has no View Transitions, under Reduce Motion, or when the
// origin has left the screen, the popup opens and closes as it always did.

interface GrowRecord {
  origin: HTMLElement
  /** When the origin was pressed (performance.now). */
  at: number
  phase: 'waiting' | 'open' | 'closing'
  /** The popup's panel, once a ModalShell has mounted for the request. */
  panel: HTMLElement | null
  /** Closed by dragging the sheet down: it never shrinks back. */
  dragged: boolean
}

const records = new WeakMap<EntityModalRequest, GrowRecord>()

// The last click (a tap, a mouse click, or Enter / Space on a control): the
// press an open() in the same moment belongs to.
let press: { target: Element; at: number } | null = null
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    press = e.target instanceof Element ? { target: e.target, at: performance.now() } : null
  }, true)
}

const ORIGIN = `[${POPUP_ORIGIN_ATTR}]`

/** The origin the press was on, or the one inside the pressed control (a cover inside its button). */
function originOf(target: Element): HTMLElement | null {
  const el = target.closest(ORIGIN) ?? target.closest('button, a, [role="button"]')?.querySelector(ORIGIN)
  return el instanceof HTMLElement ? el : null
}

/** The modal store tells it every request it opens. */
export function noteOrigin(request: EntityModalRequest): void {
  if (!press || !pressOpens(request.kind, performance.now() - press.at)) return
  const origin = originOf(press.target)
  if (origin) records.set(request, { origin, at: press.at, phase: 'waiting', panel: null, dragged: false })
}

function facts(origin: HTMLElement) {
  const r = origin.isConnected ? origin.getBoundingClientRect() : null
  return {
    api: typeof document.startViewTransition === 'function',
    motion: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    visible: document.visibilityState === 'visible',
    origin: r && { left: r.left, top: r.top, width: r.width, height: r.height },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  }
}

// popupGrow.css reads html[data-popup-grow] while a grow or shrink runs. A newer
// transition takes the attribute over; only the newest one removes it.
let running: object | null = null
function during(mode: 'open' | 'close'): () => void {
  const token = {}
  running = token
  document.documentElement.dataset.popupGrow = mode
  return () => {
    if (running !== token) return
    running = null
    delete document.documentElement.dataset.popupGrow
  }
}

function grow(rec: GrowRecord, root: HTMLElement | null, panel: HTMLElement | null): void {
  if (rec.phase !== 'waiting') return
  rec.phase = 'open'
  const { origin } = rec
  if (!root || !panel || !mayGrow({ ...facts(origin), hostRendered: true, ageMs: performance.now() - rec.at })) return
  // The popup is in the page but not drawn yet: it stays see-through for the
  // "before" picture (still focusable), and the transition's own step shows it.
  root.style.opacity = '0'
  origin.style.viewTransitionName = POPUP_GROW_NAME
  const done = during('open')
  const show = () => {
    root.style.removeProperty('opacity')
    origin.style.removeProperty('view-transition-name')
  }
  try {
    const transition = document.startViewTransition(() => {
      show()
      panel.style.viewTransitionName = POPUP_GROW_NAME
    })
    transition.ready.catch(() => {}) // skipped (a newer transition, a hidden tab): the popup is simply there
    void transition.finished.finally(() => {
      panel.style.removeProperty('view-transition-name')
      done()
    })
  } catch {
    // The browser refused to start one: the popup must never stay see-through.
    show()
    done()
  }
}

/** The Back that is closing the popup was already animated by the browser (the iPhone's edge swipe). */
function backAnimatedByBrowser(): boolean {
  const e = window.event as (Event & { hasUAVisualTransition?: boolean }) | undefined
  return e?.type === 'popstate' && e.hasUAVisualTransition === true
}

/**
 * Closes an entity popup: `apply` takes it off the stack. When the popup grew
 * out of an origin that is still on screen, the browser morphs the panel back
 * into it; otherwise `apply` runs at once, as before.
 */
export function closeWithShrink(request: EntityModalRequest, apply: () => void): void {
  const rec = records.get(request)
  if (!rec || rec.phase === 'closing') { apply(); return }
  const { origin, panel } = rec
  if (!panel || !mayShrink({ ...facts(origin), panelOnPage: panel.isConnected, dragged: rec.dragged, browserAnimated: backAnimatedByBrowser() })) {
    records.delete(request)
    apply()
    return
  }
  rec.phase = 'closing'
  panel.style.viewTransitionName = POPUP_GROW_NAME
  const done = during('close')
  const transition = document.startViewTransition(() => {
    flushSync(apply)
    if (origin.isConnected) origin.style.viewTransitionName = POPUP_GROW_NAME
  })
  transition.ready.catch(() => {})
  void transition.finished.finally(() => {
    origin.style.removeProperty('view-transition-name')
    records.delete(request)
    done()
  })
}

/** Will this request's popup grow out of its origin? Asked as ModalShell first renders; it changes nothing. */
export function willGrow(request: EntityModalRequest): boolean {
  const rec = records.get(request)
  return rec?.phase === 'waiting' && mayGrow({ ...facts(rec.origin), hostRendered: true, ageMs: performance.now() - rec.at })
}

// popupGrow.css holds a panel and backdrop that carry this in their open state, with no transition.
const SETTLED = 'data-popup-settled'

/**
 * The shell that takes the place of the popup's first one (many popups show a
 * loading shell, then the real one) is simply there, where the first stood:
 * its own enter transition would be a second animation on top of the grow.
 * Marked before its first paint, until Headless UI has finished that enter.
 */
function settleInPlace(root: HTMLElement | null, panel: HTMLElement): void {
  const backdrop = root?.firstElementChild
  const parts = backdrop instanceof HTMLElement && !backdrop.contains(panel) ? [panel, backdrop] : [panel]
  for (const el of parts) el.setAttribute(SETTLED, '')
  let frames = 0
  const check = () => {
    const entering = parts.some(el => el.hasAttribute('data-closed') || el.hasAttribute('data-enter'))
    if (entering && ++frames < 60) { requestAnimationFrame(check); return }
    for (const el of parts) el.removeAttribute(SETTLED)
  }
  requestAnimationFrame(check)
}

/**
 * A ModalShell of the request is on the page (before its first paint). The
 * first one grows (with `grows`). Its panel is the one a close shrinks — or
 * the panel of the shell that took its place, which settles in without an
 * enter of its own.
 */
export function mounted(request: EntityModalRequest, root: HTMLElement | null, panel: HTMLElement | null, grows: boolean): void {
  const rec = records.get(request)
  if (!rec) return
  const opened = rec.phase !== 'waiting'
  if (panel && takesPlace({ opened, hadPanel: rec.panel != null, oldPanelOnPage: !!rec.panel?.isConnected })) settleInPlace(root, panel)
  if (panel && !rec.panel?.isConnected) rec.panel = panel
  if (opened) return
  if (grows) grow(rec, root, panel)
  else rec.phase = 'open' // it opened the usual way: a later shell of this popup never grows out of the card
}

/** The popup is being closed by dragging its sheet down: it will not shrink back. */
export function dragged(request: EntityModalRequest): void {
  const rec = records.get(request)
  if (rec) rec.dragged = true
}
