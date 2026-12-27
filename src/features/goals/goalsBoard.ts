// Goals' PageBoard layout (THEME.md §6.3). Pure data so scripts/verify-life-boards.cjs can check every step: from
// December the way to the next year, then the year's goals, whose cards gain columns with the page.
import type { BoardLayouts } from '../../shared/ui/pageBoardRules'

export const GOALS_SECTIONS = ['next', 'goals'] as const
export type GoalsSection = typeof GOALS_SECTIONS[number]

const ALL = ['next', 'goals'] as const
export const GOALS_BOARD: BoardLayouts<GoalsSection> = {
  1: ALL,
  2: { columns: [{ stack: ALL, span: 2 }] },
  3: { columns: [{ stack: ALL, span: 3 }] },
  4: { columns: [{ stack: ALL, span: 4 }] },
}
