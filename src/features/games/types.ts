// Shared types for the Games feature — reads/writes this app's own `games` /
// `game_platforms` tables (migration 089), no longer the separate RP5
// Supabase project. See docs/features/games.md for the
// full schema rationale (why game_platforms stayed a real table, why
// systems/emulators/genres/series collapsed to plain columns, etc.).

/** 'hidden' (migration 102) keeps a non-game — a launcher, a streaming app —
 *  out of the library grid. It is a STATUS, not a separate flag, which means a
 *  row holds either a play status or 'hidden', never both. */
export type PlayStatus = 'playing' | 'completed' | 'wishlist' | 'backlog' | 'dropped' | 'hidden'
export type Tier = 'S' | 'A' | 'B' | 'C' | 'D' | 'F'
export type ExternalSource = 'screenscraper' | 'esde' | 'manual' | 'steam' | 'psn'
/** Which library a row belongs to (migration 096). The Retro Games tab shows
 *  only 'retro'; Stats can scope to any of them. */
export type GameLibrary = 'retro' | 'steam' | 'playstation'
export type EmulatorType = 'standalone' | 'retroarch_core'
export type Performance = 'good' | 'warn' | 'bad'
export type RomStatus = 'missing' | 'found' | 'verified' | 'installed' | 'sd_card'

// Every key here is read by the list (api/gameColumns.ts names them, and a key missing there does not
// compile). The stored ES-DE source and its hash (`esde_source`, `esde_source_hash`, migration 100) are not
// here: nothing in the app reads them, so no read asks for them by name.
export interface GamePlatform {
  esde_assets?: Record<string, { category: string; sha256: string; size: number; mime: string; url: string }>
  id:                string
  game_id:           string
  system:            string
  emulator:          string | null
  emulator_type:     EmulatorType | null
  performance:       Performance | null
  performance_notes: string | null
  cover_url:         string | null
  region:            string | null
  rom_status:        RomStatus | null
  rom_url:           string | null
  folder_path:       string | null
  is_primary_variant: boolean
  version_title:     string | null
  rating:            number | null
  release_date:      string | null
  box_url:           string | null
  wheel_url:         string | null
  external_ref:      string | null
  external_source:   ExternalSource | null
  synced_at:         string | null
  needs_review:      boolean
  // Per-variant ES-DE identity + play stats (migration 093). `games.esde_*`
  // is the roll-up ACROSS a game's variants; these are one variant's own.
  esde_system:           string | null
  esde_path:             string | null
  esde_playcount:        number | null
  esde_playtime_seconds: number | null
  esde_last_played:      string | null
  /** The Odin's favorite mark (240); null = this file was never reported by the Odin's sync (test-game/tgOdinFile.ts). */
  esde_favorite?:        boolean | null
  created_at:        string
  updated_at:        string
}

/**
 * The long texts of a game that a list never downloads: scraped text, the bulk of a library. Their words are read
 * when a game is opened. The owner's own words — notes, game log — are short and on few games: every list reads
 * them whole (lead's decision, 24.12.2026), so they are also in the device's kept copy.
 */
export const LONG_TEXTS = ['description', 'storyline'] as const
export type LongText = typeof LONG_TEXTS[number]

/**
 * A long text as a LIST row holds it: its first character (the database cuts it, `description::char`,
 * api/gameColumns.ts) — enough to say whether there is one, which is all a list needs (Data health's coverage,
 * the "No description" filter). After an edit made on this device the row holds the edited text until the list
 * is read again; either way only its presence may be used. Typed so it can be tested (`hasText`, `.trim()`) but
 * not shown or passed on as the text: the words come from `useGameTexts` (one small read per opened game).
 */
export type TextStart = { trim(): string }

/** Whether a game has that long text (a list row's start, or the whole text). */
export const hasText = (t: TextStart | null | undefined): boolean => !!t?.trim()

/** The long texts, whole: what an opened game reads (fetchGameTexts, fetchGameDetail). */
export type GameTexts = Record<LongText, string | null>

/** A row with its long texts whole — an opened game. */
export type WithTexts<T> = Omit<T, LongText> & GameTexts

