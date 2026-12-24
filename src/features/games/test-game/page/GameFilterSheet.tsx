import { useState } from 'react'
import { ModalShell } from '../../../../shared/modals/ModalShell'
import { Button } from '../../../../shared/ui'
import { genreKey } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { useFilterOptions } from '../useGamesPage'

interface Choice { value: string; count: number }
/** The biggest studios; the rest of a long tail of one-game publishers is found by typing. */
const STUDIOS = 24

/** Chips to tick, several at once; the first one clears them and is lit while nothing is picked. */
function Chips({ label, all, options, picked, onToggle, onClear }: {
  label: string; all: string; options: Choice[]; picked: readonly string[]; onToggle: (v: string) => void; onClear: () => void
}) {
  const chip = 'pill-tab !gap-1.5 !px-3 border border-line [&[aria-pressed=true]]:border-transparent'
  return (
    <section>
      <h3 className="section-label mb-2">{label}</h3>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={picked.length === 0} onClick={onClear} className={chip}>{all}</button>
        {options.map(o => (
          <button key={o.value} type="button" aria-pressed={picked.includes(o.value)} onClick={() => onToggle(o.value)} className={chip}>
            {o.value}<span className="tabular-nums opacity-70">{o.count.toLocaleString('en-GB')}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** A pick with no games in this list stays offered (at 0), so the empty list it causes can be undone here. */
const withPicked = (options: Choice[], picked: readonly string[]): Choice[] => [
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
  const isPicked = (o: Choice) => studios.some(p => genreKey(p) === genreKey(o.value))
  const q = query.trim().toLowerCase()
  const studioList = q
    ? allStudios.filter(o => o.value.toLowerCase().includes(q)).slice(0, 60)
    : [...allStudios.filter(isPicked), ...allStudios.filter(o => !isPicked(o)).slice(0, STUDIOS)]

  return (
    <ModalShell
      onClose={onClose} title="Filters"
      headerActions={(genres.length > 0 || studios.length > 0) && (
        <Button size="sm" variant="ghost" tip="Reset genre and studio" onClick={() => { setGenres([]); setStudios([]) }}>Reset</Button>
      )}
      footer={<Button variant="primary" block onClick={onClose}>{`Show ${shown.toLocaleString('en-GB')}`}</Button>}
    >
      <div className="flex flex-col gap-5">
        <Chips label="Genre" all="All genres" options={genreList} picked={genres} onToggle={toggleGenre} onClear={() => setGenres([])} />
        {allStudios.length > 0 && (
          <div>
            <Chips label="Studio" all="All studios" options={studioList} picked={studios} onToggle={toggleStudio} onClear={() => setStudios([])} />
            {allStudios.length > STUDIOS && (
              <input
                type="search" autoComplete="off" name="studio-query" value={query} onChange={e => setQuery(e.target.value)}
                placeholder={`Find one of ${allStudios.length} studios`} aria-label="Find a developer or publisher" className="input mt-3 max-w-md"
              />
            )}
          </div>
        )}
      </div>
    </ModalShell>
  )
}
