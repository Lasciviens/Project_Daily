import { LONG_TEXTS, type Game, type GamePlatform, type GameTexts, type LongText } from '../types'

// What a list reads of a game and of its platform rows, written once (owner, 22.12.2026: "Main focus is to load
// data faster without loosing anything."). A game's description and storyline were most of a library's download
// (measured 24.12.2026 on a made-up library of the real size: 1.9 of 6.5 MB with the notes and logs), and no list
// shows them: a list only asks whether a game has one. So a list reads their first character
// (`description::char` is PostgREST's cast to the database's one-character type, which cuts the text there) and
// the words are read when a game is opened (fetchGameTexts). The owner's own notes and game log are read whole.
// Pure: no Supabase client here.

/** Every key of a row's type: one the app starts to use without reading it here (or the reverse) doesn't compile. */
type Columns<T> = { [K in keyof T]-?: true }

/** Columns one migration added together: when one is missing, all are (the read retries without them). */
const IGDB: Columns<Pick<Game,
  | 'igdb_id' | 'igdb_slug' | 'igdb_url' | 'igdb_match' | 'igdb_fetched_at'
  | 'igdb_rating' | 'igdb_rating_count' | 'igdb_critic_rating' | 'igdb_critic_count' | 'igdb_total_rating' | 'igdb_total_count'
  | 'ttb_main_seconds' | 'ttb_extra_seconds' | 'ttb_full_seconds' | 'ttb_count'
>> = {
  // 121 — IGDB (its jsonb `igdb_data` is read per game by the detail, not here)
  igdb_id: true, igdb_slug: true, igdb_url: true, igdb_match: true, igdb_fetched_at: true,
  igdb_rating: true, igdb_rating_count: true, igdb_critic_rating: true, igdb_critic_count: true, igdb_total_rating: true, igdb_total_count: true,
  ttb_main_seconds: true, ttb_extra_seconds: true, ttb_full_seconds: true, ttb_count: true,
}
export const COLUMN_GROUPS: readonly string[][] = [Object.keys(IGDB)]

// Not here, on purpose: `provider_data` (099, a provider's raw answer), `igdb_data` (121) and `user_id`.
const GAME: Columns<Omit<Game, 'platforms'>> = {
  id: true, title: true, release_year: true, publisher: true, developer: true, description: true, storyline: true,
  genres: true, series_name: true, play_status: true, tier: true, rating: true, play_order: true, is_coop: true, coop_notes: true,
  is_iconic: true, play_notes: true, game_log: true, primary_cover_url: true, age_rating: true, players: true, modes: true,
  screenshot_url: true, fanart_url: true, external_ref: true, external_source: true, synced_at: true, needs_review: true,
  esde_playcount: true, esde_last_played: true, esde_playtime_seconds: true, created_at: true, updated_at: true,
  // 090 · 096 · 099 (`media` holds at most the five picture types of LIST_MEDIA_TYPES: the cover chain reads it)
  started_at: true, finished_at: true, library: true, play_seconds: true, play_count: true, last_played_at: true, media: true,
  // 104 — the ScreenScraper match marker (never external_source, which ES-DE keys on)
  ss_jeu_id: true, ss_scraped_at: true,
  // 105 — PlayStation facts
  provider_kind: true, first_played_at: true,
  ...IGDB,
}

// Not here, on purpose: `esde_source` (100, the parsed gamelist XML of every variant), `esde_source_hash` and
// `user_id` — nothing in the app reads them — and `esde_rom_hashes` (247): One game reads the picked game's alone
// (scraper/ssApi.ts, fetchRomHashes).
const PLATFORM: Columns<GamePlatform> = {
  id: true, game_id: true, system: true, emulator: true, emulator_type: true, performance: true, performance_notes: true,
  cover_url: true, region: true, rom_status: true, rom_url: true, folder_path: true, is_primary_variant: true, version_title: true,
  rating: true, release_date: true, box_url: true, wheel_url: true, external_ref: true, external_source: true, synced_at: true,
  needs_review: true, created_at: true, updated_at: true,
  // 093 · 100
  esde_system: true, esde_path: true, esde_playcount: true, esde_playtime_seconds: true, esde_last_played: true, esde_assets: true,
  // 240: also the mark of a file the Odin sent (test-game/tgOdinFile.ts)
  esde_favorite: true,
}

const LONG: ReadonlySet<string> = new Set(LONG_TEXTS)
/** The cast that cuts a long text to its first character. */
export const TEXT_START_CAST = '::char'

/** A list's columns of `games`: every column by name, the long texts as their first character. */
export const GAME_LIST_COLUMNS = Object.keys(GAME).map(c => (LONG.has(c) ? `${c}${TEXT_START_CAST}` : c)).join(', ')
export const PLATFORM_LIST_COLUMNS = Object.keys(PLATFORM).join(', ')
/** The opened game's read: its long texts, whole. */
export const GAME_TEXT_COLUMNS = ['id', ...LONG_TEXTS].join(', ')

/** A column as `select=` names it → the database's own name ("description::char" → "description"). */
export const columnName = (selected: string): string => selected.split('::')[0].trim()

/** The long texts of a row that holds them whole (an opened game's read, a record). */
export function textsOf(row: Partial<Record<LongText, unknown>> | null | undefined): GameTexts {
  const text = (v: unknown) => (typeof v === 'string' ? v : null)
  return { description: text(row?.description), storyline: text(row?.storyline) }
}

/** The part of a one-row edit that changes a long text, or null when it changes none. */
export function textsPatch(patch: object): Partial<GameTexts> | null {
  const out: Partial<GameTexts> = {}
  let any = false
  for (const k of LONG_TEXTS) {
    if (!(k in patch)) continue
    const v = (patch as Record<string, unknown>)[k]
    out[k] = typeof v === 'string' ? v : null
    any = true
  }
  return any ? out : null
}
