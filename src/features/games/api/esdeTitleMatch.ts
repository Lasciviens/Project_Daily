// "The same game": one title rule for the Duplicates list and for the handheld sync (owner, 23.12.2026: "If there
// is a duplicate it should match and merge with the one comes from Odin syncs"). Pure and import-free.
//
// The block below is GENERATED into supabase/functions/esde-sync/index.ts by scripts/sync-esde-title-shared.mjs
// (edge functions are self-contained: AGENTS.md). Edit it here, then run the script; `--check` runs with the other
// verify scripts (scripts/verify-esde-title-match.cjs), which also run the function's own copy.

// <esde-title-match>
/** A title longer than this is never compared: the tag pattern below is slow on a long run of unclosed brackets. */
const TITLE_MATCH_MAX = 300

/**
 * "The Legend of Zelda: Ocarina of Time (USA) [!]" → "legend of zelda ocarina of time".
 * '' means "never the same as anything": a title over 300 characters, one that is only tags or symbols, and one
 * with a letter the rule cannot fold to a–z (ゼルダ, Ω, ø) — dropping such letters would make "ドラゴンクエスト III"
 * and "ファイナルファンタジー III" both read "iii".
 */
export function normalizeTitle(title: string): string {
  if (title.length > TITLE_MATCH_MAX) return ''
  const folded = title
    // Before NFKD, which would spell ™ out as the letters "TM".
    .replace(/[™®©]/g, '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
  if (/[^a-z\P{L}]/u.test(folded)) return ''
  return folded
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(the|a|an) /, '')
    .trim()
}

/**
 * A copy that is not the original game, by its bracket tags: a hack, homebrew, an aftermarket or pirate release, an
 * unlicensed one ("Unl"), a prototype ("Proto"), a beta, a demo or a sample. Such a title is never matched to the
 * original automatically — not by the sync, not as a "sure" duplicate (the lead's decision, 24.12.2026); it still
 * reads as the same title in the ordinary Duplicates group, where the owner compares one pair at a time. Region,
 * revision, disc and translation tags are not on this list: those are the same game.
 */
const OFFSHOOT_TAG = /\b(?:hack(?:ed)?|homebrew|aftermarket|pirate[d]?|unl|unlicensed|proto(?:type)?|beta|demo|sample)\d*\b/i
export function isOffshootTitle(title: string): boolean {
  if (title.length > TITLE_MATCH_MAX) return false
  const tags = title.match(/[([{][^)\]}]*[)\]}]/g) ?? []
  return tags.some(tag => OFFSHOOT_TAG.test(tag))
}

/** A system as anyone wrote it ("snes", "SNES", "Wii U") → lower-case letters and digits. */
export function titleMatchSystem(system: unknown): string {
  return typeof system === 'string' ? system.toLowerCase().replace(/[^a-z0-9]/g, '') : ''
}

export interface TitleMatchGame { id: unknown; title: unknown; library: unknown; play_status: unknown }
export interface TitleMatchVariant { game_id: unknown; system: unknown; esde_system: unknown; esde_path: unknown; esde_favorite: unknown }
/** What the sync does with one file it has not seen: `attach` it to an existing game as one more variant, or `create` a game for it. */
export type TitleMatchPlan = { do: 'attach'; gameId: string } | { do: 'create' }

/**
 * For each new file: which of the account's OWN games receives it. The title and the system come from the device and
 * are input: they only ever choose among `games` (the caller reads those for one account) — nothing of them is
 * written by this choice.
 *
 * A game matches when it is a retro game that is not hidden, its title reads the same after `normalizeTitle`, and one
 * of its variants is on the same system (the ES-DE folder, or the name the variant carries). Exactly one match that
 * has no file of the Odin on that system yet → attach. Anything else → create.
 * Two files the Odin sent are two games, also in one batch (owner, 25.12.2026: "News about duplicate. If Odin has sent
 * duplicate it should stay as duplicate and do not merge it."). A file is the Odin's when its favorite flag was reported
 * (240): the earlier handheld's never was. A title that normalizes to
 * nothing (only tags or symbols, a letter the rule cannot fold to a–z, over 300 characters) never matches, and
 * neither does a hack, prototype, beta or the like (`isOffshootTitle`) — as the new file or as the game in the library.
 */
export function planTitleMatches(
  entries: readonly { system: string; name: string }[],
  games: readonly TitleMatchGame[],
  variants: readonly TitleMatchVariant[],
): TitleMatchPlan[] {
  const systemsOf = new Map<string, Set<string>>()
  const odinHas = new Set<string>()
  const place = (gameId: string, system: string) => JSON.stringify([gameId, system])
  for (const v of variants) {
    if (typeof v.game_id !== 'string') continue
    const set = systemsOf.get(v.game_id) ?? new Set<string>()
    const fromOdin = typeof v.esde_path === 'string' && v.esde_path !== '' && v.esde_favorite != null
    for (const s of [titleMatchSystem(v.esde_system), titleMatchSystem(v.system)]) {
      if (!s) continue
      set.add(s)
      if (fromOdin) odinHas.add(place(v.game_id, s))
    }
    systemsOf.set(v.game_id, set)
  }
  const byTitle = new Map<string, string[]>()
  for (const g of games) {
    if (typeof g.id !== 'string' || typeof g.title !== 'string') continue
    if (g.library !== 'retro' || g.play_status === 'hidden' || isOffshootTitle(g.title)) continue
    const title = normalizeTitle(g.title)
    if (!title) continue
    const list = byTitle.get(title)
    if (list) list.push(g.id); else byTitle.set(title, [g.id])
  }
  return entries.map((e): TitleMatchPlan => {
    const title = normalizeTitle(e.name), system = titleMatchSystem(e.system)
    if (!title || !system || isOffshootTitle(e.name)) return { do: 'create' }
    const found = (byTitle.get(title) ?? []).filter(id => systemsOf.get(id)?.has(system))
    if (found.length !== 1 || odinHas.has(place(found[0], system))) return { do: 'create' }
    // From here on this game has its file: the next one of the same title in this batch is another copy.
    odinHas.add(place(found[0], system))
    return { do: 'attach', gameId: found[0] }
  })
}
// </esde-title-match>
