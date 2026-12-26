import type { TMDBPersonCredit, TMDBPersonHit } from './api/peopleApi'
import { searchWords } from './librarySearch'
import { followRejectReason } from './trakt/followRules'
import { typesOf } from './typePick'
import type { MediaType, TypePick } from './types'

// People in Media: which of TMDB's people a search means, and what a person's page lists. Pure (scripts/verify-media-people.cjs).

// ── Who a search means ──────────────────────────────────────────────────────

/** Words that can be somebody's name: letters only, four at least. A year, a sign or two letters is not worth a question. */
export const canBeName = (query: string) => /^[\p{L}\p{M}\s.'’-]+$/u.test(query.trim()) && query.replace(/[^\p{L}]/gu, '').length >= 4

/** How many people voted on what a person is known for: strangers have next to none. */
const votesOf = (p: TMDBPersonHit) => (p.known_for ?? []).reduce((n, t) => n + (t.vote_count ?? 0), 0)
/** One word is a name only for somebody widely known ("nolan", "zendaya"). */
const KNOWN_BY_ONE = 1000
/** Two words that match a name: still not a namesake nobody has seen. */
const KNOWN_BY_NAME = 50
const MOST = 6

/** A title found beside them: its name and how many voted on it. */
export interface NamedTitle { title: string; votes: number }

/**
 * The people the words name, in TMDB's order: every word begins a word of the name — a single word is one of its words
 * whole. No row of strangers: somebody counts by the votes on what they are known for, and not at all where a title by
 * that very name is known better ("dune", "Jackie Brown").
 */
export function peopleFor(query: string, hits: readonly TMDBPersonHit[], titles: readonly NamedTitle[]): TMDBPersonHit[] {
  const words = searchWords(query)
  if (!canBeName(query) || words.length === 0) return []
  const one = words.length === 1, whole = words.join(' ')
  const better = Math.max(0, ...titles.filter(t => searchWords(t.title).join(' ') === whole).map(t => t.votes))
  return hits.filter(p => {
    if (!Number.isSafeInteger(p.id) || p.id <= 0 || typeof p.name !== 'string') return false
    const name = searchWords(p.name), votes = votesOf(p)
    return votes > better && (one ? name.includes(whole) && votes >= KNOWN_BY_ONE : words.every(w => name.some(n => n.startsWith(w))) && votes >= KNOWN_BY_NAME)
  }).slice(0, MOST)
}

const JOB: Record<string, string> = { Acting: 'Actor', Directing: 'Director', Writing: 'Writer', Production: 'Producer', Creator: 'Creator' }
/** What they do, in one word ("Actor" for every gender); null when TMDB doesn't say. */
export const jobOf = (department: string | null | undefined): string | null => (department ? JOB[department] ?? department : null)
export const initialsOf = (name: string) => name.split(/\s+/).map(n => n[0] ?? '').join('').slice(0, 2).toUpperCase()

// ── A person's page ─────────────────────────────────────────────────────────

export type Role = 'acting' | 'directing' | 'writing'
export const ROLES: readonly Role[] = ['acting', 'directing', 'writing']
export interface PersonTitle {
  tmdbId: number
  type: MediaType
  title: string
  posterPath: string | null
  /** yyyy-MM-dd; null: announced without a day. */
  date: string | null
  language: string | null
  votes: number
  /** A show: how many episodes. */
  episodes: number | null
}
export type Filmography = Record<MediaType, Record<Role, PersonTitle[]>>

/** Not a role though TMDB lists it: talk shows and the news, whatever the character says. */
const TALK = [10763, 10767]
/** What a credit is, or null for one that is none of these. `followRules` says what is not a role and not a feature. */
function roleOf(c: TMDBPersonCredit, crew: boolean): Role | null {
  const type = c.media_type
  if (type !== 'movie' && type !== 'tv') return null
  const role: Role | null = !crew ? 'acting' : c.job === 'Director' ? 'directing' : c.department === 'Writing' || c.job === 'Creator' ? 'writing' : null
  if (!role || (type === 'tv' && (c.genre_ids ?? []).some(g => TALK.includes(g)))) return null
  // The rules are written for films; a show is judged by the same ones on its own date.
  const as = { ...c, media_type: null, release_date: type === 'tv' ? c.first_air_date : c.release_date }
  return followRejectReason(as, role === 'acting' ? 'actor' : role === 'directing' ? 'director' : 'writer') === null ? role : null
}

/** Every film and show of a person by role, each once (a second character or job in the same title is the same title). */
export function filmography(credits: { cast?: readonly TMDBPersonCredit[]; crew?: readonly TMDBPersonCredit[] } | null | undefined): Filmography {
  const out: Filmography = { movie: { acting: [], directing: [], writing: [] }, tv: { acting: [], directing: [], writing: [] } }
  const seen = new Map<string, PersonTitle>()
  for (const [rows, crew] of [[credits?.cast ?? [], false], [credits?.crew ?? [], true]] as const) for (const c of rows) {
    const role = roleOf(c, crew), title = c.media_type === 'tv' ? c.name : c.title
    if (!role || !Number.isSafeInteger(c.id) || c.id <= 0 || typeof title !== 'string' || !title) continue
    const key = `${c.media_type}:${role}:${c.id}`, before = seen.get(key)
    if (before) { before.episodes = Math.max(before.episodes ?? 0, c.episode_count ?? 0) || null; continue }
    const t: PersonTitle = {
      tmdbId: c.id, type: c.media_type, title, posterPath: c.poster_path ?? null, date: (c.media_type === 'tv' ? c.first_air_date : c.release_date) || null,
      language: c.original_language ?? null, votes: c.vote_count ?? 0, episodes: c.episode_count ?? null,
    }
    seen.set(key, t)
    out[c.media_type][role].push(t)
  }
  return out
}

export type PersonSort = 'known' | 'new'
/** A show they were in for an episode or two is no more than a guest part, however famous the show. */
const guest = (t: PersonTitle) => t.type === 'tv' && (t.episodes ?? 0) < 3
export const sortTitles = (titles: readonly PersonTitle[], by: PersonSort): PersonTitle[] => [...titles].sort(by === 'known'
  ? (a, b) => Number(guest(a)) - Number(guest(b)) || b.votes - a.votes || a.title.localeCompare(b.title)
  // Announced without a day is the newest of all.
  : (a, b) => (b.date ?? '9999').localeCompare(a.date ?? '9999') || b.votes - a.votes)

/** What they did in a role, of one type or of both. */
export const titlesIn = (f: Filmography, pick: TypePick, role: Role): PersonTitle[] => typesOf(pick).flatMap(t => f[t][role])
const mostIn = (f: Filmography, pick: TypePick) => ROLES.reduce((best, r) => (titlesIn(f, pick, r).length > titlesIn(f, pick, best).length ? r : best))
/** The role another type opens on: the open one, where there is any of it; else the one there is most of. */
export const roleIn = (f: Filmography, pick: TypePick, role: Role): Role => (titlesIn(f, pick, role).length > 0 ? role : mostIn(f, pick))
/** Whether there are titles of this type at all: with both, the switch is there. */
export const hasType = (f: Filmography, pick: TypePick) => titlesIn(f, pick, mostIn(f, pick)).length > 0

/** What TMDB knows them for, if there is any of it, as films or as shows, whichever is more; else whatever there is most of. */
export function openingRole(f: Filmography, department: string | null | undefined): { type: MediaType; role: Role } {
  const wanted: Role | null = department === 'Acting' ? 'acting' : department === 'Directing' ? 'directing' : department === 'Writing' || department === 'Creator' ? 'writing' : null
  const all = (['movie', 'tv'] as const).flatMap(type => ROLES.map(role => ({ type, role, n: f[type][role].length })))
  const most = (list: typeof all) => list.reduce((best, x) => (x.n > best.n ? x : best))
  const own = wanted && most(all.filter(x => x.role === wanted))
  const { type, role } = own && own.n > 0 ? own : most(all)
  return { type, role }
}

/** What the page opens on: that — with their films and shows together when the switch was last set to All on this device (`last`) and they have both. */
export function openingOn(f: Filmography, department: string | null | undefined, last: TypePick | null): { type: TypePick; role: Role } {
  const own = openingRole(f, department)
  return last === 'all' && hasType(f, 'movie') && hasType(f, 'tv') ? { ...own, type: 'all' } : own
}

/** Of what is out: how many are watched. */
export function seenOf(titles: readonly PersonTitle[], watched: (t: PersonTitle) => boolean, today: string): { seen: number; out: number; coming: number } {
  const out = titles.filter(t => t.date != null && t.date <= today)
  return { seen: titles.filter(watched).length, out: out.length, coming: titles.length - out.length }
}
