import { queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchReportCosts } from '../../ai/claude/reportApi'
import { fetchDayStories, fetchDayStory } from '../api/dayStoryApi'
import { STORY_POLL_MS } from '../dayStoryRules'

// The day story's reads: the Diary's card (one day) and Developer → AI → Batches (the newest). Write is useWriteDayStory.

/** A day's story (shared options: the Diary reads the day before ahead with them). */
export const dayStoryQuery = (day: string) => queryOptions({
  queryKey: qk.aiDayStories.day(day),
  queryFn: () => fetchDayStory(day),
  staleTime: STALE.short,
})

/** A day's story. While it is being written the card asks again every minute (only while it is on screen). */
export function useDayStory(day: string, enabled = true) {
  return useQuery({
    ...dayStoryQuery(day),
    enabled,
    refetchInterval: q => (q.state.data?.story?.status === 'queued' ? STORY_POLL_MS : false),
  })
}

export function useDayStories() {
  return useQuery({ queryKey: qk.aiDayStories.list(), queryFn: () => fetchDayStories(), staleTime: STALE.short })
}

/** What the stories cost, by their ledger rows (batch price): the same read as the weekly reports'. */
export function useDayStoryCosts(callIds: readonly string[]) {
  const key = [...callIds].sort().join(',')
  return useQuery({ queryKey: qk.aiDayStories.costs(key), queryFn: () => fetchReportCosts(callIds), staleTime: STALE.short, enabled: callIds.length > 0 })
}
