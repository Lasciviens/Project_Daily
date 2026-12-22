import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useMotion } from '../../../shared/hooks/useMotion'

/** How long the parts under a late one take to reach their place (THEME.md §7). */
const GLIDE: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }

interface Box { top: number; height: number }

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
 * A late part never makes the list jump (owner, 22.12.2026: "Diary still takes long time to load."; the lead's fix A,
 * which the owner picked: the late lines land "in space kept for them"). Where the room kept was right, nothing moves
 * and this does nothing. Where it was not — a line or the highlights box nobody kept room for, or room kept for a
 * line that did not come — the parts that have to move glide to their new place and a part that grew is uncovered as
 * they leave it, instead of all of it happening in one frame. Only transforms and a clip: the layout is final at
 * once, so nothing is measured as moved (no layout shift) and nothing is delayed or hidden. With Reduce Motion the
 * parts take their place at once.
 *
 * `root` is positioned and holds the parts, each marked `data-part="<its own name>"` — a part may hold parts (a part
 * of the day its rows, a row its note): every box that can be pushed is one, or the browser counts it as moved.
 * `armed`: late parts may still
 * land — the parts' places are noted after each draw, and the draw that changes them is the one that glides (also the
 * one in which the last read lands and `armed` turns false).
 */
export function useLateGlide(root: RefObject<HTMLElement | null>, armed: boolean): void {
  const motion = useMotion()
  const noted = useRef<Map<string, Box> | null>(null)
  useLayoutEffect(() => {
    const el = root.current
    const was = noted.current
    noted.current = null
    if (!el || (!armed && !was)) return
    const parts = [...el.querySelectorAll<HTMLElement>('[data-part]')]
    const now = new Map(parts.map(p => [p.dataset.part ?? '', boxIn(el, p)]))
    if (armed) noted.current = now
    if (!was || !motion) return
    for (const p of parts) {
      const before = was.get(p.dataset.part ?? ''), after = now.get(p.dataset.part ?? '')
      if (!after) continue
      const moved = before ? before.top - after.top : 0
      // A part that was not there is all new: uncovered from its top.
      const grew = before ? after.height - before.height : after.height
      if (Math.abs(moved) >= 1) p.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], GLIDE)
      if (grew >= 1) p.animate([{ clipPath: `inset(0 0 ${grew}px 0)` }, { clipPath: 'inset(0 0 0 0)' }], GLIDE)
    }
  })
}
