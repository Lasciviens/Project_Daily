import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { answersOwner } from '../../../shared/query/persist'
import { todayStr } from '../../../shared/utils/dateUtils'
import { whenQuiet } from '../../../shared/utils/whenIdle'
import { storedSessionUserId } from '../../../security/storedSession'
import { supplementSchedulesQuery } from '../../supplements/hooks/useSupplements'
import { startDiaryDayReads, startDiaryDoseReads } from '../diaryDayReads'
import { mayReadAhead, readAheadDay } from '../readAheadRules'
import { diaryEntryQuery } from './useDiary'

/**
 * Reads the day before the shown one in the background, so stepping back shows it at once (owner, 22.12.2026: "Diary
 * still takes long time to load."; the owner picked the lead's fix "A + B + C" — C: "the previous day is read ahead so
 * stepping back is instant"). Only once the shown day has `landed` (its rows and comparisons are in) and no read has
 * been running for a moment (whenQuiet) — never beside the page's own reads; only one day back (readAheadRules);
 * never signed out (mayReadAhead, asked at the moment of reading); and only a day this device does not hold yet: one
 * whose words are in memory was read ahead or visited before, and asks nothing again (its hooks refresh what is old
 * when they mount, as on any visit). It waits for no idle moment after the quiet one: these reads only ask the
 * backend, and the iPhone's idle wait is a fixed 1.5 s — as long as a look at a day.
 */
export function useDiaryReadAhead(day: string, landed: boolean): void {
  const qc = useQueryClient()
  useEffect(() => {
    if (!landed) return
    return whenQuiet(qc, () => {
      // whenQuiet also runs at its time limit, for a page that keeps reading: then there is no read-ahead.
      if (qc.isFetching() > 0) return
      if (!mayReadAhead({ storedUser: storedSessionUserId(), answersOwner: answersOwner() })) return
      const before = readAheadDay(day)
      if (qc.getQueryData(diaryEntryQuery(before).queryKey) !== undefined) return
      startDiaryDayReads(qc, before, todayStr())
      // The doses' reads only for an account with schedules — the hook's own rule (useSupplementDoses).
      if (qc.getQueryData(supplementSchedulesQuery().queryKey)?.length) startDiaryDoseReads(qc, before)
    })
  }, [qc, day, landed])
}
