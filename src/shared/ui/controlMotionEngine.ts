export { watchArrival } from './arrivedMemory'
import { closeUp, isLeaving, openUp, wrapGap } from './listMotionEngine'
import { LIST_EASE } from './listMotionRules'
import {
  GLASS_EASE, GLASS_LAND_MS, GLASS_LEAD_MS, GLASS_TRAIL_MS, PANEL_IN_MS, PANEL_OPEN, PANEL_OUT_MS, ROLL_MS, SECTION_MS, POP_MS, SLIDE_EASE, SLIDE_MS, STEP_MS, STEP_PX, TAB_FADE_MS, dragged, panelFolded, rollCells, rollsUp, slideOf, stepOf,
} from './controlMotionRules'

// The shared controls in motion (THEME §7 "Shared controls"), for the whole app at once: tabs slide, sections open, menus
// unfold, numbers roll. Loaded once the page has drawn (controlMotion.ts); no part of the first download. No screen calls
// it: it goes by what the controls already say about themselves — aria-selected / aria-pressed on a tab, aria-expanded on a
// heading, Headless UI's data-anchor on a panel. Without it, offline or under Reduce Motion everything changes as before.

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isEl = (n: Node | null): n is HTMLElement => n instanceof HTMLElement

// ── Tabs: the highlight is the tab's ::before (index.css), so it can stand where the last one was and travel ─────────

let tapped: { el: Element | null; at: number } = { el: null, at: 0 }
/** What wears the glass pill: a switch's segment, a page's or card's own tab, the phone's tab bar. */
const GLASS = '.seg-btn, .tab-track > .pill-tab, .tabbar-item'
const TAB = `.slide-tab, ${GLASS}`
const ON = '[aria-selected="true"], [aria-pressed="true"], [aria-checked="true"], [aria-current="page"]'
const rowOf = (tab: Element) => tab.closest('[role="tablist"], [role="radiogroup"], [role="group"], .seg') ?? tab.parentElement

function slideTabs(records: readonly MutationRecord[]): void {
  const rows = new Map<Element, Map<HTMLElement, { el: HTMLElement; on: boolean; wasOn: boolean }>>()
  for (const r of records) {
    const el = r.target
    if (!isEl(el)) continue
    // Only the one that was just tapped: a heart that is filled because its read has landed stands still.
    if (el === tapped.el && performance.now() - tapped.at < 1500 && r.oldValue === 'false' && el.matches(ON)) pop(el.querySelector('svg'))
    if (!el.matches(TAB)) continue
    const row = rowOf(el)
    if (!row) continue
    let tabs = rows.get(row)
    if (!tabs) rows.set(row, tabs = new Map())
    if (!tabs.has(el)) tabs.set(el, { el, on: el.matches(ON), wasOn: r.oldValue === 'true' || r.oldValue === 'page' })
  }
  if (rows.size === 0 || reduced()) return
  for (const tabs of rows.values()) {
    const move = slideOf([...tabs.values()])
    if (!move) continue
    const glass = move.to.el.matches(GLASS)
    const a = (glass && letGo.get(move.from.el)) || move.from.el.getBoundingClientRect(), b = move.to.el.getBoundingClientRect()
    if (a.right <= a.left || !b.width) continue
    if (glass) glide(move.to.el, a, b)
    else move.to.el.animate(
      [{ left: `${a.left - b.left}px`, right: `${b.right - a.right}px`, top: `${a.top - b.top}px`, bottom: `${b.bottom - a.bottom}px` }, { left: '0px', right: '0px', top: '0px', bottom: '0px' }],
      { duration: SLIDE_MS, easing: SLIDE_EASE, pseudoElement: '::before' },
    )
    // A page's own tabs: what stands under the header is another section now — or will be, once it is drawn (COMING).
    if (!rowOf(move.to.el)?.hasAttribute(COMING)) sectionComes(move.to.el)
  }
}

/** On a tab row while the view it switches to is being drawn (useViewTap): the section fades in when it is there. */
const COMING = 'data-coming'

