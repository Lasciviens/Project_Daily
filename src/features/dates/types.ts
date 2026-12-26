import type { YearlyDate } from './dateRules'

/** How many days before an important date a reminder may come (254's check; 0 = on the day itself). */
export const REMIND_DAYS = [0, 1, 3, 7, 14] as const
export const NAME_MAX = 80
export const NOTE_MAX = 500

/** A row of important_dates (migration 254). */
export interface ImportantDate extends YearlyDate {
  id: string
  remind_days: number[]
  note: string | null
}

export type ImportantDateInput = Omit<ImportantDate, 'id'>
