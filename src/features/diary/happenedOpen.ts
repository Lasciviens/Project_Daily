import type { MealName } from '../recipes/mealNames'

/** What tapping a "What happened" row opens (HappenedList): the media popup by TMDB id, a Shop thing, a Hevy
 *  workout's session, an Apple Health workout, a task, a training task's session, a slot, a repeat's day, a book, a
 *  meal's name (its rename popup), or a page of the app (`to`: a path our own code builds, never a stored value). The
 *  same for Personal → Diary and the Month tab's picked day. */
export type HappenedOpen =
  | { kind: 'media'; tmdbId: number; mediaType: 'movie' | 'tv' }
  | { kind: 'shop-item'; id: string }
  | { kind: 'workout'; id: string }
  | { kind: 'health-workout'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'training-task'; taskId: string }
  | { kind: 'plan-block'; blockId: string }
  | { kind: 'repeat-day'; id: string; date: string }
  | { kind: 'book'; id: string }
  | { kind: 'page'; to: string }
  /** A meal sitting's name (229): the rename popup (MealNameSheet), the same as on Food. */
  | { kind: 'meal-name'; day: string; sitting: string; name: MealName | null }
