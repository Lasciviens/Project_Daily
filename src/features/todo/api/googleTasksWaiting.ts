import { supabase } from '../../../integrations/supabase/client'

/** The change that has waited longest on its way to Google Tasks: tried, and still not there (migration 248's rule). */
export interface WaitingForGoogle {
  /** Null: the task was deleted here, and only its removal waits. */
  title: string | null
  /** How many other changes wait like it. */
  more: number
}

export async function fetchWaitingForGoogle(): Promise<WaitingForGoogle | null> {
  const { data: oldest, error, count } = await supabase.from('google_tasks_outbox').select('task_id', { count: 'exact' })
    .gt('attempts', 0).order('created_at').limit(1).maybeSingle()
  if (error) throw error
  if (!oldest) return null
  const task = await supabase.from('tasks').select('title').eq('id', oldest.task_id).maybeSingle()
  if (task.error) throw task.error
  return { title: task.data?.title ?? null, more: Math.max(0, (count ?? 1) - 1) }
}

/** "Waiting: Buy milk", or "3 changes waiting, first: Buy milk". No time: the line above it says since when. */
export const waitingText = (w: WaitingForGoogle): string =>
  `${w.more ? `${w.more + 1} changes waiting, first` : 'Waiting'}: ${w.title?.trim() || 'a deleted task'}`
