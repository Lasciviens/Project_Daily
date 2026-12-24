// When the Diary may read the day before the shown one ahead, and which day that is (owner, 22.12.2026: "Diary still
// takes long time to load. Dont we have the whole data already?"; the owner picked the lead's fix "A + B + C" — C, in
// the lead's words: "the previous day is read ahead so stepping back is instant"). Pure —
// scripts/verify-diary-speed.cjs runs it.

import type { QueryClient } from '@tanstack/react-query'
import { addDaysIso } from '../health/healthWindowStats'
import { holdsPacked } from '../../shared/query/packedAnswers'

/** The one day read ahead: the day before the shown one. A day read ahead never reads its own day before — only a
 *  day the owner has stepped to does (no chain of days). */
export function readAheadDay(shown: string): string {
  return addDaysIso(shown, -1)
}

export interface ReadAheadFacts {
  /** The account whose session this browser holds now (security/storedSession), or null. */
  storedUser: string | null
  /** The account whose answers are in memory (shared/query/persist.answersOwner) — nobody after a sign-out. */
  answersOwner: string | null
}

/** Never signed out, and never into another account's memory: the stored session and the answers in memory are the
 *  same account's at the moment of reading (the start's early reads ask the same, app/startReadsRules). */
export function mayReadAhead(f: ReadAheadFacts): boolean {
  return !!f.storedUser && f.answersOwner === f.storedUser
}

/** What a group of reads is asked through: the query client, or `missingOnly`'s. */
export type ReadsClient = Pick<QueryClient, 'prefetchQuery'>

/**
 * The client the read-ahead asks through: a read the device already holds — fresh or old — is left alone (its hook
 * refreshes it when it mounts, as on any visit), and only what is missing is asked. So a day read ahead or visited
 * before costs nothing again, and one held only in part (a read that failed) is completed.
 */
export function missingOnly(qc: Pick<QueryClient, 'prefetchQuery' | 'getQueryData'>): ReadsClient {
  const prefetchQuery: QueryClient['prefetchQuery'] = options =>
    (qc.getQueryData(options.queryKey) !== undefined || holdsPacked(options.queryKey) ? Promise.resolve() : qc.prefetchQuery(options))
  return { prefetchQuery }
}
