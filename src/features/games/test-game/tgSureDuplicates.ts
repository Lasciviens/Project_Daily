import { isOffshootTitle, normalizeTitle } from '../api/esdeTitleMatch'
import { NO_PLATFORM, STATUS_TEXT, type TgStatusFilter } from './testGameModel'
import { mergeFields, type MergeGame } from './tgMergeModel'
import { allFromOdin, hasOdinFile, type OdinVariant } from './tgOdinFile'

export { hasOdinFile }

// The sure duplicates (the same game twice on one platform) and which copy is kept. Pure
// (scripts/verify-tg-sure-duplicates.cjs); the Duplicates list and the Compare & merge popup render what this says.
//
// The owner's rule for the kept copy (24.12.2026): "If Odin has sent a file about that game and it exists then it
// wins the duplicate merge process. If there are no Odin file than the one that have more data wins. If they are
// identical just merge them." And of 25.12.2026: "News about duplicate. If Odin has sent duplicate it should stay as
// duplicate and do not merge it." (tgOdinFile.ts).

// ─── Which copies are the same game ──────────────────────────────────────────

export interface SureListGame { id: string; title: string; library: string; platformKey: string; hidden?: boolean; platforms?: readonly OdinVariant[] }
export interface SureGroup<G extends SureListGame = SureListGame> {
  /** Stable while the group has the same title and platform. */
  key: string
  games: G[]
  /** How many copies a merge would take away: the Odin's own stay, however many it sent. */
  extra: number
}

/**
 * Retro games that read as the same title (`normalizeTitle`, the sync's own rule) on the same platform. Hidden
 * games, Steam and PlayStation rows, games without a platform and a hack, prototype, beta or the like
 * (`isOffshootTitle`) are never in it — those stay in the list below, one pair at a time. Neither is a group the Odin
 * sent whole: those copies stay.
 */
export function findSureDuplicates<G extends SureListGame>(games: readonly G[]): SureGroup<G>[] {
  return sameTitleGroups(games).filter(g => !allFromOdin(g.games))
}

/** How many games the Odin sent more than once on one platform: they stay as they are, and the list says so. */
export const countOdinTwins = (games: readonly SureListGame[]): number => sameTitleGroups(games).filter(g => g.games.filter(hasOdinFile).length > 1).length

function sameTitleGroups<G extends SureListGame>(games: readonly G[]): SureGroup<G>[] {
  const m = new Map<string, G[]>()
  for (const g of games) {
    if (g.library !== 'retro' || g.hidden || !g.platformKey || g.platformKey === NO_PLATFORM || isOffshootTitle(g.title)) continue
    const title = normalizeTitle(g.title)
    if (!title) continue
    const key = JSON.stringify([g.platformKey, title])
    const list = m.get(key)
    if (list) list.push(g); else m.set(key, [g])
  }
  return [...m].filter(([, gs]) => gs.length > 1).map(([key, gs]) => ({ key, games: gs, extra: gs.length - Math.max(1, gs.filter(hasOdinFile).length) }))
    .sort((a, b) => a.games[0].title.localeCompare(b.games[0].title) || (a.key < b.key ? -1 : 1))
}

// ─── Which copy is kept ──────────────────────────────────────────────────────

export type KeeperGame = Omit<MergeGame, 'platforms'> & { platforms: (MergeGame['platforms'][number] & OdinVariant)[] }

const filled = (v: unknown) => v != null && !(typeof v === 'string' && v.trim() === '') && !(Array.isArray(v) && v.length === 0)
const positive = (v: unknown) => typeof v === 'number' && v > 0

/** The filled facts of a copy, the owner's own first. "More data" is counted from these. */
export function dataFacts(g: KeeperGame): { own: string[]; other: string[] } {
  const own = [
    g.play_status !== 'backlog' && filled(g.play_status) ? 'status' : null,
    g.rating != null ? 'rating' : null,
    filled(g.play_notes) ? 'notes' : null,
    filled(g.game_log) ? 'log' : null,
    g.play_order != null ? 'queue place' : null,
  ]
  const other = [
    filled(g.ss_jeu_id) ? 'ScreenScraper match' : null,
    g.igdb_id != null ? 'IGDB match' : null,
    filled(g.description) ? 'description' : null,
    filled(g.primary_cover_url) ? 'cover' : null,
    filled(g.genres) ? 'genres' : null,
    g.release_year != null ? 'year' : null,
    [g.play_seconds, g.play_count, g.esde_playtime_seconds, g.esde_playcount].some(positive) ? 'play figures' : null,
  ]
  return { own: own.filter((x): x is string => !!x), other: other.filter((x): x is string => !!x) }
}

