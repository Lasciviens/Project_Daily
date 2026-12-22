// What one title's TMDB answer says for Norway (the notification center's film and TV panel, 21.12.2026; owner: "Also
// notifications like xxx is not streaming in norway it says; where? is it on cinema? anyhting new on cinema? those
// should show more info when clicked"): its basics, where to watch it, its cinema status, its digital release
// (22.12.2026, the date the `digital_release` notice names), its newest trailer and a show's next episode. Pure (only
// the date format is imported, itself import-free), so scripts/verify-notice-media-panel.cjs runs it as it is.
//
// TMDB's answer is input (AGENTS.md: check data where it enters): every field is read as `unknown` and kept only in
// the shape it must have — text without control characters and of a bounded length, whole numbers in range, a day
// that is a real day, an image path that is a path (never a URL: the screen puts it on TMDB's fixed image host). No
// link from the answer is ever used: the watch page's address is built here from the title's own checked id.
import { formatDate } from '../../shared/utils/dateFormat'

/** The country the owner watches in (TMDB's watch providers and release dates are per country). */
export const TITLE_REGION = 'NO'

export type TitleType = 'movie' | 'tv'

/** A TMDB id: a positive whole number that fits Postgres' integer. */
export const isTmdbId = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0 && x <= 2_147_483_647

/** An image path as TMDB gives it ("/abc.jpg") — the notices' own poster pattern (NOTICE_POSTER, 217's SQL). */
export const TMDB_IMAGE_PATH = /^\/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$/

/** A YouTube video key as TMDB gives it (218's pattern for a stored trailer key). */
export const YOUTUBE_KEY = /^[A-Za-z0-9_-]{6,20}$/

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const int = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null)

/** Text from TMDB as the screen shows it: control, format and private characters out, line breaks and runs of
 *  spaces folded to one space, at most `max` characters (cut with "…"); null when nothing is left. */
