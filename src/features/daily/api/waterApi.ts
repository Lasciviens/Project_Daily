import { supabase } from '../../../integrations/supabase/client'

// water_log_entries (migration 067) is its own table — water is never counted in
// the nutrition calorie ring. Daily total = SUM(amount_ml) for the date. Every
// path guards a missing table (pre-067) so the nutrition surfaces never break on
// an un-migrated DB — water simply reads as 0 until the migration is applied.

function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string }
  return x?.code === '42P01' || x?.code === 'PGRST205' || /Could not find the table/i.test(x?.message ?? '')
}

/** The day's amounts in the order they were logged (the last one is what Undo takes back). */
export async function fetchWaterAmounts(date: string): Promise<{ id: string; ml: number }[]> {
  const { data, error } = await supabase
    .from('water_log_entries')
    .select('id, amount_ml')
    .eq('date', date)
    .order('logged_at', { ascending: true })
  if (error) {
    if (isMissingTable(error)) return []
    throw error
  }
  return (data ?? []).map(r => ({ id: String(r.id), ml: r.amount_ml ?? 0 }))
}

/** `id` is the tap's own: the same one sent twice is one amount. `loggedAt`: when it was drunk, for one sent late. `userId`: whose
 *  tap it is — the database refuses it under another session. */
export async function addWaterMl(id: string, date: string, amount_ml: number, loggedAt?: string, userId?: string): Promise<void> {
  const { error } = await supabase.from('water_log_entries').insert({ id, date, amount_ml, ...(loggedAt && { logged_at: loggedAt }), ...(userId && { user_id: userId }) })
  const already = error?.code === '23505' && error.message.includes('water_log_entries_pkey')
  if (error && !already) throw error
}

/** Deletes one amount; answers it, or null when it was not there. */
export async function removeWaterMl(id: string): Promise<number | null> {
  const { data, error } = await supabase.from('water_log_entries').delete().eq('id', id).select('amount_ml')
  if (error) throw error
  return data?.[0]?.amount_ml ?? null
}

// Undo = delete the most recently logged amount for the date (matches how the
// user thinks about it — "oops, take that last one back"). Resolves the amount
// the delete itself returned, or null when there was nothing to take back.
export async function undoLastWaterMl(date: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('water_log_entries')
    .select('id')
    .eq('date', date)
    .order('logged_at', { ascending: false })
    .limit(1)
  if (error) throw error
  const id = data?.[0]?.id
  return id ? removeWaterMl(id) : null
}
