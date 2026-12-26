import { formatPlaytime } from '../../api/playtimeFormat'
import { num } from '../../../../shared/utils/number'

// Formatting and shared class strings for the Analytics components (a .tsx
// file may export only components).

/** A bar's own colour: the app's first chart colour, never the accent (THEME §2.5). */
export const TGA_BAR = 'bg-[rgb(var(--chart-1))]'

/** A bar that opens nothing (a decade, how many can play): the same colour, quieter. */
export const TGA_BAR_QUIET = 'bg-[rgb(var(--chart-1)/0.55)]'

/**
 * The "rest of the bar" of a two-tone bar (no recorded play, missing…). The inner edge keeps it visible on the card;
 * the count next to every bar carries the value anyway.
 */
export const TGA_TINT = 'bg-[rgb(var(--chart-1)/0.18)] ring-1 ring-inset ring-[rgb(var(--chart-1)/0.35)]'

/** One colour per library, on every chart that splits by library: the chart series in order. */
export const TGA_LIB_COLOR: Record<'retro' | 'steam' | 'playstation', string> = {
  retro: 'rgb(var(--chart-1))', steam: 'rgb(var(--chart-2))', playstation: 'rgb(var(--chart-3))',
}

/** A row that opens something, inside a card. */
export const TGA_PRESS = 'rounded-control text-left transition-colors [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:none)]:active:bg-surface-hover'

/** 44px rows on touch, a denser 34px where a mouse can aim. */
export const TGA_ROW_H = 'min-h-[34px] [@media(pointer:coarse)]:min-h-[40px]'

export const fmtInt = (n: number) => num(n)

/** A share that never rounds away its extremes: 1 of 250 is "<1%", 249 of 250 is ">99%", only all of it is "100%". */
export function fmtPct(part: number, whole: number): string {
  if (!whole || part <= 0) return '0%'
  if (part >= whole) return '100%'
  const p = (part / whole) * 100
  if (p < 1) return '<1%'
  return p > 99 && Math.round(p) >= 100 ? '>99%' : `${Math.round(p)}%`
}

/**
 * The Playtime tile's headline: from a day up, whole hours ("14d 18h") so a
 * three-digit day total still fits a phone tile; the exact figure stays in
 * its accessible name and the drill-down.
 */
export function kpiPlaytime(seconds: number): string {
  if (seconds < 86_400) return formatPlaytime(seconds / 60)
  return formatPlaytime(Math.round(seconds / 3600) * 60)
}

export const plural = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`

/** "Nothing played in the last 30 days" — the window as a phrase. */
export const TGA_RANGE: Record<'all' | '12m' | 'year' | '90d' | '30d' | '7d', string> = {
  all: 'in the last 24 months', '12m': 'in the last 12 months', year: 'this year',
  '90d': 'in the last 90 days', '30d': 'in the last 30 days', '7d': 'in the last 7 days',
}

/** The same range for a narrow card's header: "24 mo", "90 d". */
export const TGA_RANGE_SHORT: Record<keyof typeof TGA_RANGE, string> = {
  all: '24 mo', '12m': '12 mo', year: 'this year', '90d': '90 d', '30d': '30 d', '7d': '7 d',
}
