import type { HevySyncParts, KeptRoutine } from './hevyAccountModel'

// Hevy listed none at all of something several here are of (24.12.2026): what the Sync asks. Pure
// (scripts/verify-hevy-training.cjs).

/** Hevy listed nothing of a kind several here are of: the sync kept them, and only the owner says they go. */
export const keptByEmptyList = (r: HevySyncParts) => (r.routines_kept?.length ?? 0) > 0 || (r.pinned_notes_kept ?? 0) > 0

const THEN = 'If you didn’t delete them in the Hevy app, keep them: Hevy may just be down.'

/** The question for kept routines ("N routines deleted · Undo" after). The message names up to three. */
export function keptRoutinesQuestion(list: readonly KeptRoutine[]): { title: string; message: string; done: string } {
  const named = list.slice(0, 3).map(r => r.title?.trim() || 'a routine with no name').join(', ')
  const more = list.length > 3 ? ` and ${list.length - 3} more` : ''
  return {
    title: `Remove your ${list.length} routines here too?`,
    message: `Synced, but Hevy listed no routines, so yours were kept: ${named}${more}. ${THEN}`,
    done: `${list.length} routines deleted`,
  }
}

/** The question for kept pinned notes. They are Hevy's own, so there is no Undo: Hevy sends them again if it has them. */
export function keptNotesQuestion(n: number): { title: string; message: string } {
  return { title: `Remove your ${n} pinned notes here too?`, message: `Synced, but Hevy listed no pinned notes, so yours were kept. ${THEN}` }
}
