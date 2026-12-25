import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { getPerson, searchPeople } from '../api/peopleApi'
import { canBeName } from '../people'

/** People by name, beside the titles: asked only for words that can be a name. The row is filtered by the words on screen, so the answer before stays while the next one loads. */
export function usePeopleSearch(query: string) {
  const q = query.trim()
  return useQuery({
    queryKey: qk.media.tmdbQuery('people', q),
    queryFn: () => searchPeople(q).then(r => r.results),
    enabled: canBeName(q),
    placeholderData: keepPreviousData,
    staleTime: STALE.short,
  })
}

/** A person and all they are credited on. */
export function usePerson(id: number) {
  return useQuery({ queryKey: qk.media.tmdbQuery('person', id), queryFn: () => getPerson(id), staleTime: STALE.day })
}
