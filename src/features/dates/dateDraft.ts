// The Important date popup's fields and what they save (254). Pure: scripts/verify-dates.cjs runs it.

import { isRealDay, type DateKind } from './dateRules'

export interface DateDraft { kind: DateKind; name: string; day: string; month: string; year: string; remind: number[]; note: string }

interface Stored { kind: DateKind; name: string; day: number; month: number; year: number | null; remind_days: number[]; note: string | null }

const sorted = (days: readonly number[]) => [...new Set(days)].sort((a, b) => a - b)

/** What the popup starts with: the row, or a new birthday reminded a week before and on the day. */
export function draftOf(d: Stored | null): DateDraft {
  if (!d) return { kind: 'birthday', name: '', day: '', month: '', year: '', remind: [0, 7], note: '' }
  return {
    kind: d.kind, name: d.name, day: String(d.day), month: String(d.month), year: d.year === null ? '' : String(d.year),
    remind: sorted(d.remind_days), note: d.note ?? '',
  }
}

/** The first thing that stops the save, with its field; null when the draft can be saved. */
export function draftProblem(d: DateDraft, today: string): { field: 'name' | 'day' | 'month' | 'year'; text: string } | null {
  if (!d.name.trim()) return { field: 'name', text: 'Give it a name' }
  if (!d.day) return { field: 'day', text: 'Pick the day' }
  if (!d.month) return { field: 'month', text: 'Pick the month' }
  const day = Number(d.day), month = Number(d.month)
  if (!isRealDay(day, month, null)) return { field: 'day', text: 'Not a real day' }
  if (!d.year) return null
  const year = Number(d.year)
  if (d.year.length !== 4 || year < 1800 || year > 2100) return { field: 'year', text: 'Write the whole year' }
  if (!isRealDay(day, month, year)) return { field: 'year', text: `No 29.02 in ${year}` }
  if (d.kind === 'birthday' && year > Number(today.slice(0, 4))) return { field: 'year', text: 'That year is ahead' }
  return null
}

/** The row it saves (call only when draftProblem is null). */
export function draftInput(d: DateDraft): Stored {
  return {
    kind: d.kind, name: d.name.trim(), day: Number(d.day), month: Number(d.month), year: d.year ? Number(d.year) : null,
    remind_days: sorted(d.remind), note: d.note.trim() || null,
  }
}

/** A gift idea's title on the wishlist: only its words name the person, nothing links the two rows. */
export const giftPrefix = (name: string): string => `Gift for ${name.trim()}: `
