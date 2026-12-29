import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'

export interface ManualSleepInput {
  date:             string // the night this sleep is attributed to
  totalHours:       number
  stageProportions: { deep: number; core: number; rem: number } | null // null → use DEFAULT_STAGE_SPLIT
}

const ROW = 'id, user_id, metric_name, date, recorded_at, unit, source, source_family, value'
export interface ManualSleepRow {
  id: string; user_id: string; metric_name: string; date: string; recorded_at: string
  unit: string | null; source: string; source_family: string; value: unknown
}
/** One save of a night: the ids it wrote, and the rows of an earlier entry as they were. */
export interface ManualSleepWrite { written: string[]; before: ManualSleepRow[] }

// Typical adult sleep-stage split (Apple's own published averages) — used
// only when there's no real Watch-tracked history yet to estimate from.
const DEFAULT_STAGE_SPLIT = { deep: 0.15, core: 0.60, rem: 0.25 }

// Logs (or corrects) a night as source: 'manual', as separate Deep/Core/REM
// rows — matching the same raw per-segment shape real Watch data arrives
// in, so every existing aggregation/render path (stage bar, totals, trend
// chart) handles it identically without special-casing. Stage hours are
// the entered total split by `stageProportions` (the user's own historical
// average, computed by the caller) rather than one undifferentiated
// "Asleep" bucket.
//
// Upsert, not insert: `recorded_at` is deterministic per (date, stage), so
// re-submitting a correction for a night lands on the exact same 3 rows and
// overwrites them. Apple's own rows for that date have a different `source`
// and different real `recorded_at` timestamps, so they're never touched.
//
// source_family: 'manual' is written explicitly — the column defaults to
// 'apple', so every manual correction used to be labelled Apple (H-19).
//
// Answers what Undo needs (undoManualSleep): the ids it wrote, and the rows of an earlier entry it wrote over.
export async function upsertManualSleepEntry(input: ManualSleepInput): Promise<ManualSleepWrite> {
  const user = await requireUser()
  const before = await supabase.from('health_metrics').select(ROW)
    .eq('user_id', user.id).eq('metric_name', 'sleep_analysis').eq('source', 'manual').eq('date', input.date)
  if (before.error) throw before.error
  const split = input.stageProportions ?? DEFAULT_STAGE_SPLIT
  const baseMs = new Date(`${input.date}T08:00:00`).getTime()

  const rows = (['Deep', 'Core', 'REM'] as const).map((stage, i) => ({
    user_id:       user.id,
    metric_name:   'sleep_analysis',
    date:          input.date,
    // Staggered by a second each so the (user_id, metric_name, recorded_at,
    // source) unique index doesn't collide across the 3 stage rows.
    recorded_at:   new Date(baseMs + i * 1000).toISOString(),
    unit:          'hr',
    source:        'manual',
    source_family: 'manual',
    value: {
      value:  stage,
      qty:    input.totalHours * (stage === 'Deep' ? split.deep : stage === 'Core' ? split.core : split.rem),
      source: 'manual',
    },
  }))

  const { data, error } = await supabase
    .from('health_metrics')
    .upsert(rows, { onConflict: 'user_id,metric_name,recorded_at,source' })
    .select('id')
  if (error) throw error
  const written = ((data ?? []) as { id: string }[]).map(r => String(r.id)), stood = (before.data ?? []) as unknown as ManualSleepRow[]
  // The rows' key is a local hour: a night corrected in another time zone lies beside the first entry, and would count twice.
  const replaced = stood.map(r => String(r.id)).filter(id => !written.includes(id))
  if (replaced.length) {
    const gone = await supabase.from('health_metrics').delete().in('id', replaced).eq('user_id', user.id).eq('source', 'manual')
    if (gone.error) throw gone.error
  }
  return { written, before: stood }
}

/** Takes one save back: an earlier entry's rows stand as they were, and rows the save added go (the Watch's own night,
 *  which a manual one only covers, shows again). */
export async function undoManualSleep({ written, before }: ManualSleepWrite): Promise<void> {
  const user = await requireUser()
  if (before.length) {
    const back = await supabase.from('health_metrics').upsert(before, { onConflict: 'user_id,metric_name,recorded_at,source' })
    if (back.error) throw back.error
  }
  const added = written.filter(id => !before.some(r => r.id === id))
  if (!added.length) return
  const { error } = await supabase.from('health_metrics').delete().in('id', added).eq('user_id', user.id).eq('source', 'manual')
  if (error) throw error
}
