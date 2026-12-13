// Check your day's stored answers (migration 224, diary_checks): "Fine", "Not tracked" or "Not sure" for one
// (day, check, subject), with the owner's note saved as typed. Before 224 the read is empty and a write says which
// migration is missing (remove the fallback once 224 has been live for a while).
import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import type { DiaryCheckAnswer, DiaryCheckAnswerInput, DiaryCheckCode, DiaryCheckRow } from '../diaryCheckTypes'

type PgError = { code?: string; message?: string } | null | undefined
const isMissingTable = (e: PgError) => e?.code === '42P01' || e?.code === 'PGRST205' || /could not find the table/i.test(e?.message ?? '')
const MISSING_224 = 'The checks need migration 224 — it runs with the next deploy.'
const COLUMNS = 'id, day, check_code, subject, answer, note'
const PAGE = 1000
/** 224's bound: characters as Postgres counts them (code points, so æ, ø and å are one each). */
export const DIARY_CHECK_NOTE_MAX = 1000

/** The answers stored for the days `from` to `to` (both included), oldest day first. */
export async function fetchDiaryChecks(from: string, to: string): Promise<DiaryCheckRow[]> {
  const rows: DiaryCheckRow[] = []
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await supabase.from('diary_checks').select(COLUMNS)
      .gte('day', from).lte('day', to)
      .order('day').order('check_code').order('subject').order('id')
      .range(at, at + PAGE - 1)
    if (error) {
      if (isMissingTable(error)) return []
      throw error
    }
    rows.push(...(data as DiaryCheckRow[]))
    if (data.length < PAGE) return rows
  }
}

/** The one answer stored for a (day, check, subject), or null. */
export async function fetchDiaryCheck(day: string, checkCode: DiaryCheckCode, subject: string): Promise<DiaryCheckRow | null> {
  const { data, error } = await supabase.from('diary_checks').select(COLUMNS)
    .eq('day', day).eq('check_code', checkCode).eq('subject', subject).maybeSingle()
  if (error) {
    if (isMissingTable(error)) return null
    throw error
  }
  return (data as DiaryCheckRow | null) ?? null
}

/** The note as it is stored: the owner's words exactly as typed; a blank one is no note. */
function noteOf(note: string | null): string | null {
  if (note === null || !/\S/.test(note)) return null
  if ([...note].length > DIARY_CHECK_NOTE_MAX) throw new Error(`A note is at most ${DIARY_CHECK_NOTE_MAX} characters.`)
  return note
}

/** Stores the answer (the same day, check and subject again edits it in place). A note left out keeps the stored
 *  one; `null` clears it. */
export async function saveDiaryCheck(input: DiaryCheckAnswerInput): Promise<DiaryCheckRow> {
  const user = await requireUser()
  const row: { user_id: string; day: string; check_code: DiaryCheckCode; subject: string; answer: DiaryCheckAnswer; note?: string | null } = {
    user_id: user.id, day: input.day, check_code: input.checkCode, subject: input.subject, answer: input.answer,
  }
  if (input.note !== undefined) row.note = noteOf(input.note)
  const { data, error } = await supabase.from('diary_checks')
    .upsert(row, { onConflict: 'user_id,day,check_code,subject' })
    .select(COLUMNS).single()
  if (error) throw isMissingTable(error) ? new Error(MISSING_224) : error
  return data as DiaryCheckRow
}

/** Deletes one stored answer (its question asks again). */
export async function deleteDiaryCheck(id: string): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('diary_checks').delete().eq('id', id).eq('user_id', user.id)
  if (error) throw isMissingTable(error) ? new Error(MISSING_224) : error
}
