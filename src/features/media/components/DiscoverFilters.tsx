import { Button, Skeleton, SwitchLine } from '../../../shared/ui'
import { FilterChips, FilterSheet, type ChipChoice } from '../../../shared/components/FilterSheet'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import { useGenreChoices, useServiceChoices } from '../hooks/useTypeChoices'
import { useMediaPrefs } from '../mediaPrefsStore'
import { DISCOVER_LANGUAGES } from '../discoverModel'
import { clearedPicks, pickCount, type DiscoverPicks } from '../discoverPicks'
import { hiddenNames, hiddenOnlyIn, withHidden, type GenreChoice } from '../genres'
import { TYPE_NAME } from '../typePick'
import type { TypePick } from '../types'
import { POSTER_GRID } from './PosterTile'
import { num } from '../../../shared/utils/number'

const YEARS = [2025, 2020, 2010, 2000, 1990, 1980]
const RATINGS = [6, 7, 8]
// IMDb's own advanced search offers a minimum number of votes; these are its steps.
const VOTES = [100, 1000, 10000, 100000]
const shortVotes = (v: number) => (v >= 1000 ? `${v / 1000}k+` : `${v}+`)

export function SkeletonGrid({ count = 12 }: { count?: number }) {
  return (
    <div className={POSTER_GRID}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i}>
          <Skeleton rounded="rounded-md" className="aspect-[2/3] w-full" />
          <Skeleton className="mt-1.5 h-3 w-3/4" />
        </div>
      ))}
    </div>
  )
}

/** One choice of a few: "Any", or a second tap on it, takes it off again. */
function OneOf({ label, options, picked, onPick }: { label: string; options: readonly ChipChoice[]; picked: string | null; onPick: (value: string | null) => void }) {
  return <FilterChips label={label} all="Any" onClear={() => onPick(null)} options={options} picked={picked === null ? [] : [picked]} onToggle={v => onPick(v === picked ? null : v)} />
}
/** "At least this much" out of a few steps. */
const AtLeast = ({ label, steps, say, tip, value, onPick }: { label: string; steps: readonly number[]; say: (n: number) => string; tip: (n: number) => string; value: number | null; onPick: (value: number | null) => void }) => (
  <OneOf label={label} options={steps.map(n => ({ value: String(n), label: say(n), tip: `${say(n)} — ${tip(n)}` }))} picked={value === null ? null : String(value)} onPick={v => onPick(v === null ? null : Number(v))} />
)

export interface TitlePicks { genre: string | null; fromYear: number | null; minRating: number | null; notInLibrary: boolean }

/** What Discover's lists and the search are both filtered by. */
export function TitleChips({ genres, picks, onChange }: { genres: readonly GenreChoice[]; picks: TitlePicks; onChange: (change: Partial<TitlePicks>) => void }) {
  return (
    <>
      <SwitchLine on={picks.notInLibrary} onChange={notInLibrary => onChange({ notInLibrary })} label="Not in library" tip="Not in library — hide titles already in my library" />
      {genres.length > 0 && <OneOf label="Genre" options={genres.map(g => ({ value: g.name }))} picked={picks.genre} onPick={genre => onChange({ genre })} />}
      <AtLeast label="Released" steps={YEARS} say={y => `${y}+`} tip={y => `released in ${y} or later`} value={picks.fromYear} onPick={fromYear => onChange({ fromYear })} />
      <AtLeast label="TMDB score" steps={RATINGS} say={r => `${r}+`} tip={r => `scored ${r} of 10 or more`} value={picks.minRating} onPick={minRating => onChange({ minRating })} />
    </>
  )
}

/** Discover's filters; what is never shown (genres, languages) is kept on this device. */
export function DiscoverFilterSheet({ type, filters, onChange, onClose }: { type: TypePick; filters: DiscoverPicks; onChange: (f: DiscoverPicks) => void; onClose: () => void }) {
  const genres = useGenreChoices(type)
  const set = (patch: Partial<DiscoverPicks>) => onChange({ ...filters, ...patch })
  const hidden = hiddenNames(filters.hideGenres, genres, type)
  const toggled = (list: readonly string[], v: string) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const hide = (names: string[]) => set({ hideGenres: withHidden(filters.hideGenres, genres, type, names) })
  // The order stands beside the button, so Reset leaves it.
  return (
    <FilterSheet picked={pickCount({ ...filters, sort: null }, type) > 0} resetTip="Reset every filter, the hidden genres and languages too" onReset={() => onChange({ ...clearedPicks(filters, type), sort: filters.sort })} onClose={onClose}>
      <TitleChips
        genres={genres} picks={{ genre: filters.genre?.name ?? null, fromYear: filters.fromYear, minRating: filters.minRating, notInLibrary: filters.hideLibrary }}
        onChange={({ genre, notInLibrary, ...rest }) => set({
          ...rest, ...(genre !== undefined && { genre: genres.find(g => g.name === genre) ?? null }), ...(notInLibrary !== undefined && { hideLibrary: notInLibrary }),
        })}
      />
      <AtLeast label="Votes" steps={VOTES} say={shortVotes} tip={v => `rated by ${num(v)} people or more`} value={filters.minVotes} onPick={minVotes => set({ minVotes })} />
      {genres.length > 0 && (
        <FilterChips
          label="Hide genres" all="None" onClear={() => hide([])} picked={hidden} onToggle={v => hide(toggled(hidden, v))}
          options={genres.map(g => { const only = hiddenOnlyIn(filters.hideGenres, g, type); return { value: g.name, label: only ? `${g.name} · ${TYPE_NAME[only]} only` : g.name } })}
        />
      )}
      <FilterChips
        label="Hide languages" all="None" onClear={() => set({ hideLanguages: [] })} picked={filters.hideLanguages} onToggle={v => set({ hideLanguages: toggled(filters.hideLanguages, v) })}
        options={DISCOVER_LANGUAGES.map(l => ({ value: l.code, label: l.label }))}
      />
    </FilterSheet>
  )
}

export function ServicesPicker({ type, onDone }: { type: TypePick; onDone?: () => void }) {
  const { services, toggleService } = useMediaPrefs()
  const providers = useServiceChoices(type)
  return (
    <div className="space-y-2">
      <p className="text-meta text-fg-muted">Pick the services you pay for in Norway. <span className="text-micro text-fg-faint">{JUSTWATCH_CREDIT}</span></p>
      {providers.isLoading ? <SkeletonGrid count={6} /> : (
        <div className="flex flex-wrap gap-2">
          {providers.data.slice(0, 24).map(p => (
            <button key={p.provider_id} type="button" aria-pressed={services.includes(p.provider_id)} onClick={() => toggleService(p.provider_id)}
              className="press-feedback flex min-h-[44px] items-center gap-2 group-box rounded-control px-2 aria-pressed:border-accent-500 aria-pressed:bg-accent-50">
              <img src={posterUrl(p.logo_path, 'w92')} alt="" className="h-7 w-7 rounded-md" />
              <span className="text-meta font-medium text-fg">{p.provider_name}</span>
            </button>
          ))}
        </div>
      )}
      {services.length > 0 && onDone && <Button size="sm" variant="primary" onClick={onDone}>Show titles</Button>}
    </div>
  )
}
