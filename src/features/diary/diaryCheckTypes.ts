// The "Check your day" contract (migration 224's diary_checks): the codes, answers and row shape the checks card
// (dayChecks.ts, DiaryChecksCard.tsx) and the database part (diaryChecksApi.ts, useDiaryChecks.ts) share. The codes
// and answers are 224's allow-lists — change the two together (verify-db-diary-checks compares them).

export const DIARY_CHECK_CODES = [
  'sleep_missing', 'sleep_cut', 'sleep_odd', 'work_where', 'work_times', 'training_open', 'dose_open', 'food_none',
] as const
export type DiaryCheckCode = typeof DIARY_CHECK_CODES[number]

/** What a stored answer says: the owner settled it without changing data ("Fine", "Not tracked", "Not sure"). An
 *  answer that changes data goes through that feature's own action instead, and the data then stops the check. */
export const DIARY_CHECK_ANSWERS = ['fine', 'not_tracked', 'unknown'] as const
export type DiaryCheckAnswer = typeof DIARY_CHECK_ANSWERS[number]

/** One stored answer. `subject` names the thing within the day ('' for the day itself, a uuid, or `uuid|HH:MM`);
 *  matched by equality only. `note` is the owner's typed words, saved as typed (owner, 12.12.2026: "Note on the
 *  question (Recommended)"). */
export interface DiaryCheckRow {
  id: string
  day: string
  check_code: DiaryCheckCode
  subject: string
  answer: DiaryCheckAnswer
  note: string | null
}

export interface DiaryCheckAnswerInput {
  day: string
  checkCode: DiaryCheckCode
  subject: string
  answer: DiaryCheckAnswer
  note?: string | null
}

// The hooks part C provides in hooks/useDiaryChecks.ts (part B codes against these names):
//   useDiaryChecks(from: string, to: string): UseQueryResult<DiaryCheckRow[]>   — the rows of [from, to]
//   useAnswerDiaryCheck(): mutation(DiaryCheckAnswerInput) → DiaryCheckRow       — upsert; says its result with Undo
//   useClearDiaryCheck(): mutation(id: string)                                    — the Undo (a delete by id)
