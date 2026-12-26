// The one change a block review tries: its shape as it is stored (training_reviews.change, 250), its words, and what
// Hevy is asked for it. Pure; verify-block-review.
//
// The stored copy is only shown and compared. What goes to Hevy is built from the review on the screen, and Undo from
// Hevy's own answer to that write: never from a row read back.

export type ReviewChangeKind = 'rest' | 'move' | 'set' | 'easy' | 'drop'

export interface ReviewChange {
  kind: ReviewChangeKind
  exercise_template_id: string
  /** The routine it is changed in. */
  routine_id: string
  /** The exercise's and the routine's names, as shown when it was decided. */
  exercise: string
  routine: string
  /** The old and the new value: the rest in seconds, the place (0 = first), the number of sets; null for the other two. */
  from: number | null
  to: number | null
}

/** `hevy-api`'s change_routine: one change in one routine. `expect`: only while Hevy still has this value. */
export type RoutineChange =
  | { kind: 'rest'; exercise_template_id: string; seconds: number; expect?: number }
  | { kind: 'move'; exercise_template_id: string; to: number; expect?: number }
  | { kind: 'add_set'; exercise_template_id: string; expect?: number }
  | { kind: 'drop_last_set'; exercise_template_id: string; expect_sets: number }

export type NotChanged = 'gone' | 'twice' | 'changed' | 'superset' | 'same'
/** `before`: the old rest, the old place or the old number of working sets. */
export interface RoutineChangeAnswer { changed: boolean; before: number | null; why?: NotChanged }

const KINDS: readonly ReviewChangeKind[] = ['rest', 'move', 'set', 'easy', 'drop']
const text = (v: unknown, max: number): v is string => typeof v === 'string' && /\S/.test(v) && v.length <= max
const amount = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0)

/** A stored change, checked where it comes in; null for anything else. */
export function readReviewChange(raw: unknown): ReviewChange | null {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Record<string, unknown>
  if (!KINDS.includes(c.kind as ReviewChangeKind) || !text(c.exercise_template_id, 100) || !text(c.routine_id, 100)) return null
  if (!text(c.exercise, 200) || !text(c.routine, 200) || !amount(c.from) || !amount(c.to)) return null
  return {
    kind: c.kind as ReviewChangeKind, exercise_template_id: c.exercise_template_id, routine_id: c.routine_id,
    exercise: c.exercise, routine: c.routine, from: c.from, to: c.to,
  }
}

/** What Hevy is asked; null for the two it is not asked for (an easy week, dropping an exercise). */
export function hevyChangeOf(c: ReviewChange): RoutineChange | null {
  const exercise_template_id = c.exercise_template_id
  const expect = c.from == null ? {} : { expect: c.from }
  if (c.kind === 'rest' && c.to != null) return { kind: 'rest', exercise_template_id, seconds: c.to, ...expect }
  if (c.kind === 'move' && c.to != null) return { kind: 'move', exercise_template_id, to: c.to, ...expect }
  if (c.kind === 'set') return { kind: 'add_set', exercise_template_id, ...expect }
  return null
}

/** The rests hevy-api writes, in seconds. */
const REST_MIN = 30, REST_MAX = 600

/** Undo of a change Hevy made: the old value back, only while Hevy still has the new one. Null when there is nothing to
 *  put back, or the old rest is one that can't be written (none, or outside 30 s – 10 min). */
export function hevyUndoOf(done: RoutineChange, answer: RoutineChangeAnswer): RoutineChange | null {
  const { exercise_template_id } = done
  if (!answer.changed || answer.before == null) return null
  if (done.kind === 'rest') return answer.before < REST_MIN || answer.before > REST_MAX ? null : { kind: 'rest', exercise_template_id, seconds: answer.before, expect: done.seconds }
  if (done.kind === 'move') return { kind: 'move', exercise_template_id, to: answer.before, expect: done.to }
  if (done.kind === 'add_set') return { kind: 'drop_last_set', exercise_template_id, expect_sets: answer.before + 1 }
  return null
}

const restWords = (seconds: number): string => {
  const m = Math.floor(seconds / 60), s = seconds % 60
  return m === 0 ? `${s} s` : s === 0 ? `${m} min` : `${m} min ${s} s`
}

/** The card's big line. */
export function changeTitle(c: ReviewChange): string {
  switch (c.kind) {
    case 'rest': return `${c.exercise}: rest ${restWords(c.to ?? 0)}`
    case 'move': return `${c.exercise}: do it first`
    case 'set': return `${c.exercise}: one more set`
    case 'easy': return 'One easy week'
    case 'drop': return `${c.exercise}: drop it?`
  }
}

/** The same change inside a sentence ("Trying since 28.12.2026: …"). */
export function changeWords(c: ReviewChange): string {
  switch (c.kind) {
    case 'rest': return `${c.exercise}, rest ${restWords(c.to ?? 0)}`
    case 'move': return `${c.exercise} first`
    case 'set': return `${c.exercise}, one more set`
    case 'easy': return 'an easy week'
    case 'drop': return `${c.exercise} dropped`
  }
}

/** Why Hevy was not changed, and what to do. */
export const NOT_CHANGED: Record<Exclude<NotChanged, 'same'>, string> = {
  gone: 'Nothing changed: the exercise is no longer in this routine in Hevy. Press Sync (Training → Log), then look here again.',
  twice: 'Nothing changed: the exercise is in this routine twice in Hevy.',
  changed: 'Nothing changed: the routine was edited in Hevy since. Press Sync (Training → Log), then look here again.',
  superset: 'Nothing changed: the exercise is in a superset in Hevy, so it can’t move alone.',
}