export function tmdbText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const t = v.replace(/[\t\n\v\f\r\u0085\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  const chars = [...t]
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : t
}

/** The day of a TMDB date or date-time ("2012-08-28" or "2012-08-28T00:00:00.000Z" → "2012-08-28"): only its day
 *  part, never shifted by a time zone (TMDB's release dates are midnight UTC); null when it isn't a real day. */
export function tmdbDay(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(v)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  return y >= 1870 && y <= 2200 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${m[1]}-${m[2]}-${m[3]}` : null
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

// ── The title's basics ──────────────────────────────────────────────────────

export interface TitleBasics {
  /** The title as TMDB names it (a film's `title`, a show's `name`). */
  name: string | null
  /** The year it came out or first aired ("2026"). */
  year: string | null
  /** TMDB users' average out of 10 (one decimal), only with at least one vote. */
  rating: number | null
  votes: number | null
  /** The summary, plain text (the screen shows its first lines). */
  overview: string | null
  /** The poster's TMDB path. */
  posterPath: string | null
  /** A film's running time in minutes (a plan's length). */
  runtime: number | null
}

export function titleBasics(raw: unknown, type: TitleType): TitleBasics {
  const r = obj(raw) ?? {}
  const day = tmdbDay(type === 'movie' ? r.release_date : r.first_air_date)
  const votes = int(r.vote_count, 0, 100_000_000)
  const avg = typeof r.vote_average === 'number' && Number.isFinite(r.vote_average) && r.vote_average > 0 && r.vote_average <= 10 ? r.vote_average : null
  return {
    name: tmdbText(type === 'movie' ? r.title : r.name, 300),
    year: day ? day.slice(0, 4) : null,
    rating: avg !== null && votes ? Math.round(avg * 10) / 10 : null,
    votes: avg !== null && votes ? votes : null,
    overview: tmdbText(r.overview, 1200),
    posterPath: typeof r.poster_path === 'string' && TMDB_IMAGE_PATH.test(r.poster_path) ? r.poster_path : null,
    runtime: type === 'movie' ? int(r.runtime, 1, 1000) : null,
  }
}

// ── Where to watch ──────────────────────────────────────────────────────────

/** How a service offers the title: a subscription (TMDB's `flatrate`), free (`free`, and `ads`: free with ads), to
 *  rent or to buy. The "Free" group is a builder's decision (21.12.2026), not the owner's: TMDB lists free and
 *  with-ads services beside the three the owner named. */
export type WatchWay = 'subscription' | 'free' | 'rent' | 'buy'

/** The groups' order and words. */
export const WATCH_WAYS: readonly { way: WatchWay; label: string }[] = [
  { way: 'subscription', label: 'Subscription' },
  { way: 'free', label: 'Free' },
  { way: 'rent', label: 'Rent' },
  { way: 'buy', label: 'Buy' },
]

const WAY_KEYS: Record<WatchWay, readonly string[]> = { subscription: ['flatrate'], free: ['free', 'ads'], rent: ['rent'], buy: ['buy'] }

export interface WatchService { id: number; name: string; logoPath: string | null }

/** The countries where-to-watch answers for, in order: Norway, else Turkey, else the US (the title popup's order before
 *  21.12.2026). Any other is never shown. */
export const WATCH_REGIONS = ['NO', 'TR', 'US'] as const
export type WatchRegion = typeof WATCH_REGIONS[number]

export interface WhereToWatch {
  /** False when TMDB's answer has no `watch/providers` part at all (unknown: never "not streaming"). */
  answered: boolean
  /** The country the groups are of: Norway when TMDB lists it; else the first of Turkey and the US it lists; null when
   *  none of them (the title is on no service in those countries). Not Norway means "not streaming in Norway". */
  region: WatchRegion | null
  /** The non-empty groups, in WATCH_WAYS' order, of `region`. */
  groups: { way: WatchWay; services: WatchService[] }[]
}

/** The most services one group lists. */
export const WATCH_SERVICES_MAX = 12

/** Where to watch the title — THE answer, one for the title popup and the notification center's panel
 *  (TitleWatchFacts): Norway's services when TMDB lists Norway, else Turkey's, else the US's (WATCH_REGIONS), grouped by
 *  way, each group by TMDB's `display_priority` (then name), each service once. A service without a readable id or name
 *  is left out; a logo that is not a TMDB path is dropped (the name stays). A country listed with nothing readable is
 *  passed over as if not listed. */
export function whereToWatch(raw: unknown): WhereToWatch {
  const part = obj(obj(raw)?.['watch/providers'])
  if (!part) return { answered: false, region: null, groups: [] }
  const results = obj(part.results)
  for (const region of WATCH_REGIONS) {
    const groups = watchGroups(obj(results?.[region]))
    if (groups.length) return { answered: true, region, groups }
  }
  return { answered: true, region: null, groups: [] }
}

function watchGroups(here: Record<string, unknown> | null): WhereToWatch['groups'] {
  if (!here) return []
  const groups = WATCH_WAYS.map(({ way }) => {
    const listed = WAY_KEYS[way].flatMap(k => arr(here[k]))
      .map(p => {
        const o = obj(p)
        const id = o ? int(o.provider_id, 1, 2_147_483_647) : null
        const name = o ? tmdbText(o.provider_name, 60) : null
        if (!o || id === null || !name) return null
        const logo = typeof o.logo_path === 'string' && TMDB_IMAGE_PATH.test(o.logo_path) ? o.logo_path : null
        const order = typeof o.display_priority === 'number' && Number.isFinite(o.display_priority) ? o.display_priority : 9999
        return { id, name, logoPath: logo, order }
      })
      .filter((s): s is WatchService & { order: number } => s !== null)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    // Each service once: its first place, with a logo from a later entry when the first has none.
    const services: WatchService[] = []
    for (const s of listed) {
      const kept = services.find(x => x.id === s.id)
      if (kept) { kept.logoPath ??= s.logoPath; continue }
      if (services.length < WATCH_SERVICES_MAX) services.push({ id: s.id, name: s.name, logoPath: s.logoPath })
    }
    return { way, services }
  })
  return groups.filter(g => g.services.length > 0)
}

/** TMDB's API gives no prices (the option the owner picked, 21.12.2026 — its description, written by the lead, which
 *  the owner picked, said "with prices where known"): the ways that cost per title say where the price is, never a
 *  made-up one — "Rent and buy: prices on the service"; '' when neither is listed. */
export function pricesNote(w: WhereToWatch): string {
  const rent = w.groups.some(g => g.way === 'rent'), buy = w.groups.some(g => g.way === 'buy')
  const ways = rent && buy ? 'Rent and buy' : rent ? 'Rent' : buy ? 'Buy' : ''
  return ways ? `${ways}: prices on the service` : ''
}

/** TMDB's page of where to watch the title in a country (Norway by default; that page lists JustWatch's link to each
 *  service — TMDB's API gives no per-service links). Built from the title's own checked id and type and a country of
 *  WATCH_REGIONS on TMDB's fixed host — never the `link` in TMDB's answer; null for anything else. */
export function tmdbWatchUrl(type: unknown, id: unknown, region: unknown = TITLE_REGION): string | null {
  const okRegion = typeof region === 'string' && (WATCH_REGIONS as readonly string[]).includes(region)
  return (type === 'movie' || type === 'tv') && isTmdbId(id) && okRegion ? `https://www.themoviedb.org/${type}/${id}/watch?locale=${region}` : null
}

// ── Release dates: the cinema status and the digital release ────────────────

/** TMDB's release types (its reference's table: 1 Premiere, 2 Theatrical (limited), 3 Theatrical, 4 Digital, 5
 *  Physical, 6 TV) — the three read here. */
const RELEASE_LIMITED = 2, RELEASE_THEATRICAL = 3, RELEASE_DIGITAL = 4

/** One country's release days by type, earliest first (a country can list several of one type: a re-release, a second
 *  service); null when TMDB's answer has no `release_dates` part. A country without an entry has none of any type. */
function releaseDays(raw: unknown, region: string): ((type: number) => string[]) | null {
  const part = obj(obj(raw)?.release_dates)
  if (!part) return null
  const entry = arr(part.results).map(obj).find(e => e?.iso_3166_1 === region)
  return type => arr(entry?.release_dates).map(obj)
    .filter(d => d?.type === type).map(d => tmdbDay(d?.release_date)).filter((d): d is string => d !== null).sort()
}

/**
 * How long after its Norwegian cinema date a film still counts as in cinemas when nothing says it left (a builder's
 * decision, 21.12.2026 — a guess, never shown as a fact): TMDB lists when a film opens in cinemas, not when it stops
 * showing, and Norwegian cinemas keep most films well under three months. A digital release in Norway (type 4) or a
 * Norwegian streaming, rent or buy service ends the run earlier.
 */
export const CINEMA_RUN_DAYS = 90

/** unknown: TMDB's answer has no `release_dates` part (never "no date"); none: no Norwegian cinema date; upcoming: it
 *  opens later; now: in cinemas now; past: it was in cinemas. */
export type CinemaState = 'unknown' | 'none' | 'upcoming' | 'now' | 'past'
export interface CinemaStatus { state: CinemaState; date: string | null }

/**
 * A film's Norwegian cinema status (a lead decision, 21.12.2026; the 90 days are the builder's). The cinema date is the
 * earliest Norwegian theatrical release (type 3) — the date the `cinema_date` notice names (218's rule) —, else the
 * earliest limited one (type 2).
 * It is "now" from that day until a Norwegian digital release (type 4) has come, the film is on a Norwegian service
 * (`onServices`: subscription, free, rent or buy) or CINEMA_RUN_DAYS have passed; "past" after that; "upcoming" before.
 */
export function cinemaStatus(raw: unknown, today: string, onServices: boolean, region = TITLE_REGION): CinemaStatus {
  const days = releaseDays(raw, region)
  if (!days) return { state: 'unknown', date: null }
  const date = days(RELEASE_THEATRICAL)[0] ?? days(RELEASE_LIMITED)[0] ?? null
  if (!date) return { state: 'none', date: null }
  if (date > today) return { state: 'upcoming', date }
  const digital = days(RELEASE_DIGITAL)[0] ?? null
  const ended = onServices || (digital !== null && digital <= today) || daysBetween(date, today) >= CINEMA_RUN_DAYS
  return { state: ended ? 'past' : 'now', date }
}

/** The status in words (DD.MM.YYYY); '' while unknown. Only what TMDB says is stated: when it opens or opened — never
 *  "showing now" or "not showing", which the run's end (a guess) can't know. */
export function cinemaWords(s: CinemaStatus): string {
  const d = s.date ? formatDate(s.date) : ''
  switch (s.state) {
    case 'upcoming': return `Opens in cinemas ${d}`
    case 'now': return `In cinemas since ${d}`
    case 'past': return `Opened in cinemas ${d}`
    case 'none': return 'No Norwegian cinema date'
    default: return ''
  }
}

// ── Digital release ─────────────────────────────────────────────────────────

/** unknown: TMDB's answer has no `release_dates` part (never "no date"); none: no Norwegian digital date; upcoming: it
 *  comes later; out: its day has come. */
export type DigitalState = 'unknown' | 'none' | 'upcoming' | 'out'
export interface DigitalRelease { state: DigitalState; date: string | null }

/**
 * A film's digital release in Norway (22.12.2026; the option the owner picked — its description, written by the lead:
 * "tell me when a film I'm waiting for becomes available to rent or buy digitally in Norway, not only when it reaches a
 * streaming service"): the earliest Norwegian release of TMDB's type 4 (Digital) — the day the `digital_release` notice
 * names (242's rule, media-watch's `norwayDigitalDayOf`). TMDB's "Digital" is any digital release (its own example
 * notes them "VOD", "Netflix", "Prime Video"): how it can be watched is where-to-watch's answer, not this date's.
 */
export function digitalRelease(raw: unknown, today: string, region = TITLE_REGION): DigitalRelease {
  const days = releaseDays(raw, region)
  if (!days) return { state: 'unknown', date: null }
  const date = days(RELEASE_DIGITAL)[0] ?? null
  if (!date) return { state: 'none', date: null }
  return { state: date > today ? 'upcoming' : 'out', date }
}

/** The digital release in words (DD.MM.YYYY), under its own heading; '' when there is no date to state. */
export function digitalWords(s: DigitalRelease): string {
  if (!s.date) return ''
  return s.state === 'upcoming' ? `Comes out ${formatDate(s.date)}` : s.state === 'out' ? `Out since ${formatDate(s.date)}` : ''
}

// ── What's new: the trailer and a show's next episode ───────────────────────

export interface Trailer { key: string; name: string | null }

/** The newest trailer: a YouTube Trailer or Teaser with a key of YouTube's shape, the official ones first (218's rule
 *  for the `title_trailer` notice: `official` = true), then by `published_at`, newest first. */
export function newestTrailer(raw: unknown): Trailer | null {
  const list = arr(obj(obj(raw)?.videos)?.results).map(obj)
    .filter((v): v is Record<string, unknown> => !!v && v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser')
      && typeof v.key === 'string' && YOUTUBE_KEY.test(v.key))
    .map(v => ({ key: v.key as string, name: tmdbText(v.name, 120), official: v.official === true, at: typeof v.published_at === 'string' ? Date.parse(v.published_at) || 0 : 0 }))
    .sort((a, b) => Number(b.official) - Number(a.official) || b.at - a.at)
  return list[0] ? { key: list[0].key, name: list[0].name } : null
}

/** A YouTube player on its no-cookie host for a checked key; null for anything else. */
export function youTubeEmbedUrl(key: unknown): string | null {
  return typeof key === 'string' && YOUTUBE_KEY.test(key) ? `https://www.youtube-nocookie.com/embed/${key}?autoplay=1` : null
}

export interface NextEpisode { season: number; episode: number; airDate: string | null }

/** A show's next episode to air (TMDB's `next_episode_to_air`, what the title popup shows as "Next: S3E1 · date" and
 *  218's check reads): whole numbers in range and a real day, else null. */
export function nextEpisodeToAir(raw: unknown): NextEpisode | null {
  const n = obj(obj(raw)?.next_episode_to_air)
  const season = n ? int(n.season_number, 0, 500) : null
  const episode = n ? int(n.episode_number, 1, 10_000) : null
  return season !== null && episode !== null ? { season, episode, airDate: tmdbDay(n?.air_date) } : null
}

/** "S3E1 · 14.03.2027" (the popup's words). */
export const nextEpisodeWords = (n: NextEpisode) => `S${n.season}E${n.episode}${n.airDate ? ` · ${formatDate(n.airDate)}` : ''}`
