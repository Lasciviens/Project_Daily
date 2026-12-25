// Which part of a long list of equal rows is in the page (Games' library, Media's). ~1,500 games: putting every one of
// them into the page took 1.2–1.6 s of a phone-speed processor on each start. So only the rows around the screen are there; an
// empty box above and one below keep the room of the rest (every row is one height), so the scrollbar, a kept depth and
// Back stay true, and nothing moves when rows come and go. Pure: scripts/verify-games-places.cjs.

/** The items in the page: `from` starts a row, `to` is the first one after. */
export interface GridWindow { from: number; to: number }
/** How the browser laid the grid out: columns, one row's height with its gap, and the list's own place in the page. */
export interface GridShape { cols: number; rowH: number; top: number }

/** Rows are put in before the screen gets this near to the edge of what is there, in px … */
export const NEAR = 1500
/** … and then up to this far on both sides, so a fast flick finds covers and the next change is a while away. */
export const REACH = 2400

/** What a list is first drawn with, before the browser has said how it lays it out: one screen and a row. */
export function firstPage(screen: { width: number; height: number }, tile: { width: number; height: number }): GridWindow {
  const cols = Math.max(1, Math.ceil(screen.width / tile.width))
  return { from: 0, to: cols * (Math.ceil(screen.height / tile.height) + 1) }
}

/** The items within `reach` px of a screen `height` tall that looks at `depth` (the scroller's own scrollTop), as whole rows. */
function around(depth: number, height: number, shape: GridShape, count: number, reach: number): GridWindow {
  const { cols, rowH, top } = shape
  const rows = Math.ceil(count / cols)
  const at = (px: number) => Math.min(rows, Math.max(0, px / rowH))
  const start = Math.floor(at(depth - top - reach)), end = Math.ceil(at(depth - top + height + reach))
  // Looked at past its end (the list got shorter): its last screens, never nothing.
  return start >= rows ? { from: Math.max(0, rows - Math.ceil((height + reach) / rowH)) * cols, to: count } : { from: start * cols, to: Math.min(count, end * cols) }
}
/** The window for that screen, and the items the screen itself shows. */
export const windowFor = (depth: number, height: number, shape: GridShape, count: number) => around(depth, height, shape, count, REACH)
export const onScreen = (depth: number, height: number, shape: GridShape, count: number) => around(depth, height, shape, count, 0)

/** The scrollTop that puts an item's row in the middle of the screen. */
export const depthOf = (index: number, height: number, shape: GridShape) =>
  Math.max(0, shape.top + (Math.floor(index / shape.cols) + 0.5) * shape.rowH - height / 2)

/** Where a list is looked at, whatever its columns: the row at the top of the screen (with its fraction) and how many a row held. */
export interface GridPlace { row: number; cols: number }
/** Null while the list's own start is on screen: there is nothing to keep then. */
export const placeAt = (depth: number, shape: GridShape): GridPlace | null =>
  (depth > shape.top ? { row: (depth - shape.top) / shape.rowH, cols: shape.cols } : null)
/** The scrollTop that shows the same items after the grid was laid out anew (a turned phone, a folding sidebar). */
export function depthOfPlace(place: GridPlace, shape: GridShape): number {
  const whole = Math.floor(place.row)
  return shape.top + (Math.floor((whole * place.cols) / shape.cols) + place.row - whole) * shape.rowH
}

/** The room of the rows left out above and below the window. */
export function roomAround(w: GridWindow, shape: GridShape | null, count: number): { above: number; below: number } {
  if (!shape) return { above: 0, below: 0 }
  const rows = (items: number) => Math.ceil(items / shape.cols)
  return { above: (w.from / shape.cols) * shape.rowH, below: Math.max(0, rows(count) - rows(w.to)) * shape.rowH }
}
