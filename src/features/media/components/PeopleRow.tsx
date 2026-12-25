import { useMemo } from 'react'
import { SectionLabel } from '../../../shared/ui'
import { useEntityModal } from '../../../shared/modals'
import { usePeopleSearch } from '../hooks/usePeople'
import { jobOf, peopleFor, type NamedTitle } from '../people'
import { PersonFace } from './PersonFace'

/** The people the words name, in one low line over the titles; nobody, no line. A tap opens their page. */
export function PeopleRow({ words, query, titles }: {
  /** The words on screen; `query`: once typing settled, what TMDB is asked. */
  words: string; query: string
  /** What the same words found among titles. */
  titles: readonly NamedTitle[]
}) {
  const modal = useEntityModal()
  const { data } = usePeopleSearch(query)
  const people = useMemo(() => peopleFor(words, data ?? [], titles), [words, data, titles])
  if (people.length === 0) return null
  return (
    <div className="mb-3 flex items-center gap-2.5 border-b border-line pb-3">
      <SectionLabel>People</SectionLabel>
      <ul aria-label="People" className="scroll-x flex min-w-0 flex-1 gap-1.5">
        {people.map(p => (
          <li key={p.id} className="shrink-0">
            <button type="button" title={`${p.name} — films and shows`} onClick={() => modal.open({ kind: 'media', mediaType: 'person', tmdbId: p.id })}
              className="press-feedback flex min-h-[40px] items-center gap-2 rounded-full border border-line bg-surface-2 p-1 pr-3">
              <PersonFace path={p.profile_path} name={p.name} className="h-8 w-8 text-micro" />
              <span className="text-body font-semibold text-fg">{p.name}</span>
              {jobOf(p.known_for_department) && <span className="text-meta text-fg-muted">{jobOf(p.known_for_department)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
