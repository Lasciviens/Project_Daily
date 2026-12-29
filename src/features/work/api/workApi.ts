import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import type { WorkNote, WorkPinnedLink, WorkWeeklyGoal } from '../types'

export async function fetchWorkNote(): Promise<WorkNote | null> {
  const user = await requireUser()
  const { data, error } = await supabase
    .from('work_notes')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle() // no note yet is null, not an HTTP 406
  if (error) throw error
  return data ?? null
}

/** Writes the note only over the version it was typed on (`over`; null = there was none yet) — null when another device
 *  wrote since: nothing is written then (workNote.storeNote reads that one and keeps both). */
export async function writeWorkNote(content: string, over: WorkNote | null): Promise<WorkNote | null> {
  const user = await requireUser()
  const updated_at = new Date().toISOString()
  const { data, error } = over
    ? await supabase.from('work_notes').update({ content, updated_at })
      .eq('user_id', user.id).eq('updated_at', over.updated_at).select().maybeSingle()
    : await supabase.from('work_notes').upsert({ user_id: user.id, content, updated_at }, { onConflict: 'user_id', ignoreDuplicates: true })
      .select().maybeSingle()
  if (error) throw error
  return data ?? null
}

export async function fetchPinnedLinks(): Promise<WorkPinnedLink[]> {
  const user = await requireUser()
  const { data, error } = await supabase
    .from('work_pinned_links')
    .select('*')
    .eq('user_id', user.id)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
  if (error) throw error
  return data ?? []
}

export async function createPinnedLink(title: string, url: string): Promise<WorkPinnedLink> {
  const user = await requireUser()
  const { data, error } = await supabase
    .from('work_pinned_links')
    .insert({ user_id: user.id, title, url })
    .select()
    .single()
  if (error) throw error
  return data
}


export async function fetchWeeklyGoals(weekStart: string): Promise<WorkWeeklyGoal[]> {
  const user = await requireUser()
  const { data, error } = await supabase
    .from('work_weekly_goals')
    .select('*')
    .eq('user_id', user.id)
    .eq('week_start', weekStart)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
  if (error) throw error
  return data ?? []
}

export async function createWeeklyGoal(weekStart: string, title: string): Promise<WorkWeeklyGoal> {
  const user = await requireUser()
  const { data, error } = await supabase
    .from('work_weekly_goals')
    .insert({ user_id: user.id, week_start: weekStart, title, done: false })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function toggleWeeklyGoal(id: string, done: boolean): Promise<void> {
  const { error } = await supabase
    .from('work_weekly_goals')
    .update({ done })
    .eq('id', id)
  if (error) throw error
}