function sectionComes(tabOrRow: Element): void {
  for (let el = tabOrRow.closest('main header')?.nextElementSibling ?? null; el; el = el.nextElementSibling) el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: TAB_FADE_MS, easing: 'ease-out' })
}

function tabsChanged(records: MutationRecord[]): void {
  slideTabs(records.filter(r => r.attributeName !== COMING))
  const drawn = new Set(records.filter(r => r.attributeName === COMING && r.oldValue !== null && isEl(r.target) && !r.target.hasAttribute(COMING)).map(r => r.target as Element))
  if (drawn.size > 0 && !reduced()) for (const row of drawn) sectionComes(row)
}

// ── The glass switch (.seg): its pill lifts, stretches to the next place and lands; a finger can drag it there ────────

type Box = { left: number; right: number; top: number; bottom: number }
/** Where a finger let go of a pill: the slide that follows starts there, not at the segment it had come from. */
const letGo = new WeakMap<Element, Box>()
const lifts = new WeakMap<Element, number>()
function lift(el: HTMLElement, ms: number): void {
  clearTimeout(lifts.get(el))
  // It grows by a few pixels each way, however wide the segment is.
  el.style.setProperty('--seg-lift', `${1 + 8 / Math.max(el.offsetWidth, 40)} ${1 + 6 / Math.max(el.offsetHeight, 28)}`)
  el.dataset.lift = ''
  if (ms) lifts.set(el, window.setTimeout(() => { delete el.dataset.lift }, ms))
}

function glide(el: HTMLElement, a: Box, b: Box): void {
  lift(el, GLASS_LAND_MS)
  const right = b.left + b.right > a.left + a.right
  const edge = (side: 'left' | 'right', from: number, leads: boolean) => el.animate(
    [{ [side]: `${from}px` }, { [side]: '0px' }], { duration: leads ? GLASS_LEAD_MS : GLASS_TRAIL_MS, easing: GLASS_EASE, pseudoElement: '::before' })
  edge('left', a.left - b.left, !right)
  edge('right', b.right - a.right, right)
  if (a.top !== b.top) el.animate([{ top: `${a.top - b.top}px`, bottom: `${b.bottom - a.bottom}px` }, { top: '0px', bottom: '0px' }], { duration: GLASS_LEAD_MS, easing: GLASS_EASE, pseudoElement: '::before' })
}

