// Important dates' PageBoard layout (THEME.md §6.3). Pure data, checked by scripts/verify-life-boards.cjs.
import type { BoardLayouts } from '../../shared/ui/pageBoardRules'

// One list at every width: it takes every track, and its rows (never its card's lines) gain columns as it widens.
export const DATE_SECTIONS = ['list'] as const
export type DateSection = typeof DATE_SECTIONS[number]

export const DATE_BOARD: BoardLayouts<DateSection> = {
  1: ['list'],
  2: { columns: [{ stack: ['list'], span: 2 }] },
  3: { columns: [{ stack: ['list'], span: 3 }] },
  4: { columns: [{ stack: ['list'], span: 4 }] },
}