export type KeepWhy = 'odin' | 'own' | 'data' | 'same' | 'picked'
export interface KeeperPick { keepId: string; why: KeepWhy; reason: string }

const time = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : Infinity }

/**
 * The copy the rule keeps, and why in a few words. One copy with an Odin file wins. Otherwise (none has one, or
 * several do — then only those are compared, and the others of them stay) the copy with more of the owner's own facts wins, then the one with
 * more facts in all. The same on both: either may stay, so the older one does (then the lower id), which keeps the
 * answer the same on every screen.
 */
export function pickKeeper(copies: readonly KeeperGame[]): KeeperPick {
  const odin = copies.filter(hasOdinFile)
  if (odin.length === 1) return { keepId: odin[0].id, why: 'odin', reason: 'Odin file' }
  const pool = (odin.length > 1 ? odin : copies).map(g => { const f = dataFacts(g); return { g, own: f.own.length, all: f.own.length + f.other.length } })
    .sort((a, b) => b.own - a.own || b.all - a.all || time(a.g.created_at) - time(b.g.created_at) || (a.g.id < b.g.id ? -1 : 1))
  const [best, next] = pool
  const both = odin.length > 1 ? 'Odin file · ' : ''
  if (!next) return { keepId: best.g.id, why: 'same', reason: `${both}same data` }
  if (best.own !== next.own) return { keepId: best.g.id, why: 'own', reason: `${both}more of your own data (${best.own} vs ${next.own})` }
  if (best.all !== next.all) return { keepId: best.g.id, why: 'data', reason: `${both}more data (${best.all} vs ${next.all})` }
  return { keepId: best.g.id, why: 'same', reason: `${both}same data` }
}

// ─── What a merge drops ──────────────────────────────────────────────────────

export interface MergeLoss {
  /** The owner's own work (a rating, a status, a tier, co-op notes): shown as a warning. */
  own: boolean
  text: string
}

const REAL_STATUS = new Set(['playing', 'completed', 'dropped', 'wishlist'])
const statusText = (s: string) => STATUS_TEXT[s as TgStatusFilter] ?? s
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()

/** Text and pictures a merge fills only while the kept game's are empty: the removed copy's own are discarded. */
const NOT_KEPT: [keyof KeeperGame, string][] = [
  ['description', 'description'], ['storyline', 'story'], ['developer', 'developer'], ['publisher', 'publisher'], ['series_name', 'series'],
  ['players', 'players'], ['age_rating', 'age rating'], ['release_year', 'year'], ['primary_cover_url', 'cover'], ['screenshot_url', 'screenshot'],
  ['fanart_url', 'fan art'],
]
const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)

/** The kinds of the owner's own work a loss line can name — the Merge all question lists exactly these. */
export const OWN_LOSS_KINDS = 'a rating, status, tier or co-op notes'

/**
 * What of the removed copy the merge does NOT carry over (tgMergeModel's rules: text and pictures fill only empty
 * fields, the kept rating and status stay, the kept title never changes) — the one wording for the Duplicates list
 * and the Compare & merge popup. Notes and the log are joined, play figures summed and the better queue place kept,
 * so those are never in this list.
 */
