// Settings' PageBoard layouts (THEME.md §6.3). Pure and import-free.
// Subscriptions reuses CONNECTIONS_BOARD (developerBoards.ts).
import type { BoardLayouts } from '../../shared/ui/pageBoardRules'

// ── Places ───────────────────────────────────────────────────────────────
// Three bounded cards (Home, Work, Travel profile), so the page stops early:
//   1  phone, tablet — one 42rem-capped list.
//   2  laptop — Home + Work in a 42rem main, the travel profile beside them.
//   3  1920 and up — one card per track (main 28rem); 2450 leaves the last
//      track empty (nothing to put there).
export type PlacesSection = 'home' | 'work' | 'travel'
export const PLACES_BOARD: BoardLayouts<PlacesSection> = {
  1: ['home', 'work', 'travel'],
  2: { main: '42rem', columns: [['home', 'work'], ['travel']] },
  3: { main: '28rem', columns: [['home'], ['work'], ['travel']] },
}

// ── Appearance ───────────────────────────────────────────────────────────
// One bounded card: the look (theme, accent, animations, display size), a
// 42rem-capped list at every width. The device's push switch moved to the
// Notifications tab (212), beside where each kind of notification goes.
export type AppearanceSection = 'look'
export const APPEARANCE_BOARD: BoardLayouts<AppearanceSection> = {
  1: ['look'],
}

// ── Profile ──────────────────────────────────────────────────────────────
// One bounded card (birth year, sex, height), so the page stops after it: a
// 42rem-capped list at every width.
export type ProfileSection = 'body'
export const PROFILE_BOARD: BoardLayouts<ProfileSection> = {
  1: ['body'],
}

// ── Food ─────────────────────────────────────────────────────────────────
// One bounded card (the Food settings rows: Quick guess), so the page stops
// after it: a 42rem-capped list at every width, the other tracks left empty.
export type FoodSettingsSection = 'today'
export const FOOD_SETTINGS_BOARD: BoardLayouts<FoodSettingsSection> = {
  1: ['today'],
}

// ── Calendar ─────────────────────────────────────────────────────────────
// Bounded cards — the app's calendars per area, the iPhone calendars (only
// while iCloud is connected) and the item screen — so the page stops after
// them (THEME §6: wide screens add columns):
//   1  phone, tablet — one 42rem-capped list.
//   2  laptop and up — the app's calendars and the item screen in a 42rem
//      main, the iPhone calendars beside them (like Notifications). The item
//      screen stays in main, so nothing moves when the iPhone card is absent.
export type CalendarSettingsSection = 'areas' | 'iphone' | 'itemScreen'
export const CALENDAR_SETTINGS_BOARD: BoardLayouts<CalendarSettingsSection> = {
  1: ['areas', 'iphone', 'itemScreen'],
  2: { main: '42rem', columns: [['areas', 'itemScreen'], ['iphone']] },
}

// ── APIs ─────────────────────────────────────────────────────────────────
// One collection (every external API, apiRegistry.ts) under a filter bar.
// The list spans every track and flows its 19–22rem cards into as many
// columns as fit (THEME W2); at most part of one card's width stays empty
// at the right.
export type ApisSection = 'toolbar' | 'list'
export const APIS_BOARD: BoardLayouts<ApisSection> = {
  1: ['toolbar', 'list'],
  2: { top: ['toolbar'], columns: [{ stack: ['list'], span: 2 }] },
  3: { top: ['toolbar'], columns: [{ stack: ['list'], span: 3 }] },
  4: { top: ['toolbar'], columns: [{ stack: ['list'], span: 4 }] },
}
