// Pure rules of the meal names (migration 229, `meal_names`): one name per account, day and meal sitting (the Diary's
// row key, daily/mealSittings.ts), written by the night's AI job (`day_story`) or typed by the owner. Read here where
// they enter: the database's rows are input (a name is shown as plain text, never a link). Import-free but the sitting
// rules, so scripts/verify-meal-names.cjs runs it through sucrase.

import { MEAL_NAME_MAX, NAMED_MEAL_SLOTS, SITTING_KEY, mealSittings, type SittingFood } from '../daily/mealSittings'

/** One sitting's name as the browser reads it. */
export interface MealName {
  /** The day, yyyy-MM-dd. */
  day: string
  /** The Diary's row key of the sitting: `food:<slot>:<HH:MM>`, or `food:<slot>`. */
  sitting: string
  /** The name shown: the owner's when `source` is 'owner', else the AI's. */
  name: string
  source: 'ai' | 'owner'
  /** The AI's last name for the sitting (kept under the owner's, so "Use the AI's name" can put it back); null: none. */
  aiName: string | null
}

/** The names of a range of days, by `mealNameKey(day, sitting)`. */
export type MealNameIndex = ReadonlyMap<string, MealName>

/** The columns the app reads, by name. */
export const MEAL_NAME_COLUMNS = 'day, sitting, name, source, ai_name'

const DAY = /^\d{4}-\d{2}-\d{2}$/
// Control characters, and the zero-width and text-direction marks: they draw nothing and can hide or reorder words.
// eslint-disable-next-line no-control-regex -- control characters are exactly what a name may not hold
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

export const mealNameKey = (day: string, sitting: string): string => `${day} ${sitting}`

const nameOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' && [...v].length <= MEAL_NAME_MAX && !HIDDEN.test(v) ? v : null

/** One row of the database's answer, or null when it is not one. */
export function readMealName(raw: unknown): MealName | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const name = nameOrNull(r.name)
  if (typeof r.day !== 'string' || !DAY.test(r.day) || typeof r.sitting !== 'string' || !SITTING_KEY.test(r.sitting) || !name) return null
  if (r.source !== 'ai' && r.source !== 'owner') return null
  return { day: r.day, sitting: r.sitting, name, source: r.source, aiName: nameOrNull(r.ai_name) }
}

export function readMealNames(raw: unknown): Map<string, MealName> {
  const out = new Map<string, MealName>()
  for (const row of Array.isArray(raw) ? raw : []) {
    const n = readMealName(row)
    if (n) out.set(mealNameKey(n.day, n.sitting), n)
  }
  return out
}

/**
 * What the owner typed, as it is saved: the spaces around it trimmed, nothing else changed (the owner's words are saved
 * as typed). '' means "use the AI's name again". Null when it can't be saved: over 80 characters, or a line break, a
 * tab or an invisible mark in it (the database refuses those too).
 */
export function typedMealName(text: string): string | null {
  const t = text.trim()
  if (!t) return ''
  return [...t].length <= MEAL_NAME_MAX && !HIDDEN.test(t) ? t : null
}

/** The name before a rename, as meal_name_set answers it: { name, source } or null (there was none). */
export function readNameBefore(raw: unknown): { name: string; source: 'ai' | 'owner' } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const name = nameOrNull(r.name)
  return name && (r.source === 'ai' || r.source === 'owner') ? { name, source: r.source } : null
}

/** What the Undo of a rename sends: the owner's name before, or '' (back to the AI's name, or no name). */
export function undoNameOf(before: { name: string; source: 'ai' | 'owner' } | null): string {
  return before?.source === 'owner' ? before.name : ''
}

/** One sitting of a meal as Food · Today lists it under its name. */
export interface NamedSitting<M> { key: string; time: string; items: M[]; name: MealName | null }

/**
 * A meal's eaten foods split into their sittings (the Diary's rule, mealSittings), each with its name, and the planned
 * rows apart (a plan is not eaten, so it has no sitting). Null when nothing in the meal has a name — or it is a
 * meal that is never named (Supplement): the screen then lists the foods as it always did.
 */
export function slotSittings<M extends SittingFood & { source: 'plan' | 'log' }>(day: string, slot: string, meals: readonly M[], names: MealNameIndex): { sittings: NamedSitting<M>[]; planned: M[] } | null {
  if (!NAMED_MEAL_SLOTS.includes(slot) || names.size === 0) return null
  const sittings = mealSittings(slot, meals.filter(m => m.source === 'log')).map(s => ({ key: s.key, time: s.time, items: s.items, name: names.get(mealNameKey(day, s.key)) ?? null }))
  if (!sittings.some(s => s.name)) return null
  return { sittings, planned: meals.filter(m => m.source !== 'log') }
}