// The row shape as fetched for the Library grid/list — the columns
// api/gameColumns.ts names plus its platforms joined client-side (this app's
// own aggregation-module convention, not a SQL view — see migration 089's
// header note). The description and the storyline are only their starts here (TextStart).
export interface Game {
  id:                    string
  title:                 string
  release_year:          number | null
  publisher:             string | null
  developer:             string | null
  description:           TextStart | null
  storyline:             TextStart | null
  genres:                string[] | null
  series_name:           string | null
  play_status:           PlayStatus
  tier:                  Tier | null
  rating:                number | null
  play_order:            number | null
  is_coop:               boolean
  coop_notes:            string | null
  is_iconic:             boolean
  play_notes:            string | null
  game_log:              string | null
  primary_cover_url:     string | null
  age_rating:            string | null
  players:               string | null
  modes:                 string[] | null
  screenshot_url:        string | null
  fanart_url:            string | null
  external_ref:          string | null
  external_source:       ExternalSource | null
  synced_at:             string | null
  needs_review:          boolean
  library:               GameLibrary
  // Source-neutral play statistics (migration 096): seconds, launches and the
  // last session, whichever provider reported them. The esde_* trio below is
  // ES-DE's own copy and stays for continuity; read THESE.
  play_seconds:          number | null
  play_count:            number | null
  last_played_at:        string | null
  // When the current/last playthrough began and ended — see migration 090.
  // Auto-filled (once, never overwritten) by the quick status-switch action
  // (gamesApi.ts::setPlayStatus); also directly editable.
  started_at:            string | null
  finished_at:           string | null
  /** Mirrored artwork, ScreenScraper media type → public Storage URL
   *  (migration 099). Optional: absent before 099 and `{}` for most rows. */
  media?:                Record<string, string> | null
  /** The ScreenScraper game id this row was matched to (migration 104). */
  ss_jeu_id?:            string | null
  ss_scraped_at?:        string | null
  /** Migration 105 — the provider's own classification (PlayStation `category`). */
  provider_kind?: string | null
  /** Migration 105 — the provider's first-played timestamp (PlayStation). */
  first_played_at?: string | null
  /** Migration 121 — IGDB match, ratings (0–100) and time to beat (seconds).
   *  Absent before 121; `igdb_data` is read per game (fetchIgdbData), not in lists. */
  igdb_id?: number | null
  igdb_slug?: string | null
  igdb_url?: string | null
  igdb_match?: 'steam' | 'exact' | 'picked' | null
  igdb_fetched_at?: string | null
  igdb_rating?: number | null
  igdb_rating_count?: number | null
  igdb_critic_rating?: number | null
  igdb_critic_count?: number | null
  igdb_total_rating?: number | null
  igdb_total_count?: number | null
  ttb_main_seconds?: number | null
  ttb_extra_seconds?: number | null
  ttb_full_seconds?: number | null
  ttb_count?: number | null
  esde_playcount:        number | null
  esde_last_played:      string | null
  esde_playtime_seconds: number | null
  created_at:            string
  updated_at:            string
  platforms:             GamePlatform[]
}

export type QueueGame = Game & { play_order: number }

/** One game as its record popup reads it: every column, the long texts whole. */
export type GameRecord = WithTexts<Game>

// ─── Write inputs ────────────────────────────────────────────────────────────

export interface CreateGameInput {
  title:        string
  release_year?: number | null
  publisher?:    string | null
  developer?:    string | null
  description?:  string | null
  storyline?:    string | null
  genres?:       string[] | null
  series_name?:  string | null
  play_status?:  PlayStatus
  tier?:         Tier | null
  rating?:       number | null
  is_coop?:      boolean
  is_iconic?:    boolean
  play_notes?:   string | null
  primary_cover_url?: string | null
  age_rating?:   string | null
  players?:      string | null
  modes?:        string[] | null
  screenshot_url?: string | null
  fanart_url?:   string | null
  // Optional first platform, added in the same create flow so a game is
  // never left with zero variants (the Library/Queue/Tier views all assume
  // a game is actually playable somewhere).
  system?:       string | null
  emulator?:     string | null
}

export interface GamePatch {
  title?:             string
  release_year?:       number | null
  publisher?:          string | null
  developer?:          string | null
  description?:        string | null
  storyline?:          string | null
  genres?:             string[] | null
  series_name?:        string | null
  play_status?:        PlayStatus
  tier?:               Tier | null
  rating?:             number | null
  play_order?:         number | null
  is_coop?:            boolean
  coop_notes?:         string | null
  is_iconic?:          boolean
  play_notes?:         string | null
  game_log?:           string | null
  primary_cover_url?:  string | null
  age_rating?:         string | null
  players?:            string | null
  modes?:              string[] | null
  screenshot_url?:     string | null
  fanart_url?:         string | null
  started_at?:         string | null
  finished_at?:        string | null
  needs_review?:       boolean
}

export interface GamePlatformInput {
  system:             string
  emulator?:          string | null
  emulator_type?:     EmulatorType | null
  performance?:       Performance | null
  performance_notes?: string | null
  cover_url?:         string | null
  region?:            string | null
  rom_status?:        RomStatus | null
  rom_url?:           string | null
  is_primary_variant?: boolean
  version_title?:     string | null
}

// The stats shape Home's Games widget shows lives in gameStats.ts
// (GameStatsShape) — derived from raw rows, not a fetch result, so it belongs
// with the computation.
