// The nightly AI's output on the Diary's rows (Diary v2; owner, 14.12.2026: "What I was expecting from ai made Your
// day’s story was actually a improved way of What happened.. Not a story"): a meal sitting's name (meal_names, 229 —
// the AI's or the owner's own) becomes its row's title, with the foods it had as the line under it; and the owner's own
// Diary words that the night placed on a row (ai_day_stories.placements) go under that row as typed (withNote). Pure:
// the rows are diaryTimeline.buildDiary's, the names and placements their hooks' (scripts/verify-meal-names.cjs).

import { SITTING_KEY } from '../daily/mealSittings'
import { mealNameKey, repeatsFoods, type MealNameIndex } from '../recipes/mealNames'
import { withNote, type DiaryRow } from './diaryTimeline'

/**
 * The day's rows with the meal names and the placed words. Every meal sitting's row opens its name's popup (name it,
 * rename it, or the AI's name again); a named one shows the name as its title (✨ when it is the AI's) and its foods
 * under it. A placed text goes on the row whose key it names, after any note it has; a key with no row shows nothing
 * (the words stay in Your day, where the owner wrote them). Nothing else changes.
 */
export function withDayAi(rows: readonly DiaryRow[], day: string, names: MealNameIndex, placed: ReadonlyMap<string, readonly string[]>): DiaryRow[] {
  return rows.map(r => {
    let row = r
    if (r.kind === 'food' && SITTING_KEY.test(r.key)) {
      const name = names.get(mealNameKey(day, r.key)) ?? null
      // A name that only repeats the foods ("Apple" for one apple) changes nothing: the row says it already.
      const foods = r.title.split(' · ').slice(1).join(' · ')
      row = name && !repeatsFoods(name.name, [foods]) ? { ...row, title: name.name, sub: r.title, aiNamed: name.source === 'ai', lines: undefined } : row
      row = { ...row, open: { kind: 'meal-name', day, sitting: r.key, name } }
    }
    for (const text of placed.get(r.key) ?? []) row = withNote(row, text)
    return row
  })
}