export function mergeLosses(keep: KeeperGame, drop: KeeperGame): MergeLoss[] {
  const out: MergeLoss[] = []
  if (keep.rating != null && drop.rating != null && keep.rating !== drop.rating) {
    out.push({ own: true, text: `Rating ${drop.rating}/10 is dropped (kept: ${keep.rating}/10)` })
  }
  if (REAL_STATUS.has(drop.play_status) && keep.play_status !== 'backlog' && keep.play_status !== drop.play_status) {
    out.push({ own: true, text: `Status ${statusText(drop.play_status)} is dropped (kept: ${statusText(keep.play_status)})` })
  }
  if (filled(keep.tier) && filled(drop.tier) && keep.tier !== drop.tier) out.push({ own: true, text: `Tier ${drop.tier} is dropped (kept: ${keep.tier})` })
  if (filled(keep.coop_notes) && filled(drop.coop_notes) && !same(keep.coop_notes, drop.coop_notes)) out.push({ own: true, text: 'Its co-op notes are dropped' })
  if (filled(keep.ss_jeu_id) && filled(drop.ss_jeu_id) && !same(keep.ss_jeu_id, drop.ss_jeu_id)) {
    out.push({ own: false, text: `ScreenScraper match #${String(drop.ss_jeu_id).trim()} is dropped (kept: #${String(keep.ss_jeu_id).trim()})` })
  }
  if (keep.igdb_id != null && drop.igdb_id != null && keep.igdb_id !== drop.igdb_id) out.push({ own: false, text: 'Its IGDB match is dropped' })
  const differs = (f: keyof KeeperGame) => filled(keep[f]) && filled(drop[f])
    && (typeof keep[f] === 'string' && typeof drop[f] === 'string' ? !same(keep[f] as string, drop[f] as string) : keep[f] !== drop[f])
  const notKept = NOT_KEPT.filter(([f]) => differs(f)).map(([, word]) => word)
  if (notKept.length) out.push({ own: false, text: `Its ${listed(notKept)} ${notKept.length === 1 && notKept[0] !== 'players' ? 'is' : 'are'} not kept` })
  // Two spellings of one title ("… (USA)" and "… (Europe)") are not a loss; a different title is.
  const kt = normalizeTitle(keep.title), dt = normalizeTitle(drop.title)
  if (!same(keep.title, drop.title) && (kt === '' || kt !== dt)) out.push({ own: false, text: `The title "${drop.title.trim()}" is not kept` })
  return out
}

// ─── One group's plan ────────────────────────────────────────────────────────

export interface MergeStep { keepId: string; dropId: string; dropTitle: string; losses: MergeLoss[] }
export interface GroupPlan {
  keepId: string
  why: KeepWhy
  reason: string
  /** One merge per removed copy, in the order they run. Each step's losses are judged against the kept game as the
   *  steps before it leave it (a group of three: the second merge meets the result of the first). */
  steps: MergeStep[]
  /** Copies that are neither kept nor merged: the Odin sent them, and so it did the kept one. */
  stays: string[]
}

/** What one press merges — every group's steps, or one group's — and which of them drop something of the owner's own, by title. */
export function mergeBatch(steps: readonly MergeStep[]): { pairs: { keepId: string; dropId: string; title: string }[]; dropping: string[] } {
  return {
    pairs: steps.map(s => ({ keepId: s.keepId, dropId: s.dropId, title: s.dropTitle })),
    dropping: steps.filter(s => s.losses.some(l => l.own)).map(s => s.dropTitle),
  }
}

/** The merges of one group: the rule's keeper, or the copy the owner flipped to (`picked`). Never two files of the Odin into one game. */
export function planGroup(copies: readonly KeeperGame[], picked?: string | null): GroupPlan | null {
  if (copies.length < 2) return null
  const rule = pickKeeper(copies)
  const flipped = !!picked && picked !== rule.keepId && copies.some(c => c.id === picked)
  const keepId = flipped ? picked! : rule.keepId
  let state = copies.find(c => c.id === keepId)!
  const others = copies.filter(c => c.id !== keepId)
    .sort((a, b) => time(a.created_at) - time(b.created_at) || (a.id < b.id ? -1 : 1))
  const steps: MergeStep[] = []
  const stays: string[] = []
  for (const drop of others) {
    if (hasOdinFile(state) && hasOdinFile(drop)) { stays.push(drop.id); continue }
    steps.push({ keepId, dropId: drop.id, dropTitle: drop.title, losses: mergeLosses(state, drop) })
    const hadPrimary = state.platforms.some(p => p.is_primary_variant)
    state = {
      ...mergeFields(state, drop),
      platforms: [...state.platforms, ...drop.platforms.map(p => (hadPrimary ? { ...p, is_primary_variant: false } : p))],
    }
  }
  return { keepId, why: flipped ? 'picked' : rule.why, reason: flipped ? 'your pick' : rule.reason, steps, stays }
}
