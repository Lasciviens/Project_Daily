import { useEffect, useMemo } from 'react'
import { boundLayouts, rememberLayout, rememberedLayout } from '../../../shared/hooks/useLayoutMemory'
import { useTodayStr } from '../../../shared/hooks/useToday'
import type { DayHighlight } from '../dayCompare'
import type { DiaryRow } from '../diaryTimeline'
import { usualLinesShown, usualRoom, type UsualRead, type UsualRoom } from '../usualRoom'

/** The last landed day's lines, whatever day it was: what a day seen for the first time goes by. */
const ANY_DAY = 'diary-usual'
/**
 * The days that keep a number of their own: the 8 that landed last on this device (today and a week back, when the
 * days are looked at in turn) — 9 entries with ANY_DAY, of the 120 the layout memory holds for the whole app, however
 * many days are opened. A day dropped from them is a day seen for the first time again: it goes by ANY_DAY, nothing
 * else changes for it. The builder's bound (23.12.2026), not the owner's words.
 */
export const USUAL_DAYS_KEPT = 8

/**
 * The room a day's "What happened" keeps for the lines its comparisons' reads bring (usualRoom.ts), while those reads
 * are still `waiting`: the lines the day showed when it last landed on this device, or — a day seen for the first
 * time, or one no longer among the last USUAL_DAYS_KEPT — the lines of the day that landed last (KeepRoom's own way:
 * the day's, else any day's). `landed`: the whole day is in — its rows and every comparison, each really answered —
 * and none of its reads failed; only then is the day learned (a failed or a paused read is never "no line"), under
 * its own key and as the last landed day.
 */
export function useUsualRoom(day: string, rows: readonly DiaryRow[], highlights: readonly DayHighlight[], waiting: readonly UsualRead[], landed: boolean): UsualRoom {
  const key = `${ANY_DAY}:${day}`
  const shown = landed ? usualLinesShown(rows, highlights) : 0
  useEffect(() => {
    if (!landed) return
    rememberLayout(key, shown)
    rememberLayout(ANY_DAY, shown)
    boundLayouts(`${ANY_DAY}:`, USUAL_DAYS_KEPT)
  }, [key, shown, landed])
  const today = useTodayStr()
  return useMemo(() => {
    const own = rememberedLayout(key)
    const last = typeof own === 'number' ? own : rememberedLayout(ANY_DAY)
    return usualRoom(typeof last === 'number' ? last : undefined, rows, highlights, waiting, { day, today })
  }, [key, day, rows, highlights, waiting, today])
}
