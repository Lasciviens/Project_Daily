import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useMotion } from '../../../shared/hooks/useMotion'

/** How long the parts under a late one take to reach their place (THEME.md §7). */
const GLIDE: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }

interface Box { top: number; height: number }
/** What is noted after a draw: each part's place, the list's own height, and how far below the list's top each box
 *  under it stood. */
interface Noted { parts: Map<string, Box>; height: number; under: Map<HTMLElement, number> }

/** How far down `root` an element is laid out — a glide still running doesn't count (offsets ignore transforms). */
function topIn(root: HTMLElement, el: HTMLElement): number {
  let top = 0
  for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) top += n.offsetTop
  return top
}

/** A part's place: inside the part that holds it (a row in its part of the day), else inside `root` — so a part that
 *  moves with the one around it is carried by that one's glide, never moved twice. */
function boxIn(root: HTMLElement, el: HTMLElement): Box {
  const around = el.parentElement?.closest<HTMLElement>('[data-part]')
  const top = topIn(root, el) - (around && root.contains(around) ? topIn(root, around) : 0)
  return { top, height: el.offsetHeight }
}

/**
 * The boxes that sit under the list and are pushed when it grows or shrinks: what is laid out after it in its card
 * (a "Couldn't load" line) and after its card in the column (on a phone, Your day), up to the page's scroller. Found
 * from the list itself, so no other screen marks anything. A box that is not laid out (hidden, or fixed to the
 * screen) is left out; outside the app's scroller there is nothing to carry.
 */
function boxesUnder(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  if (!root.closest('[data-app-scroller]')) return out
  for (let n: HTMLElement | null = root; n && !n.hasAttribute('data-app-scroller'); n = n.parentElement) {
    for (let next = n.nextElementSibling; next; next = next.nextElementSibling) {
      if (next instanceof HTMLElement && next.offsetParent) out.push(next)
    }
  }
  return out
}

/**
 * How far a box under the list starts from its new place: as far as it was pushed (`moved`: how far below the list's
 * top it stood, before less after) — but only when that is the list's own change in height (`grew`). A box that
 * moved for another reason in the same draw (a line that came between them, a column that sticks while the page
 * scrolls) is not the glide's to carry: 0, it takes its place at once as before.
 */
export function carriedBy(moved: number, grew: number): number {
  return Math.abs(moved) >= 1 && Math.abs(moved + grew) < 1 ? moved : 0
}

/**
 * A late part never makes the list jump (owner, 22.12.2026: "Diary still takes long time to load."; the lead's fix A,
 * which the owner picked: the late lines land "in space kept for them"). Where the room kept was right, nothing moves
 * and this does nothing. Where it was not — a line or the highlights box nobody kept room for, or room kept for a
 * line that did not come — the parts that have to move glide to their new place and a part that grew is uncovered as
 * they leave it, instead of all of it happening in one frame. Only transforms and a clip: the layout is final at
 * once, so nothing is measured as moved (no layout shift) and nothing is delayed or hidden. With Reduce Motion the
 * parts take their place at once.
 *
 * What sits under the list goes with it (boxesUnder): pushed by the list's own change, it glides to its place on the
 * same curve instead of stepping there while the rows above it are still on their way. The list's card itself is
 * final at once — its lower edge is where the list ends — so the box under it slides off that edge, or up to it.
 *
 * `root` is positioned and holds the parts, each marked `data-part="<its own name>"` — a part may hold parts (a part
 * of the day its rows, a row its note): every box that can be pushed is one, or the browser counts it as moved.
 * `armed`: late parts may still
 * land — the parts' places are noted after each draw, and the draw that changes them is the one that glides (also the
 * one in which the last read lands and `armed` turns false).
 */
export function useLateGlide(root: RefObject<HTMLElement | null>, armed: boolean): void {
  const motion = useMotion()
  const noted = useRef<Noted | null>(null)
  useLayoutEffect(() => {
    const el = root.current
    const was = noted.current
    noted.current = null
    if (!el || (!armed && !was)) return
    const parts = [...el.querySelectorAll<HTMLElement>('[data-part]')]
    const now = new Map(parts.map(p => [p.dataset.part ?? '', boxIn(el, p)]))
    const top = topIn(document.documentElement, el), height = el.offsetHeight
    const under = new Map(boxesUnder(el).map(b => [b, topIn(document.documentElement, b) - top]))
    if (armed) noted.current = { parts: now, height, under }
    if (!was || !motion) return
    const slide = (p: HTMLElement, from: number) => {
      if (Math.abs(from) >= 1) p.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], GLIDE)
    }
    for (const p of parts) {
      const before = was.parts.get(p.dataset.part ?? ''), after = now.get(p.dataset.part ?? '')
      if (!after) continue
      // A part that was not there is all new: uncovered from its top.
      const grew = before ? after.height - before.height : after.height
      slide(p, before ? before.top - after.top : 0)
      if (grew >= 1) p.animate([{ clipPath: `inset(0 0 ${grew}px 0)` }, { clipPath: 'inset(0 0 0 0)' }], GLIDE)
    }
    for (const [box, below] of under) {
      const before = was.under.get(box)
      if (before != null) slide(box, carriedBy(before - below, height - was.height))
    }
  })
}
