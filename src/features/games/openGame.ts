import { entityModal } from '../../shared/modals'

/**
 * Opens a game's popup — from the Library, the Queue, Stats, Fix, a plan. `sequence` answers the ids of the list it is
 * opened from, in its on-screen order: the popup's previous / next.
 */
export function openGame(id: string, sequence?: () => readonly string[]): void {
  entityModal.open({ kind: 'game', id, sequence })
}
