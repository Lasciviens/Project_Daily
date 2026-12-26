// Items added here that the database doesn't have yet (keptQuickAdd): each shows in its lists under its tap's id, which is
// no task's id there. An action on one, or its screen, would find nothing — so they ask here first and say so.
const ids = new Set<string>()

export const noteUnsent = (id: string): void => { ids.add(id) }
/** For good: the stored item comes with an id of its own. */
export const isUnsent = (id: string): boolean => ids.has(id)

export const UNSENT_TEXT = 'Not saved yet — change it once it’s sent'
