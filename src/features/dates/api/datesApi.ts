import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import type { ImportantDate, ImportantDateInput } from '../types'

// important_dates (migration 254). A database without it (a failed deploy) reads as no dates; a write says so by name.
// Remove both once 254 ran everywhere.

const COLUMNS = 'id, name, kind, month, day, year, remind_days, note'
const NOT_MIGRATED = 'Important dates need migration 254, which is not applied yet'

function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string }
  return x?.code === '42P01' || x?.code === 'PGRST205' || /Could not find the table/i.test(x?.message ?? '')
}
const named = (e: unknown) => (isMissingTable(e) ? new Error(NOT_MIGRATED) : e)

export async function fetchImportantDates(): Promise<ImportantDate[]> {
  const { data, error } = await supabase.from('important_dates').select(COLUMNS).order('month').order('day').order('id')
  if (error) {
    if (isMissingTable(error)) return []
    throw error
  }
  return (data ?? []) as ImportantDate[]
}

export async function createImportantDate(input: ImportantDateInput): Promise<ImportantDate> {
  const user = await requireUser()
  const { data, error } = await supabase.from('important_dates').insert({ ...input, user_id: user.id }).select(COLUMNS).single()
  if (error) throw named(error)
  return data as ImportantDate
}

export async function updateImportantDate(id: string, input: ImportantDateInput): Promise<ImportantDate> {
  const user = await requireUser()
  const { data, error } = await supabase.from('important_dates').update(input).eq('id', id).eq('user_id', user.id).select(COLUMNS).single()
  if (error) throw named(error)
  return data as ImportantDate
}
