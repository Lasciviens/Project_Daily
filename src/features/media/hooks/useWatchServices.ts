import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { qk } from '../../../shared/query/keys'
import { STALE } from '../../../shared/query/stale'
import { fetchTitleServices } from '../api/titleStateApi'
import { useMediaPrefs } from '../mediaPrefsStore'
import { covers } from '../typePick'
import type { MediaType, TypePick } from '../types'
import { namesOf, servicesById, type KnownServices } from '../watchServices'
import { useWatchProviders } from './useTMDB'

/**
 * Which services stream the library's titles in Norway (the daily check's own answer, one read for films and shows), and
 * which of them are the owner's (TMDB's list for Norway names the picked ones; asked only when some are picked). Read
 * when a screen first needs it.
 */
export function useWatchServices(type: MediaType, enabled: boolean) {
  const picked = useMediaPrefs(s => s.services)
  const stored = useQuery({ queryKey: qk.mediaTitleServices(), queryFn: fetchTitleServices, enabled, staleTime: STALE.default })
  const list = useWatchProviders(type, enabled && picked.length > 0)
  const naming = picked.length > 0 && list.isLoading
  const byId = useMemo(
    () => (stored.data && !naming ? servicesById(stored.data, type, namesOf(picked, list.data ?? [])) : undefined),
    [stored.data, naming, type, picked, list.data],
  )
  return {
    /** By TMDB id; undefined until both are known. */
    byId,
    isLoading: enabled && !byId && !stored.isError,
    isError: stored.isError,
    /** The stored services are here, but which are the owner's is not: TMDB's list could not be read. */
    mineFailed: picked.length > 0 && list.isError,
    retry: () => { if (stored.isError) void stored.refetch(); if (list.isError) void list.refetch() },
  }
}

/** The same for the library's pick: one type, or both. `byId` is there once every type of it is known. */
export function useLibraryServices(pick: TypePick, enabled: boolean) {
  const movie = useWatchServices('movie', enabled && covers(pick, 'movie')), tv = useWatchServices('tv', enabled && covers(pick, 'tv'))
  const films = covers(pick, 'movie') ? movie.byId : undefined, shows = covers(pick, 'tv') ? tv.byId : undefined
  const known = (films || !covers(pick, 'movie')) && (shows || !covers(pick, 'tv'))
  const byId = useMemo((): KnownServices | undefined => (known ? { movie: films, tv: shows } : undefined), [known, films, shows])
  const asked = [...(covers(pick, 'movie') ? [movie] : []), ...(covers(pick, 'tv') ? [tv] : [])]
  return {
    byId, isLoading: asked.some(w => w.isLoading), isError: asked.some(w => w.isError), mineFailed: asked.some(w => w.mineFailed),
    // The stored services are one read for both: asked once.
    retry: () => { asked[0].retry(); if (asked[1]?.mineFailed && !asked[1].isError) asked[1].retry() },
  }
}
