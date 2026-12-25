// Stats' PageBoard layouts, one per tab (THEME.md §6.3). Pure data, so scripts/verify-feature-boards.cjs can check that
// no step drops a card. The wide cards (a chart, a table, lists side by side) take the main track, the ranked and short
// ones the side tracks, so a tall list never leaves a hole beside a short card. What can be absent — an idle list,
// trophies, a retro-only card — goes last.
import type { BoardLayouts } from '../../../../shared/ui/pageBoardRules'

export const OVERVIEW_SECTIONS = ['tiles', 'activity', 'status', 'recent', 'idle', 'facts'] as const
export const OVERVIEW_BOARD: BoardLayouts<typeof OVERVIEW_SECTIONS[number]> = {
  1: ['tiles', 'activity', 'status', 'recent', 'idle', 'facts'],
  2: { top: ['tiles'], columns: [['activity', 'recent', 'facts'], ['status', 'idle']] },
  3: { top: ['tiles'], columns: [['activity', 'recent'], ['status', 'facts'], ['idle']] },
  4: { top: ['tiles'], columns: [['activity', 'recent'], ['status'], ['facts'], ['idle']] },
}
/** Nothing idle: the facts fill the side track instead. */
export const OVERVIEW_BOARD_NO_IDLE: BoardLayouts<typeof OVERVIEW_SECTIONS[number]> = {
  1: OVERVIEW_BOARD[1],
  2: { top: ['tiles'], columns: [['activity', 'recent'], ['status', 'facts', 'idle']] },
  3: { top: ['tiles'], columns: [['activity', 'recent'], ['status'], ['facts', 'idle']] },
}

export const PLAY_SECTIONS = ['coverage', 'libraries', 'most', 'spread', 'trophies'] as const
export const PLAY_BOARD: BoardLayouts<typeof PLAY_SECTIONS[number]> = {
  1: ['coverage', 'libraries', 'most', 'spread', 'trophies'],
  2: { columns: [['libraries', 'most', 'spread'], ['coverage', 'trophies']] },
  3: { columns: [['libraries', 'most', 'spread'], ['coverage'], ['trophies']] },
}

/** `scores` is Ratings beside Release decades, `lists` Top genres beside Top studios. */
export const COLLECTION_SECTIONS = ['scores', 'worth', 'platforms', 'lists', 'players', 'series'] as const
export const COLLECTION_BOARD: BoardLayouts<typeof COLLECTION_SECTIONS[number]> = {
  1: ['scores', 'worth', 'platforms', 'lists', 'players', 'series'],
  2: { columns: [['scores', 'lists', 'series'], ['worth', 'platforms', 'players']] },
  3: { columns: [['scores', 'lists'], ['worth', 'players'], ['platforms', 'series']] },
  4: { columns: [['scores', 'lists'], ['worth'], ['platforms'], ['players', 'series']] },
}

export const HEALTH_SECTIONS = ['coverage', 'review', 'sources', 'images', 'hidden'] as const
export const HEALTH_BOARD: BoardLayouts<typeof HEALTH_SECTIONS[number]> = {
  1: ['coverage', 'review', 'sources', 'images', 'hidden'],
  2: { columns: [['coverage', 'images'], ['review', 'sources', 'hidden']] },
  3: { columns: [['coverage', 'images'], ['sources', 'hidden'], ['review']] },
}

/** ⋯ → IGDB: the filters and the batch beside the list they drive (above it on a phone, where how it works comes last). */
export const IGDB_SECTIONS = ['tools', 'list', 'about'] as const
export const IGDB_BOARD: BoardLayouts<typeof IGDB_SECTIONS[number]> = {
  1: ['tools', 'list', 'about'],
  2: { columns: [['list'], { stack: ['tools', 'about'], sticky: true }] },
}
