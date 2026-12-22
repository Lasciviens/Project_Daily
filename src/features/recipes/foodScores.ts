// Open Food Facts' three product scores — Nutri-Score, NOVA and Green-Score —
// read from a product answer and turned into the marks a scanned food shows.
// OFF's data is editable by anyone, so each value is checked against the exact
// values OFF documents; the screen writes only this module's own words, never
// OFF's string. "unknown", "not-applicable" and anything else show nothing.
// Display only: never stored with a food. Facts: docs/integrations/open-food-facts.md.
import type { Tone } from '../../shared/ui/Tone'

export type NutriGrade = 'a' | 'b' | 'c' | 'd' | 'e'
export type NovaGroup = 1 | 2 | 3 | 4
export type GreenGrade = 'a-plus' | 'a' | 'b' | 'c' | 'd' | 'e' | 'f'

/** Only real values: a score OFF doesn't have (or that doesn't apply) is absent. */
export interface FoodScores { nutri?: NutriGrade; nova?: NovaGroup; green?: GreenGrade }

// A score is a status, so each value maps to a tone once, here (THEME §2.4).
// The letter or number is always written: colour is never the only signal.
const NUTRI: ReadonlyMap<string, { letter: string; tone: Tone }> = new Map([
  ['a', { letter: 'A', tone: 'success' }],
  ['b', { letter: 'B', tone: 'success' }],
  ['c', { letter: 'C', tone: 'warn' }],
  ['d', { letter: 'D', tone: 'warn' }],
  ['e', { letter: 'E', tone: 'danger' }],
])
const NOVA: ReadonlyMap<number, { means: string; tone: Tone }> = new Map([
  [1, { means: 'unprocessed or minimally processed', tone: 'success' }],
  [2, { means: 'processed culinary ingredient', tone: 'warn' }],
  [3, { means: 'processed', tone: 'warn' }],
  [4, { means: 'ultra-processed', tone: 'danger' }],
])
// Green-Score runs A+ to F (OFF writes A+ as "a-plus").
const GREEN: ReadonlyMap<string, { letter: string; tone: Tone }> = new Map([
  ['a-plus', { letter: 'A+', tone: 'success' }],
  ['a', { letter: 'A', tone: 'success' }],
  ['b', { letter: 'B', tone: 'success' }],
  ['c', { letter: 'C', tone: 'warn' }],
  ['d', { letter: 'D', tone: 'warn' }],
  ['e', { letter: 'E', tone: 'danger' }],
  ['f', { letter: 'F', tone: 'danger' }],
])

/**
 * The scores of one OFF product object (`product` of a barcode answer, one of
 * `products` of a search). Null when it carries none. Green-Score is
 * `environmental_score_grade` from API v3.1 and `ecoscore_grade` on v2 and the
 * legacy search: the current name is read first.
 */
export function readFoodScores(product: unknown): FoodScores | null {
  if (typeof product !== 'object' || product === null || Array.isArray(product)) return null
  const p = product as Record<string, unknown>
  const scores: FoodScores = {}
  if (typeof p.nutriscore_grade === 'string' && NUTRI.has(p.nutriscore_grade)) scores.nutri = p.nutriscore_grade as NutriGrade
  if (typeof p.nova_group === 'number' && NOVA.has(p.nova_group)) scores.nova = p.nova_group as NovaGroup
  const green = [p.environmental_score_grade, p.ecoscore_grade].find(g => typeof g === 'string' && GREEN.has(g))
  if (green !== undefined) scores.green = green as GreenGrade
  return scores.nutri || scores.nova || scores.green ? scores : null
}

export interface ScoreMark {
  key: 'nutri' | 'nova' | 'green'
  /** The mark on the row: a short name and the value ("Nutri" "B"). */
  short: string
  value: string
  /** The tooltip and accessible name: "NOVA 4 — ultra-processed". */
  label: string
  tone: Tone
}

/** Up to three marks, in a fixed order; a value outside the lists gives no mark. */
export function scoreMarks(scores: FoodScores | null | undefined): ScoreMark[] {
  if (!scores) return []
  const marks: ScoreMark[] = []
  const nutri = typeof scores.nutri === 'string' ? NUTRI.get(scores.nutri) : undefined
  if (nutri) marks.push({ key: 'nutri', short: 'Nutri', value: nutri.letter, label: `Nutri-Score ${nutri.letter}`, tone: nutri.tone })
  const nova = typeof scores.nova === 'number' ? NOVA.get(scores.nova) : undefined
  if (nova) marks.push({ key: 'nova', short: 'NOVA', value: String(scores.nova), label: `NOVA ${scores.nova} — ${nova.means}`, tone: nova.tone })
  const green = typeof scores.green === 'string' ? GREEN.get(scores.green) : undefined
  if (green) marks.push({ key: 'green', short: 'Green', value: green.letter, label: `Green-Score ${green.letter}`, tone: green.tone })
  return marks
}