/** How far a finger moves sideways before it is a drag and no longer a tap. */
const DRAG_FROM = 5
/** How long a dropped pill waits for its choice to be taken. */
const TAKEN_MS = 600
function watchDrags(): void {
  let held: { el: HTMLElement; id: number; x: number; y: number; row: HTMLElement[]; spans: DOMRect[]; moves: boolean; over: number; at: Box | null } | null = null
  /** The click the browser makes of a drag's end is no tap on the segment it began on. */
  let dragEnded = 0
  const end = (pick: boolean) => {
    const h = held
    held = null
    if (!h) return
    for (const el of h.row) delete el.dataset.under
    const home = () => { h.el.style.removeProperty('--seg-l'); h.el.style.removeProperty('--seg-r') }
    if (!h.moves || !h.at) { lift(h.el, 1); return }
    const to = h.row[h.over]
    dragEnded = performance.now()
    if (pick && to !== h.el) {
      letGo.set(h.el, h.at)
      to.click()
      // It waits where the finger left it until the choice is taken: another tab's code can still be on its way. Not taken
      // (one that asks first, or can't be), it goes home.
      const since = performance.now(), at = h.at
      const settle = () => {
        const waits = h.el.isConnected && h.el.matches(ON)
        if (waits && performance.now() - since < TAKEN_MS) { requestAnimationFrame(settle); return }
        letGo.delete(h.el)
        home()
        lift(h.el, 1)
        if (waits) glide(h.el, at, h.el.getBoundingClientRect())
      }
      settle()
    } else { home(); glide(h.el, h.at, h.el.getBoundingClientRect()) }
  }
  document.addEventListener('pointerdown', e => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>(GLASS) : null
    const seg = el?.parentElement
    // One whose end never came (its segment was taken off the page) does not block the next.
    if (held && e.isPrimary) end(false)
    if (held || !el || !seg || e.button !== 0 || !el.matches(ON) || reduced()) return
    // In a row that itself scrolls sideways the finger scrolls it.
    const box = seg.closest<HTMLElement>('.scroll-x, .overflow-x-auto')
    if (box && box.scrollWidth > box.clientWidth + 1) return
    const row = [...seg.querySelectorAll<HTMLElement>(':scope > :not(:disabled)')]
    const spans = row.map(b => b.getBoundingClientRect())
    held = { el, id: e.pointerId, x: e.clientX, y: e.clientY, row, spans, moves: false, over: row.indexOf(el), at: null }
    lift(el, 0)
  }, { capture: true, passive: true })
  document.addEventListener('pointermove', e => {
    const h = held
    if (!h || e.pointerId !== h.id) return
    if (!h.moves) {
      const dx = Math.abs(e.clientX - h.x)
      // Two rows of segments (a narrow phone): there is no one line to drag along.
      if (dx < DRAG_FROM || dx < Math.abs(e.clientY - h.y) || h.row.length < 2 || h.spans.some(s => s.top !== h.spans[0].top)) return
      h.moves = true
    }
    const p = dragged(e.clientX, h.spans), own = h.spans[h.row.indexOf(h.el)]
    h.over = p.over
    h.at = { left: p.left, right: p.right, top: own.top, bottom: own.bottom }
    h.el.style.setProperty('--seg-l', `${p.left - own.left}px`)
    h.el.style.setProperty('--seg-r', `${own.right - p.right}px`)
    h.row.forEach((b, i) => { if (i === p.over) b.dataset.under = ''; else delete b.dataset.under })
  }, { passive: true })
  document.addEventListener('pointerup', e => { if (held?.id === e.pointerId) end(true) }, { passive: true })
  document.addEventListener('pointercancel', e => { if (held?.id === e.pointerId) end(false) }, { passive: true })
  document.addEventListener('click', e => {
    if (e.isTrusted && performance.now() - dragEnded < 80 && e.target instanceof Element && e.target.closest(GLASS)) { e.preventDefault(); e.stopPropagation() }
  }, { capture: true })
}

// ── An icon that fills, and a step to another day ───────────────────────────────────────────────────────────────────

/** Confirm at the finger: the icon itself says it (a button with `data-pop` when it is switched on; a star that was picked). */
export function pop(el: Element | null): void {
  if (el && !reduced()) el.animate([{ transform: 'scale(0.6)' }, { transform: 'scale(1.28)', offset: 0.5 }, { transform: 'none' }], { duration: POP_MS, easing: 'cubic-bezier(0.34, 1.4, 0.64, 1)' })
}

/** What `data-step-view` names changed: the content comes in from the side it lies on. Quick steps never queue. */
function stepViews(records: readonly MutationRecord[]): void {
  if (reduced()) return
  for (const r of records) {
    const el = r.target as HTMLElement, side = stepOf(r.oldValue, el.dataset.stepView ?? null)
    if (!side || !el.offsetWidth) continue
    for (const a of el.getAnimations()) if (a.id === 'step') a.cancel()
    el.animate([{ opacity: 0.25, transform: `translateX(${STEP_PX * side}px)` }, { opacity: 1, transform: 'none' }], { id: 'step', duration: STEP_MS, easing: LIST_EASE })
  }
}

/** A box whose content was swapped goes from the height it had to the one it has. */
export function easeHeight(el: HTMLElement, from: number): void {
  const to = el.offsetHeight
  if (reduced() || Math.abs(from - to) < 2) return
  el.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }], { duration: SECTION_MS, easing: LIST_EASE })
}

// ── Sections: the tap on a heading says which nodes that come or go next are its section ─────────────────────────────

/** Not a popover's button (a date picker, an info bubble, the bell): Headless UI gives it `aria-expanded` alone, and its
 *  panel is a menu. */
const HEADING = '[aria-expanded]:not([aria-haspopup]):not([role="combobox"]):not(input):not([id^="headlessui-popover-button"])'

