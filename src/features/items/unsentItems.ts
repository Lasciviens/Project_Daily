import type { QuickAddTap } from './keptQuickAdd'

// Items added here that the database doesn't have yet (keptQuickAdd): each shows in its lists under its tap's id, which is
// no task's id there. Edit and Delete change the waiting tap itself (useUnsentItem); any other action would find nothing on
// the server, so it asks here first and says so.
const held = new Map<string, { input: QuickAddTap; at: string }>()

/** `waited` is the outbox's own mark: what is kept again goes without it (keptQuickAdd.read). */
export function noteUnsent(id: string, tap: QuickAddTap, at: string): void {
  const input = { ...tap }
  delete input.waited
  held.set(id, { input, at })
}
/** For good: the stored item comes with an id of its own. */
export const isUnsent = (id: string): boolean => held.has(id)
export const unsentItem = (id: string): { input: QuickAddTap; at: string } | null => held.get(id) ?? null

export const UNSENT_TEXT = 'Not sent yet — only Edit and Delete work until then'
/** Its first try may have arrived: only the server knows, so nothing is changed here. */
export const ON_ITS_WAY_TEXT = 'It may be saved already — change it once you’re back online'
export const SENT_TEXT = 'Already sent — open it again to change it'
export const UNSENT_MORE_TEXT = 'Until it’s sent only the title, day, time, length, repeat, area and calendar can change'
