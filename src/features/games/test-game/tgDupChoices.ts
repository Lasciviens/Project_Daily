import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// What the owner chose in Advanced → Duplicates, per duplicate group, on this device: the copy to keep instead of
// the rule's ("Keep") and whether the group is left out of Merge all ("Take out"). Remembered until the group is
// merged or is no longer a duplicate (the list drops what it no longer shows).
//
// Its own small store and key, not the page's 'test-game-ui-v1': a choice names games of one account, so signing
// out removes it (src/security/accountState.ts names this key), and the page's view settings stay.

export const DUP_CHOICES_KEY = 'lasci.games.dupChoices'

export interface DupChoice { keep?: string; out?: boolean }

interface DupChoicesState {
  choices: Record<string, DupChoice>
  /** Merges `patch` into the group's choice; a choice with nothing left in it is dropped. */
  choose: (groupKey: string, patch: DupChoice) => void
  /** Drops every choice whose group is not in `live` (merged, or no longer a duplicate). */
  keepOnly: (live: readonly string[]) => void
}

/** Pure: the choices with one group's patched (scripts/verify-tg-sure-duplicates.cjs). */
export function patchChoice(choices: Record<string, DupChoice>, groupKey: string, patch: DupChoice): Record<string, DupChoice> {
  const next = { ...choices[groupKey], ...patch }
  const rest = Object.fromEntries(Object.entries(choices).filter(([k]) => k !== groupKey))
  return next.keep || next.out ? { ...rest, [groupKey]: { ...(next.keep ? { keep: next.keep } : {}), ...(next.out ? { out: true } : {}) } } : rest
}

/** Pure: only the choices of groups that still exist; the same object when nothing goes. */
export function liveChoices(choices: Record<string, DupChoice>, live: readonly string[]): Record<string, DupChoice> {
  const keep = new Set(live)
  const kept = Object.entries(choices).filter(([k]) => keep.has(k))
  return kept.length === Object.keys(choices).length ? choices : Object.fromEntries(kept)
}

export const useDupChoices = create<DupChoicesState>()(
  persist(
    set => ({
      choices: {},
      choose: (groupKey, patch) => set(s => ({ choices: patchChoice(s.choices, groupKey, patch) })),
      keepOnly: live => set(s => { const choices = liveChoices(s.choices, live); return choices === s.choices ? s : { choices } }),
    }),
    { name: DUP_CHOICES_KEY, version: 1, partialize: s => ({ choices: s.choices }) },
  ),
)
