import { ENTER_MS, LEAVE_MS, LIST_EASE, SWITCH_MS, listChangeMotion } from './listMotionRules'

// Rows leave, lists settle (THEME §7). Loaded once the page has drawn (useListMotion): no part of the first download.
//
// A MutationObserver on the list's own children runs after React has changed the page and before it is painted, so a row
// that is gone can be put back for a moment, see-through to taps, and close up: its height goes to nothing, so the rows
// under it AND everything under the list follow by themselves. Nothing is measured until a row comes or goes. In a grid of
// tiles there is no height to close: the tile fades where it was and the others glide to their new places.

const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isEl = (n: Node): n is HTMLElement => n instanceof HTMLElement
/** Rows on their way out: put back by us, so their end is not a row leaving. */
const leaving = new WeakSet<Node>()
export const isLeaving = (n: Node) => leaving.has(n)

/** Side by side (a grid with columns, a wrapping row): tiles, not rows. */
function isTiles(list: HTMLElement): boolean {
  const s = getComputedStyle(list)
  if (s.display === 'grid') return s.gridTemplateColumns.split(' ').length > 1
  return s.display === 'flex' && s.flexDirection.startsWith('row')
}

/** The room a row takes: its box, its margins and the list's gap. */
function room(list: HTMLElement, el: HTMLElement): Keyframe {
  const s = getComputedStyle(el)
  return {
    height: `${el.offsetHeight}px`, marginTop: s.marginTop, marginBottom: s.marginBottom,
    paddingTop: s.paddingTop, paddingBottom: s.paddingBottom,
    borderTopWidth: s.borderTopWidth, borderBottomWidth: s.borderBottomWidth,
    // Closed, the list's own gap would still be there on both sides: the margin takes one of them back.
    ['--gap' as string]: getComputedStyle(list).rowGap,
  }
}
function closed(open: Keyframe): Keyframe {
  const gap = parseFloat(String(open['--gap'])) || 0
  return { height: '0px', marginTop: '0px', marginBottom: `${-gap}px`, paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px' }
}

/** In a wrapping row a closed line still leaves the gap before it: the list's own margin takes that. */
export function wrapGap(list: HTMLElement, ms: number, opens: boolean): void {
  const s = getComputedStyle(list), gap = parseFloat(s.rowGap) || 0
  if (!gap || s.display !== 'flex' || s.flexWrap === 'nowrap') return
  const at = [{ marginBottom: s.marginBottom }, { marginBottom: `${(parseFloat(s.marginBottom) || 0) - gap}px` }]
  list.animate(opens ? at.reverse() : at, { duration: ms, easing: LIST_EASE })
}

function markLeaving(el: HTMLElement): void {
  leaving.add(el)
  el.inert = true
  el.setAttribute('aria-hidden', 'true')
  // Put back on the page, its CSS animations would play again (a tick popping twice): index.css stops them.
  el.dataset.leaving = ''
  el.style.pointerEvents = 'none'
}

/** `slide`: a row goes to the side as it fades; a section only folds up. */
export function closeUp(list: HTMLElement, el: HTMLElement, { ms = LEAVE_MS, slide = true } = {}): void {
  markLeaving(el)
  const open = room(list, el)
  Object.assign(el.style, { overflow: 'hidden', minHeight: '0px', boxSizing: 'border-box' })
  el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: slide ? 'translateX(24px)' : 'none' }], { duration: ms * (slide ? 0.6 : 0.8), easing: 'ease-out', fill: 'forwards' })
  el.animate([open, { ...open, offset: slide ? 0.2 : 0 }, closed(open)], { duration: ms, easing: LIST_EASE, fill: 'forwards' })
    .finished.then(() => el.remove(), () => el.remove())
}

/** `from`: the height still open for it — it was on its way out and is taken back. */
export function openUp(list: HTMLElement, el: HTMLElement, { from = 0, ms = ENTER_MS } = {}): void {
  const open = room(list, el)
  const before = el.style.cssText
  Object.assign(el.style, { overflow: 'hidden', minHeight: '0px', boxSizing: 'border-box' })
  el.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 0, transform: 'translateY(-8px)', offset: 0.25 }, { opacity: 1, transform: 'none' }], { duration: ms, easing: 'ease-out' })
  const back = () => { el.style.cssText = before }
  el.animate([from > 0 ? { ...open, height: `${from}px` } : closed(open), open], { duration: ms, easing: LIST_EASE }).finished.then(back, back)
}

const places = (els: readonly HTMLElement[]) => new Map(els.map(el => [el, el.getBoundingClientRect()] as const))

