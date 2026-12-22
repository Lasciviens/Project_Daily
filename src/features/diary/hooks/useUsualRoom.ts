import { useEffect, useMemo } from 'react'
import { rememberLayout, rememberedLayout } from '../../../shared/hooks/useLayoutMemory'
import type { DayHighlight } from '../dayCompare'
import type { DiaryRow } from '../diaryTimeline'
import { usualLinesShown, usualRoom, type UsualRead, type UsualRoom } from '../usualRoom'

/**
 * The room a day's "What happened" keeps for the lines its comparisons' reads bring (usualRoom.ts): the ones the day
 * showed when it last landed on this device, while their reads are still `waiting`. `landed`: the whole day is in —
 * its rows and every comparison — and none of its reads failed; only then is the day learned (a failed read is never
 * "no line"). A day that showed none is not written — most days, and the memory holds a few weeks of days — only
 * corrected when it had some.
 */
export function useUsualRoom(day: string, rows: readonly DiaryRow[], highlights: readonly DayHighlight[], waiting: readonly UsualRead[], landed: boolean): UsualRoom {
  const key = `diary-usual:${day}`
  const shown = landed ? usualLinesShown(rows, highlights) : 0
  useEffect(() => {
    if (landed && (shown > 0 || rememberedLayout(key) !== undefined)) rememberLayout(key, shown)
  }, [key, shown, landed])
  return useMemo(() => {
    const last = rememberedLayout(key)
    return usualRoom(typeof last === 'number' ? last : undefined, rows, highlights, waiting)
  }, [key, rows, highlights, waiting])
}
