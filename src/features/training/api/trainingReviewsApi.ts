import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import { localDayOf } from '../../../shared/utils/dateUtils'
import { readReviewChange } from '../plan/reviewChange'
import type { ReviewOutcome, StoredReview } from '../plan/blockReview'

// training_reviews (migration 250): the review of the last 8 weeks, one row per review the owner closed. A missing
// table reads as "no reviews here" (`ready: false`: the card stays away); a write names the migration.

export type NewReview = Pick<StoredReview, 'to_date' | 'decision' | 'change' | 'check_on'> & { from_date: string; sessions_done: number; sessions_planned: number }

const NOT_MIGRATED = 'The review can’t be saved yet — migration 250 (training_reviews) has not been applied.'
const COLUMNS = 'id, to_date, decision, change, check_on, outcome, created_at'

function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string }
  return x?.code === '42P01' || x?.code === 'PGRST205' || /Could not find the table/i.test(x?.message ?? '')
}

type Row = Omit<StoredReview, 'day' | 'change'> & { change: unknown; created_at: string }
/** `change` is checked where it comes in: anything but its own shape reads as none. */
const toReview = ({ created_at, change, ...r }: Row): StoredReview => ({ ...r, change: readReviewChange(change), day: localDayOf(created_at) ?? r.to_date })

/** The newest review. `ready`: the table is there. */
export interface LastReview { ready: boolean; last: StoredReview | null }

export async function fetchLastReview(): Promise<LastReview> {
  const { data, error } = await supabase.from('training_reviews').select(COLUMNS).order('created_at', { ascending: false }).limit(1)
  if (error) {
    if (isMissingTable(error)) return { ready: false, last: null }
    throw error
  }
  const row = (data as Row[] | null)?.[0]
  return { ready: true, last: row ? toReview(row) : null }
}

/** `id` is made by the caller, so a save whose answer was lost can be taken back (removeReview). */
export async function saveReview(input: NewReview, id: string): Promise<StoredReview> {
  const user = await requireUser()
  const { data, error } = await supabase.from('training_reviews').insert({ ...input, id, user_id: user.id }).select(COLUMNS).single()
  if (error) throw isMissingTable(error) ? new Error(NOT_MIGRATED) : error
  return toReview(data as Row)
}

export async function saveReviewOutcome(id: string, outcome: ReviewOutcome): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('training_reviews').update({ outcome, outcome_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id).select('id').single()
  if (error) throw error
}

/** Undo of a review just saved; one that never got there is fine too. */
export async function removeReview(id: string): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('training_reviews').delete().eq('id', id).eq('user_id', user.id)
  if (error) throw error
}
