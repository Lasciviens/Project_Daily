import { useState } from 'react'
import { FilterChips, FilterSheet, type ChipChoice } from '../../../../shared/components/FilterSheet'
import { ListSearch } from '../../../../shared/components/ListBar'
import { genreKey } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { useFilterOptions } from '../useGamesPage'

/** The biggest studios; the rest of a long tail of one-game publishers is found by typing. */
const STUDIOS = 24

/** A pick with no games in this list stays offered (at 0), so the empty list it causes can be undone here. */
const withPicked = (options: ChipChoice[], picked: readonly string[]): ChipChoice[] => [
  ...picked.filter(p => !options.some(o => genreKey(o.value) === genreKey(p))).map(value => ({ value, count: 0 })), ...options,
]

/** The filters that have no place in the bar: genre and studio. They act at once; the button only closes. */
export function GameFilterSheet({ lib, queue, shown, onClose }: { lib: TestGameLibrary; queue: boolean; shown: number; onClose: () => void }) {
  const options = useFilterOptions(lib, queue)
  const genres = useTestGameStore(s => s.genres)
  const studios = useTestGameStore(s => s.studios)
  const toggleGenre = useTestGameStore(s => s.toggleGenre)
  const toggleStudio = useTestGameStore(s => s.toggleStudio)
  const setGenres = useTestGameStore(s => s.setGenres)
  const setStudios = useTestGameStore(s => s.setStudios)
  const [query, setQuery] = useState('')

  const genreList = withPicked(options.genres.map(g => ({ value: g.genre, count: g.count })), genres)
  const allStudios = withPicked(options.studios.map(s => ({ value: s.studio, count: s.count })), studios)
  const isPicked = (o: ChipChoice) => studios.some(p => genreKey(p) === genreKey(o.value))
  const q = query.trim().toLowerCase()
  const studioList = q
    ? allStudios.filter(o => o.value.toLowerCase().includes(q)).slice(0, 60)
    : [...allStudios.filter(isPicked), ...allStudios.filter(o => !isPicked(o)).slice(0, STUDIOS)]

  return (
    <FilterSheet
      shown={shown} picked={genres.length > 0 || studios.length > 0} resetTip="Reset genre and studio"
      onReset={() => { setGenres([]); setStudios([]) }} onClose={onClose}
    >
      <FilterChips label="Genre" all="All genres" options={genreList} picked={genres} onToggle={toggleGenre} onClear={() => setGenres([])} />
      {allStudios.length > 0 && (
        <FilterChips label="Studio" all="All studios" options={studioList} picked={studios} onToggle={toggleStudio} onClear={() => setStudios([])}>
          {allStudios.length > STUDIOS && (
            <ListSearch
              slash={false} name="studio-query" label="Find a developer or publisher" placeholder={`Find one of ${allStudios.length} studios`}
              value={query} onChange={setQuery} className="mt-3 w-full max-w-md"
            />
          )}
        </FilterChips>
      )}
    </FilterSheet>
  )
}