function sectionOf(heading: Element): void {
  const was = heading.getAttribute('aria-expanded')
  const within = heading.closest('[role="dialog"], main') ?? document.body
  const watch = new MutationObserver(records => {
    if (!heading.isConnected || heading.getAttribute('aria-expanded') === was) return
    done()
    const opens = was !== 'true'
    const moved = new Map<HTMLElement, MutationRecord>()
    for (const r of records) {
      if (heading.contains(r.target) || !isEl(r.target)) continue
      for (const n of opens ? r.addedNodes : r.removedNodes) if (isEl(n) && !isLeaving(n) && !n.matches(PORTALS) && !n.querySelector(PORTALS)) moved.set(n, r)
    }
    // Only what stands in the flow (a panel that floats is no section), and not a list drawn anew around it.
    const parts = [...moved].filter(([el]) => ![...moved.keys()].some(o => o !== el && o.contains(el)))
    if (parts.length === 0 || parts.length > 4) return
    if (opens) {
      for (const [el] of parts) if (el.isConnected && !/absolute|fixed/.test(getComputedStyle(el).position)) { openUp(el.parentElement!, el, { ms: SECTION_MS }); wrapGap(el.parentElement!, SECTION_MS, true) }
    } else {
      for (const [el, r] of parts.reverse()) {
        const list = r.target as HTMLElement
        if (!list.isConnected) continue
        list.insertBefore(el, r.nextSibling?.parentNode === list ? r.nextSibling : null)
        if (/absolute|fixed/.test(getComputedStyle(el).position)) el.remove()
        else { closeUp(list, el, { ms: SECTION_MS, slide: false }); wrapGap(list, SECTION_MS, false) }
      }
    }
  })
  const timer = setTimeout(() => done(), 400)
  const done = () => { clearTimeout(timer); watch.disconnect() }
  watch.observe(within, { childList: true, subtree: true })
}

/** The browser's own `<details>`: its box goes from the height it had to the one it has. */
function detailsOf(details: HTMLDetailsElement): void {
  const from = details.offsetHeight
  details.addEventListener('toggle', () => {
    const to = details.offsetHeight
    details.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }], { duration: SECTION_MS, easing: LIST_EASE })
  }, { once: true })
}

// ── Menus, drop-downs, date pickers: Headless UI draws them in one place at the end of the page ──────────────────────

const PORTAL = 'headlessui-portal-root'
const PORTALS = `#${PORTAL}, [data-headlessui-portal]`
/** The panel that came or went with `n`. A popup going with a panel still open in it takes that along; a panel with a
 *  transition of its own (the Games page's) keeps it; our own copy on its way out is no panel. */
const panelIn = (n: Node) => {
  if (!isEl(n) || n.matches('[role="dialog"]') || n.querySelector('[role="dialog"]')) return null
  const el = n.matches('[data-anchor]') ? n : n.querySelector<HTMLElement>('[data-anchor]')
  return el && !('leaving' in el.dataset) && !el.className.includes('data-[closed]') ? el : null
}

function panelComes(panel: HTMLElement): void {
  // Its place is worked out in this same moment; the side it opened on is known by the next frame.
  requestAnimationFrame(() => {
    const { clip, shift } = panelFolded(panel.dataset.anchor ?? '')
    panel.animate([{ opacity: 0, clipPath: clip, translate: shift }, { opacity: 1, offset: 0.5 }, { opacity: 1, clipPath: PANEL_OPEN, translate: '0 0' }], { duration: PANEL_IN_MS, easing: SLIDE_EASE })
  })
}

/** `into`: where the panel stood — the end of the page, or the popup it was opened in (its layer and its place). */
function panelGoes(panel: HTMLElement, into: Node): void {
  // A copy: the panel itself is still React's to take down.
  const copy = panel.cloneNode(true) as HTMLElement
  copy.removeAttribute('id')
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.dataset.leaving = ''
  copy.style.pointerEvents = 'none'
  const dialog = isEl(into) && into.isConnected ? into.closest('[role="dialog"]') : null
  ;(dialog ?? document.body).append(copy)
  copy.scrollTop = panel.scrollTop
  copy.animate([{ opacity: 1 }, { opacity: 0, translate: panelFolded(panel.dataset.anchor ?? '').shift }], { duration: PANEL_OUT_MS, easing: 'ease-out', fill: 'forwards' })
    .finished.then(() => copy.remove(), () => copy.remove())
}

