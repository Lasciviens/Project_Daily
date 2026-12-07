import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'

// Developer → Errors / Activity. The only
// place app_error_logs and audit_logs (migration 037, trigger-written) are read.

export interface ErrorLog {
  id:         string
  message:    string
  context:    Record<string, unknown> | null
  created_at: string
}

export interface AuditLog {
  id:         string
  table_name: string
  operation:  'INSERT' | 'UPDATE' | 'DELETE'
  row_id:     string | null
  old_data:   Record<string, unknown> | null
  new_data:   Record<string, unknown> | null
  actor:      'web' | 'service'
  tx_id:      number
  created_at: string
}

/** Errors from the last `days` days, newest first (max 100). */
export async function fetchErrorLogs(days = 2): Promise<ErrorLog[]> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await supabase
    .from('app_error_logs')
    .select('id, message, context, created_at')
    .gte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return (data ?? []) as ErrorLog[]
}

export async function clearErrorLogs(): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('app_error_logs').delete().eq('user_id', user.id)
  if (error) throw error
}

export interface AuditLogFilter {
  /** Relative window in hours, used when neither custom bound is set. */
  rangeHours: number
  /** datetime-local strings; either one switches to the custom window. */
  customFrom?: string
  customTo?: string
}

/** Audit rows for a window, newest first (max 500). Dates resolve at call time. */
export async function fetchAuditLogs({ rangeHours, customFrom = '', customTo = '' }: AuditLogFilter): Promise<AuditLog[]> {
  const usingCustom = !!(customFrom || customTo)
  const fromIso = usingCustom
    ? (customFrom ? new Date(customFrom).toISOString() : new Date(0).toISOString())
    : new Date(Date.now() - rangeHours * 60 * 60 * 1000).toISOString()
  const toIso = usingCustom && customTo ? new Date(customTo).toISOString() : null
  let q = supabase.from('audit_logs').select('*').gte('created_at', fromIso)
  if (toIso) q = q.lte('created_at', toIso)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  return (data ?? []) as AuditLog[]
}

export async function clearAuditLogs(): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('audit_logs').delete().eq('user_id', user.id)
  if (error) throw error
}

/**
 * The saves (activity-log transactions) that deleted these rows since `sinceIso`, made by the server (actor
 * `service`): how a delete the server made can be taken back with "Undo this save" — the iPhone calendars' held
 * removals (docs/features/icloud-import.md §5), each applied in its own save. Ids that are not uuids are left out.
 */
export async function fetchServerDeleteSaves(tables: readonly string[], rowIds: readonly string[], sinceIso: string): Promise<number[]> {
  const ids = [...new Set(rowIds)].filter(x => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))
  const out = new Set<number>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('audit_logs').select('tx_id')
      .eq('operation', 'DELETE').eq('actor', 'service').in('table_name', [...tables]).in('row_id', ids.slice(i, i + 100))
      .gte('created_at', sinceIso)
    if (error) throw error
    for (const r of (data ?? []) as { tx_id: unknown }[]) if (typeof r.tx_id === 'number' && Number.isSafeInteger(r.tx_id)) out.add(r.tx_id)
  }
  return [...out].sort((a, b) => b - a)
}
