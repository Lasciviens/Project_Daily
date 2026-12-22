import { useEffect, useMemo } from 'react'
import { rememberLayout, rememberedLayout } from '../../../shared/hooks/useLayoutMemory'
import { todayStr } from '../../../shared/utils/dateUtils'
import type { DayHighlight } from '../dayCompare'
import type { DiaryRow } from '../diaryTimeline'
import { usualLinesShown, usualRoom, type UsualRead, type UsualRoom } from '../usualRoom'

/** The last landed day's lines, whatever day it was: what a day seen for the first time goes by. */
const ANY_DAY = 'diary-usual'

/**
 * The room a day's "What happened" keeps for the lines its comparisons' reads bring (usualRoom.ts), while those reads
 * are still `waiting`: the lines the day showed when it last landed on this device, or — a day seen for the first
 * time — the lines of the day that landed last (KeepRoom's own way: the day's, else any day's). `landed`: the whole
 * day is in — its rows and every comparison — and none of its reads failed; only then is the day learned (a failed
 * read is never "no line"), under its own key and as the last landed day.
 */
export function useUsualRoom(day: string, rows: readonly DiaryRow[], highlights: readonly DayHighlight[], waiting: readonly UsualRead[], landed: boolean): UsualRoom {
  const key = `${ANY_DAY}:${day}`
  const shown = landed ? usualLinesShown(rows, highlights) : 0
  useEffect(() => {
    if (!landed) return
    rememberLayout(key, shown)
    rememberLayout(ANY_DAY, shown)
  }, [key, shown, landed])
  return useMemo(() => {
    const own = rememberedLayout(key)
    const last = typeof own === 'number' ? own : rememberedLayout(ANY_DAY)
    return usualRoom(typeof last === 'number' ? last : undefined, rows, highlights, waiting, { day, today: todayStr() })
  }, [key, day, rows, highlights, waiting])
}