function watchPanels(): void {
  // The whole of Headless UI's own root: a panel opened in a popup is drawn inside that popup, not at the root's end.
  const inRoot = new MutationObserver(change)
  const came = new WeakSet<HTMLElement>(), gone = new WeakSet<HTMLElement>()
  const watchRoot = (root: HTMLElement) => inRoot.observe(root, { childList: true, subtree: true })
  function change(records: MutationRecord[]) {
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (isEl(n) && n.id === PORTAL) watchRoot(n)
        const panel = panelIn(n)
        if (panel?.isConnected && !came.has(panel)) { came.add(panel); if (!reduced()) panelComes(panel) }
      }
      for (const n of r.removedNodes) {
        const panel = panelIn(n)
        if (panel && !panel.isConnected && !gone.has(panel)) { gone.add(panel); if (!reduced()) panelGoes(panel, r.target) }
      }
    }
  }
  const root = document.getElementById(PORTAL)
  if (root) watchRoot(root)
  new MutationObserver(change).observe(document.body, { childList: true })
}

// ── Numbers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The digits that changed roll over in `el`, whose text is already the new one. The rolling copy is laid over it and
 *  taken away after; screen readers only ever meet the text itself. */
export function roll(el: HTMLElement, was: string, now: string): void {
  el.querySelector(':scope > [data-roll]')?.remove()
  // On two lines (a long total on a phone) the copy could not lie on it; on none it is not on screen.
  const cells = reduced() || el.getClientRects().length !== 1 ? null : rollCells(was, now)
  if (!cells) return
  const over = document.createElement('span')
  over.dataset.roll = ''
  over.setAttribute('aria-hidden', 'true')
  // The text itself is see-through while its copy rolls over it. Not `color`: the copy takes that from it.
  over.style.cssText = 'position:absolute;inset:0;display:flex;justify-content:flex-end;overflow:hidden;white-space:pre;pointer-events:none;-webkit-text-fill-color:currentColor'
  const up = rollsUp(was, now) ? 1 : -1
  const timing = { duration: ROLL_MS, easing: LIST_EASE, fill: 'both' as const }
  for (const c of cells) {
    const cell = document.createElement('span')
    cell.style.cssText = 'position:relative;display:block'
    const next = document.createElement('span')
    next.style.display = 'block'
    next.textContent = c.now
    cell.append(next)
    if (c.rolls) {
      if (c.was) {
        const last = document.createElement('span')
        last.textContent = c.was
        last.style.cssText = 'position:absolute;inset:0'
        cell.append(last)
        last.animate([{ transform: 'none', opacity: 1 }, { transform: `translateY(${-90 * up}%)`, opacity: 0 }], timing)
      }
      next.animate([{ transform: `translateY(${90 * up}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], timing)
    }
    over.append(cell)
  }
  el.append(over)
  el.style.setProperty('-webkit-text-fill-color', 'transparent')
  el.style.display = 'inline-block'
  setTimeout(() => { over.remove(); if (!el.querySelector(':scope > [data-roll]')) el.removeAttribute('style') }, ROLL_MS)
}

let installed = false
export function install(): void {
  if (installed) return
  installed = true
  new MutationObserver(tabsChanged).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['aria-selected', 'aria-pressed', 'aria-checked', 'aria-current', COMING] })
  new MutationObserver(stepViews).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-step-view'] })
  document.addEventListener('click', e => {
    if (!(e.target instanceof Element) || reduced()) return
    const pops = e.target.closest('[data-pop]')
    if (pops) tapped = { el: pops, at: performance.now() }
    const summary = e.target.closest('summary')
    if (summary?.parentElement instanceof HTMLDetailsElement) detailsOf(summary.parentElement)
    const heading = e.target.closest(HEADING)
    if (heading) sectionOf(heading)
  }, { capture: true, passive: true })
  watchPanels()
  watchDrags()
}
