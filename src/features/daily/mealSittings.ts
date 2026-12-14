// A meal's sittings: the one rule that splits a meal's eaten foods into the times they were eaten (the Diary's row of a
// meal, Food's named meals, the nightly AI's meal names). Foods of one meal logged within MEAL_GAP_MINUTES of each other
// are one sitting, at its first time (a breakfast tapped in over a few minutes is one); a longer gap starts another (a
// 10:30 and a 16:05 snack). A food with no time (a log from before migration 181) is the meal's untimed sitting.
//
// A sitting's key is the Diary's row key: `food:<slot>:<HH:MM>`, or `food:<slot>` for the untimed one. `meal_names`
// (migration 229) stores a name per (day, key), and the `claude` function sends the same keys to the model (the build
// script copies these declarations into it: `<diary-shared>`). Import-free, so both copies run the same text
// (scripts/verify-meal-names.cjs compares this with the Diary's rows and the function's copy).

/** Foods of one meal logged this close together are one sitting. */
export const MEAL_GAP_MINUTES = 60

/** The meals a sitting can be named in (a supplement's line is a dose, never a meal). */
export const NAMED_MEAL_SLOTS: readonly string[] = ['breakfast', 'lunch', 'dinner', 'snack']

/** A sitting key as stored and sent: `food:dinner:18:30`, or `food:dinner` with no time. The database checks the same. */
export const SITTING_KEY = /^food:(breakfast|lunch|dinner|snack)(:([01][0-9]|2[0-3]):[0-5][0-9])?$/

/** A meal's name: at most this many characters. */
export const MEAL_NAME_MAX = 80

/** A food line as the sittings read it: only its time of eating (181, "HH:MM[:SS]"). */
export interface SittingFood { eaten_time?: string | null }

export interface MealSitting<M> {
  /** `food:<slot>:<HH:MM>`, or `food:<slot>` (the untimed foods). */
  key: string
  slot: string
  /** "HH:MM" of the first food, or '' for the untimed sitting. */
  time: string
  items: M[]
}

/** "HH:MM" of a food's time (foodLogUtils.eatenTimeLabel's rule), or null when it has none. */
export function sittingTime(t: string | null | undefined): string | null {
  return typeof t === 'string' && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : null
}

export function sittingKey(slot: string, time: string): string {
  return time ? `food:${slot}:${time}` : `food:${slot}`
}

/** One meal's foods as its sittings, in time order; the untimed foods last. */
export function mealSittings<M extends SittingFood>(slot: string, items: readonly M[]): MealSitting<M>[] {
  const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
  const out: MealSitting<M>[] = []
  const timed = items
    .map(m => ({ m, t: sittingTime(m.eaten_time) }))
    .filter((x): x is { m: M; t: string } => x.t !== null)
    .sort((a, b) => minutes(a.t) - minutes(b.t))
  let last = -Infinity
  for (const { m, t } of timed) {
    const at = minutes(t)
    if (out.length && at - last <= MEAL_GAP_MINUTES) out[out.length - 1].items.push(m)
    else out.push({ key: sittingKey(slot, t), slot, time: t, items: [m] })
    last = at
  }
  const untimed = items.filter(m => sittingTime(m.eaten_time) === null)
  if (untimed.length) out.push({ key: sittingKey(slot, ''), slot, time: '', items: [...untimed] })
  return out
}
