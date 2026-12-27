import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { qk } from './keys'

// Invalidation by DOMAIN EVENT, not by key: a mutation says what happened
// ("the task graph changed") and every view that shows it refreshes. Each
// group lists roots, so every query under them matches by prefix.
const groups = {
  /** A task or its schedule slot changed. */
  // shop items, wishes and football plans: a deleted task clears their task_id (ON DELETE SET NULL), and a task's
  // link (210) keeps their old back-pointer in step (a wish linked from an idea becomes planned).
  // 211: a done plan buys its wishlist thing (a draft + a notification), fulfils a wish or closes a project phase.
  taskGraph: [qk.tasks.all, qk.schedule.all, qk.shop.items(), qk.wishes.all, qk.football.plans(), qk.notifications.all, qk.projects.phases()],
  schedule: [qk.schedule.all],
  /** Anything in the food diary / plan / targets / water. A supplement dose is
   *  taken while its diary line exists (160), so its doses refresh too — and a
   *  taken dose archives its reminder notice (217), so the bell does. */
  nutrition: [qk.foodLog.all, qk.mealPlan.all, qk.water.all, qk.dayTargets.all, qk.dayTargets.profiles, qk.health.cutDiaryAll, qk.supplements.all, qk.notifications.all],
  recipes: [qk.recipes.all, qk.ingredients.all, qk.mealPlan.all],
  /** An episode was marked (un)watched: progress, next-up, planned blocks, recents. */
  // A watch closes its planned episode's or movie's task (155, 211): the task lists refresh too.
  episodeWatched: [qk.media.watchedAll, qk.media.nextEpisodeAll, qk.media.tv, qk.media.recent(), qk.schedule.all, qk.tasks.all, qk.goals.all],
  media: [qk.media.movies, qk.media.tv, qk.media.watchedAll, qk.media.nextEpisodeAll, qk.media.recent(), qk.tasks.all, qk.goals.all],
  /** Hevy/Strava data changed (a sync, a logged workout, a routine edit):
   *  every Training view, the current program it scopes, and Health (body
   *  measurements feed the bodyweight series). */
  training: [
    qk.hevy.all, qk.hevy.workoutPicturesAll, qk.strava.all, qk.training.all, qk.health.all,
    qk.training.currentProgram, qk.training.exerciseTargets, qk.training.ptAssessments, qk.goals.all,
  ],
  /** After an Ask-AI turn: every table the assistant can write. */
  aiWrite: [
    qk.tasks.all, qk.schedule.all,
    qk.recipes.all, qk.ingredients.all, qk.mealPlan.all, qk.foodLog.all, qk.water.all, qk.dayTargets.all, qk.quickGuess.all, qk.supplements.all,
    qk.health.cutDiaryAll,
    qk.shop.all, qk.projects.all, qk.media.movies, qk.media.tv, qk.media.watchedAll, qk.media.nextEpisodeAll, qk.media.recent(),
    qk.wishes.all, qk.devRequests.all, qk.memory.all, qk.work.all,
    qk.books.library(), qk.books.settings(), qk.training.skipsAll, qk.health.sleepConfirmations, qk.diary.all,
    // Its save_transit_stop / save_transit_route tools.
    qk.transit.stops(), qk.transit.routes(),
    qk.athlete.profile, qk.athlete.limitations, qk.athlete.musclePrefs,
    // Coach mode edits and creates Hevy routines through hevy-api, and the
    // assistant can write the current program / targets / assessments.
    qk.hevy.routines(), qk.training.currentProgram, qk.training.exerciseTargets, qk.training.ptAssessments,
  ],
  /** A Claude job ran (✨): the ledger has a new row and this month's numbers moved. */
  aiLedger: [qk.aiCalls.all, qk.claude.usageAll],
  /** After an Ask AI answer or a Confirm: the chat list and the ledger it wrote. */
  aiChat: [qk.aiChat.all, qk.aiCalls.all, qk.claude.usageAll, qk.aiSuggestions.all],
  /** A weekly report was made or read back: the reports and the ledger (its cost) have new rows. */
  aiReports: [qk.aiReports.all, qk.aiCalls.all, qk.claude.usageAll],
  /** A day's notes were queued (Write / Rewrite): the notes and the ledger (its held cost) have new rows; the meal names follow. */
  aiDayStories: [qk.aiDayStories.all, qk.aiCalls.all, qk.claude.usageAll, qk.mealNames.all],
  /** A meal was named (or its name put back). */
  mealNames: [qk.mealNames.all],
  aiSuggestions: [qk.aiSuggestions.all, qk.aiLearn.corrections()],
  /** Something the AI learned changed (a state, a decision, a save noted, a self-test queued). */
  aiLearn: [qk.aiLearn.all, qk.aiSuggestions.all, qk.aiCalls.all, qk.claude.usageAll],
  aiSuggestLook: [qk.aiSuggestions.all, qk.aiCalls.all, qk.claude.usageAll],
  /** The owner changed an AI setting (the budget, the text log, a job). */
  aiSettings: [qk.claude.settings(), qk.claude.jobSettings(), qk.claude.toolSettings(), qk.claude.chatInstructions()],
  /** A save was undone (Developer → Activity): it can have changed any table,
   *  so every query refreshes (the empty key matches them all). */
  saveUndone: [[] as const],
} satisfies Record<string, readonly QueryKey[]>

export type InvalidationGroup = keyof typeof groups

/** Refreshes every query under the given groups and/or explicit keys. */
export function invalidate(qc: QueryClient, ...targets: Array<InvalidationGroup | QueryKey>) {
  const keys = targets.flatMap(t => (typeof t === 'string' ? groups[t] : [t])) as QueryKey[]
  return Promise.all(keys.map(queryKey => qc.invalidateQueries({ queryKey })))
}

export const INVALIDATION_GROUPS = groups
