import { closeUp, isLeaving, openUp, wrapGap } from './listMotionEngine'
import { LIST_EASE } from './listMotionRules'
import {
  PANEL_IN_MS, PANEL_OPEN, PANEL_OUT_MS, ROLL_MS, SECTION_MS, SLIDE_EASE, SLIDE_MS, TAB_FADE_MS, panelFolded, rollCells, rollsUp, slideOf,
} from './controlMotionRules'

// The shared controls in motion (THEME §7 "Shared controls"), for the whole app at once: tabs slide, sections open, menus
// unfold, numbers roll. Loaded once the page has drawn (controlMotion.ts); no part of the first download. No screen calls
// it: it goes by what the controls already say about themselves — aria-selected / aria-pressed on a tab, aria-expanded on a
// heading, Headless UI's data-anchor on a panel. Without it, offline or under Reduce Motion everything changes as before.

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isEl = (n: Node | null): n is HTMLElement => n instanceof HTMLElement

// ── Tabs: the highlight is the tab's ::before (index.css), so it can stand where the last one was and travel ─────────

const TAB = '.seg-btn, .pill-tab, .slide-tab'
const ON = '[aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]'
const rowOf = (tab: Element) => tab.closest('[role="tablist"], [role="radiogroup"], [role="group"], .seg') ?? tab.parentElement

function slideTabs(records: readonly MutationRecord[]): void {
  const rows = new Map<Element, Map<HTMLElement, { el: HTMLElement; on: boolean; wasOn: boolean }>>()
  for (const r of records) {
    const el = r.target
    if (!isEl(el) || !el.matches(TAB)) continue
    const row = rowOf(el)
    if (!row) continue
    let tabs = rows.get(row)
    if (!tabs) rows.set(row, tabs = new Map())
    if (!tabs.has(el)) tabs.set(el, { el, on: el.matches(ON), wasOn: r.oldValue === 'true' })
  }
  if (rows.size === 0 || reduced()) return
  for (const tabs of rows.values()) {
    const move = slideOf([...tabs.values()])
    if (!move) continue
    const a = move.from.el.getBoundingClientRect(), b = move.to.el.getBoundingClientRect()
    if (!a.width || !b.width) continue
    move.to.el.animate(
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
  new MutationObserver(tabsChanged).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['aria-selected', 'aria-pressed', 'aria-checked', COMING] })
  document.addEventListener('click', e => {
    if (!(e.target instanceof Element) || reduced()) return
    const summary = e.target.closest('summary')
    if (summary?.parentElement instanceof HTMLDetailsElement) detailsOf(summary.parentElement)
    const heading = e.target.closest(HEADING)
    if (heading) sectionOf(heading)
  }, { capture: true, passive: true })
  watchPanels()
}
