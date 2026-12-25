// Which copies the Odin sent. Pure, import-free: the Duplicates list, Merge all, Compare & merge and the Fix tab's
// numbers read it here; the sync has the same rule in api/esdeTitleMatch.ts (planTitleMatches).
//
// Owner, 25.12.2026: "News about duplicate. If Odin has sent duplicate it should stay as duplicate and do not merge it."
// So two copies that both came from the Odin are never merged with each other (the lead's reading: a hand-made or older
// copy of the same game still goes into the Odin's, by the owner's rule of 24.12.2026).

/** What the rule reads of a variant. */
export interface OdinVariant { esde_path?: string | null; esde_favorite?: boolean | null }

/**
 * "Odin has sent a file about that game and it exists": the copy has a variant with an ES-DE file whose favorite
 * flag was reported. Only the Odin's sync sends that flag (migration 240, 21.12.2026) and it sends it with every
 * game, so a file the earlier handheld left behind never has it. "Exists" is what the board can know: the variant is
 * still in the library. The sync never says that a file was deleted from the card afterwards (docs/esde-sync.md).
 */
export function hasOdinFile(g: { platforms?: readonly OdinVariant[] }): boolean {
  return (g.platforms ?? []).some(p => typeof p.esde_path === 'string' && p.esde_path !== '' && p.esde_favorite != null)
}

/** Every copy came from the Odin: nothing here may be merged. */
export const allFromOdin = (games: readonly { platforms?: readonly OdinVariant[] }[]): boolean => games.every(hasOdinFile)
