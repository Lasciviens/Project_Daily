// "The same game": one title rule for the Duplicates list and for the handheld sync (owner, 23.12.2026: "If there
// is a duplicate it should match and merge with the one comes from Odin syncs"). Pure and import-free.
//
// The block below is GENERATED into supabase/functions/esde-sync/index.ts by scripts/sync-esde-title-shared.mjs
// (edge functions are self-contained: AGENTS.md). Edit it here, then run the script; `--check` runs with the other
// verify scripts (scripts/verify-esde-title-match.cjs), which also run the function's own copy.

// <esde-title-match>
/** "The Legend of Zelda: Ocarina of Time (USA) [!]" → "legend of zelda ocarina of time" */
export function normalizeTitle(title: string): string {
  return title
    // Before NFKD, which would spell ™ out as the letters "TM".
    .replace(/[™®©]/g, '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(the|a|an) /, '')
    .trim()
}

/** A system as anyone wrote it ("snes", "SNES", "Wii U") → lower-case letters and digits. */
export function titleMatchSystem(system: unknown): string {
  return typeof system === 'string' ? system.toLowerCase().replace(/[^a-z0-9]/g, '') : ''
}

export interface TitleMatchGame { id: unknown; title: unknown; library: unknown; play_status: unknown }
export interface TitleMatchVariant { game_id: unknown; system: unknown; esde_system: unknown }
/**
 * What the sync does with one file it has not seen: `attach` it to an existing game as one more variant, `create`
 * a game for it (as before), or `join` the game another entry of the same batch creates (its place in the list).
 */
export type TitleMatchPlan = { do: 'attach'; gameId: string } | { do: 'create' } | { do: 'join'; entry: number }

/**
 * For each new file: which of the account's OWN games receives it. The title and the system come from the device and
 * are input: they only ever choose among `games` (the caller reads those for one account) — nothing of them is
 * written by this choice.
 *
 * A game matches when it is a retro game that is not hidden, its title reads the same after `normalizeTitle`, and one
 * of its variants is on the same system (the ES-DE folder, or the name the variant carries). Exactly one match →
 * attach. None → create, and a later file of the same batch with the same title and system joins that new game.
 * Several → create, as before: the copies show in Duplicates and the owner decides. A title that normalizes to
 * nothing (only symbols, or a script the rule does not fold) never matches.
 */
export function planTitleMatches(
  entries: readonly { system: string; name: string }[],
  games: readonly TitleMatchGame[],
  variants: readonly TitleMatchVariant[],
): TitleMatchPlan[] {
  const systemsOf = new Map<string, Set<string>>()
  for (const v of variants) {
    if (typeof v.game_id !== 'string') continue
    const set = systemsOf.get(v.game_id) ?? new Set<string>()
    for (const s of [titleMatchSystem(v.esde_system), titleMatchSystem(v.system)]) if (s) set.add(s)
    systemsOf.set(v.game_id, set)
  }
  const byTitle = new Map<string, string[]>()
  for (const g of games) {
    if (typeof g.id !== 'string' || typeof g.title !== 'string') continue
    if (g.library !== 'retro' || g.play_status === 'hidden') continue
    const title = normalizeTitle(g.title)
    if (!title) continue
    const list = byTitle.get(title)
    if (list) list.push(g.id); else byTitle.set(title, [g.id])
  }
  const firstOfBatch = new Map<string, number>()
  return entries.map((e, i): TitleMatchPlan => {
    const title = normalizeTitle(e.name), system = titleMatchSystem(e.system)
    if (!title || !system) return { do: 'create' }
    const found = (byTitle.get(title) ?? []).filter(id => systemsOf.get(id)?.has(system))
    if (found.length === 1) return { do: 'attach', gameId: found[0] }
    if (found.length > 1) return { do: 'create' }
    const key = JSON.stringify([system, title])
    const first = firstOfBatch.get(key)
    if (first !== undefined) return { do: 'join', entry: first }
    firstOfBatch.set(key, i)
    return { do: 'create' }
  })
}
// </esde-title-match>
