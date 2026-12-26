// Small formatting helpers and constants shared by the Stats cards.
import { periodWord } from '../../../../shared/utils/periodWord'
import type { Book } from '../../types'
import { formatDurationMinutes } from '../../../../shared/utils/formatDuration'

export const WINDOWS = [
  { value: '7', label: periodWord(7) },
  { value: '30', label: periodWord(30) },
  { value: '90', label: periodWord(90) },
  { value: '365', label: periodWord(365) },
] as const
export type WindowValue = typeof WINDOWS[number]['value']

/** A duration as a tile's value: "1h 50m", "45m". */
export const tileDuration = (sec: number): { value: string } => ({ value: formatDurationMinutes(sec / 60) })

/** A book's display title; a news issue is labelled as news. */
export const bookTitle = (b: Book | undefined) => b ? (b.kind === 'news' ? `News · ${b.title}` : b.title) : 'Unknown book'

/** The note under page figures: page numbers follow the Kobo's font and layout. */
export const PAGES_NOTE = 'Pages follow the Kobo’s current font and layout, so time is the steadier measure.'