/** The tiles that stay glide from where they were, and the list (so everything under it) from the height it had. */
function glide(list: HTMLElement, stay: readonly HTMLElement[], was: ReadonlyMap<HTMLElement, DOMRect>, height: number, ms: number): void {
  for (const [el, now] of places(stay)) {
    const old = was.get(el)
    const dx = old ? old.left - now.left : 0, dy = old ? old.top - now.top : 0
    if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: ms, easing: LIST_EASE })
  }
  const now = list.getBoundingClientRect().height
  if (Math.abs(height - now) > 1) list.animate([{ height: `${height}px` }, { height: `${now}px` }], { duration: ms, easing: LIST_EASE })
}

/** Tiles: the new ones are taken out for a moment to see where the others stood, then grow in as those make room. */
function openTiles(list: HTMLElement, added: readonly HTMLElement[]): void {
  const next = added.map(el => el.nextSibling)
  const stay = [...list.children].filter(isEl).filter(el => !added.includes(el))
  added.forEach(el => el.remove())
  const was = places(stay), height = list.getBoundingClientRect().height
  for (let i = added.length - 1; i >= 0; i--) list.insertBefore(added[i], next[i])
  glide(list, stay, was, height, ENTER_MS)
  added.forEach(el => el.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], { duration: ENTER_MS, easing: LIST_EASE }))
}

/** Tiles: `gone` are back in the list when this is called; they leave, and the rest glide from where they were. */
function closeTiles(list: HTMLElement, gone: readonly HTMLElement[]): void {
  // The tiles that go are placed on the list itself.
  if (getComputedStyle(list).position === 'static') list.style.position = 'relative'
  const box = list.getBoundingClientRect()
  const was = places([...list.children].filter(isEl))
  gone.forEach(el => el.remove())
  const stay = [...list.children].filter(isEl).filter(el => !leaving.has(el))
  glide(list, stay, was, box.height, LEAVE_MS)
  // The tiles that go fade where they stood, out of the list's own layout.
  for (const el of gone) {
    const r = was.get(el)
    if (!r) continue
    Object.assign(el.style, { position: 'absolute', left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '1' })
    list.append(el)
    el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.9)' }], { duration: LEAVE_MS * 0.6, easing: 'ease-out', fill: 'forwards' })
      .finished.then(() => el.remove(), () => el.remove())
  }
}

/** Watches one list until the returned stop is called. */
export function watchList(list: HTMLElement): () => void {
  let scope = list.dataset.listScope
  // A switch shows its rows when they have been read, a moment after the scope changed.
  let switchedAt = -Infinity
  let rows = list.childElementCount
  const observer = new MutationObserver(records => {
    if (list.dataset.listScope !== scope) { scope = list.dataset.listScope; switchedAt = performance.now() }
    const out = new Map<HTMLElement, Node | null>(), into = new Set<HTMLElement>()
    for (const r of records) {
      r.removedNodes.forEach(n => { if (isEl(n) && !leaving.has(n)) { if (!into.delete(n)) out.set(n, r.nextSibling) } })
      // Taken out and put back in one moment: moved, not gone.
      r.addedNodes.forEach(n => { if (isEl(n) && !leaving.has(n)) { if (!out.delete(n)) into.add(n) } })
    }
    const motion = listChangeMotion({
      removed: out.size, added: into.size, hadRows: rows > 0, scopeChanged: performance.now() - switchedAt < SWITCH_MS, reduced: reduce(),
    })
    rows = list.childElementCount
    if (!motion) return
    if (motion === 'enter') {
      if (isTiles(list)) openTiles(list, [...into])
      else {
        // One comes back while one is still leaving: the same row, taken back. Never both on screen.
        const going = [...list.children].filter(isEl).filter(el => leaving.has(el))
        const from = into.size === 1 && going.length === 1 ? going[0].offsetHeight : 0
        going.forEach(el => el.remove())
        into.forEach(el => openUp(list, el, { from }))
      }
      observer.takeRecords()
      return
    }
    // Back to where each was, the last one first: its next sibling may itself have been taken out after it.
    const gone = [...out].reverse()
    for (const [el, next] of gone) {
      markLeaving(el)
      list.insertBefore(el, next && next.parentNode === list ? next : null)
    }
    if (isTiles(list)) closeTiles(list, gone.map(([el]) => el))
    else gone.forEach(([el]) => closeUp(list, el))
    // Our own putting back and taking out is not a change of the list.
    observer.takeRecords()
  })
  observer.observe(list, { childList: true, attributes: true, attributeFilter: ['data-list-scope'] })
  return () => observer.disconnect()
}
