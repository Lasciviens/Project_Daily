import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import { useState } from 'react'
import { ChevronDown, EyeOff, Search } from 'lucide-react'
import { Button, Skeleton, SwitchLine } from '../../../shared/ui'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import { useGenreChoices, useServiceChoices } from '../hooks/useTypeChoices'
import { useMediaPrefs } from '../mediaPrefsStore'
import { DISCOVER_LANGUAGES, ignoredFilters, type DiscoverSort, type DiscoverTab } from '../discoverModel'
import { clearedPicks, pickCount, samePicks, type DiscoverPicks } from '../discoverPicks'
import { hiddenNames, hiddenOnlyIn, withHidden } from '../genres'
import { TYPE_NAME } from '../typePick'
import type { TypePick } from '../types'
import { POSTER_GRID } from './PosterTile'
import { Select } from '../../../shared/components/Select'

const YEARS = [2025, 2020, 2010, 2000, 1990, 1980]
const RATINGS = [6, 7, 8]
// IMDb's own advanced search offers a minimum number of votes; these are its steps.
const VOTES = [100, 1000, 10000, 100000]
const SORTS: { value: DiscoverSort; label: string }[] = [
  { value: 'popularity', label: 'Popular' },
  { value: 'rating', label: 'Best rated' },
  { value: 'newest', label: 'Newest' },
]
// A compact select: the field's name is its first option, so no label takes room.
const SELECT = 'input w-auto min-h-[36px] py-0 pl-2.5 pr-7 text-meta'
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

/** A "never show these" checklist: several picks, saved on this device. */
function HideChecklist<T extends string | number>({ label, options, picked, onChange }: {
  label: string
  options: { value: T; label: string }[]
  picked: T[]
  onChange: (next: T[]) => void
}) {
  const toggle = (v: T) => onChange(picked.includes(v) ? picked.filter(x => x !== v) : [...picked, v])
  return (
    <Popover className="relative">
      <PopoverButton title={`Hide ${label.toLowerCase()}`} aria-label={`Hide ${label.toLowerCase()}${picked.length ? ` (${picked.length})` : ''}`} className={`btn-ghost btn-sm min-h-[44px] gap-1.5 sm:min-h-[36px] ${picked.length ? 'text-accent-700' : ''}`}>
        <EyeOff aria-hidden className="h-3.5 w-3.5" />
        {label}{picked.length ? ` · ${picked.length}` : ''}
        <ChevronDown aria-hidden className="h-3.5 w-3.5" />
      </PopoverButton>
      <PopoverPanel anchor="bottom start" className="z-popover mt-1 max-h-80 w-60 overflow-y-auto glass glass-text rounded-menu p-1.5">
        {picked.length > 0 && (
          <button title="Show all again" type="button" onClick={() => onChange([])} className="mb-1 min-h-[40px] w-full rounded-control px-2 text-left text-meta font-semibold text-accent-600 hover:bg-surface-hover">
            Show all
          </button>
        )}
        {options.map(o => (
          <label key={o.value} className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-control px-2 text-body text-fg hover:bg-surface-hover">
            <input type="checkbox" checked={picked.includes(o.value)} onChange={() => toggle(o.value)} />
            {o.label}
          </label>
        ))}
      </PopoverPanel>
    </Popover>
  )
}

/**
 * The filters as a draft: picking changes nothing until Search, so a run of
 * changes sends one request with all of them (each pick used to refetch the
 * list at once). Remount it (key) to start from the applied filters again.
 */
export function FilterRow({ type, filters, onApply, tab, trending }: { type: TypePick; filters: DiscoverPicks; onApply: (f: DiscoverPicks) => void; tab: DiscoverTab; trending: boolean }) {
  const genres = useGenreChoices(type)
  const [draft, setDraft] = useState(filters)
  const set = (patch: Partial<DiscoverPicks>) => setDraft(d => ({ ...d, ...patch }))
  const num = (v: string) => (v ? Number(v) : null)
  const dirty = !samePicks(draft, filters)
  const ignored = ignoredFilters(tab, draft)
  return (
    <form
      className="flex flex-col gap-1.5 rounded-row border border-line bg-surface-2/50 p-2"
      onSubmit={e => { e.preventDefault(); onApply(draft) }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Select aria-label="Genre" className={SELECT} value={draft.genre?.name ?? ''} onChange={e => set({ genre: genres.find(g => g.name === e.target.value) ?? null })}>
          <option value="">Genre</option>
          {genres.map(g => <option key={g.name} value={g.name}>{g.name}</option>)}
        </Select>
        <Select aria-label="Released from" className={SELECT} value={draft.fromYear ?? ''} onChange={e => set({ fromYear: num(e.target.value) })}>
          <option value="">Year</option>
          {YEARS.map(y => <option key={y} value={y}>{y}+</option>)}
        </Select>
        <Select aria-label="TMDB score" className={SELECT} value={draft.minRating ?? ''} onChange={e => set({ minRating: num(e.target.value) })}>
          <option value="">Score</option>
          {RATINGS.map(r => <option key={r} value={r}>{r}+</option>)}
        </Select>
        <Select aria-label="Minimum votes" title="Ignore titles only a few people rated" className={SELECT} value={draft.minVotes ?? ''} onChange={e => set({ minVotes: num(e.target.value) })}>
          <option value="">Votes</option>
          {VOTES.map(v => <option key={v} value={v}>{shortVotes(v)} votes</option>)}
        </Select>
        {!trending && (
          <Select aria-label="Sort" className={SELECT} value={draft.sort ?? ''} onChange={e => set({ sort: (e.target.value || null) as DiscoverSort | null })}>
            <option value="">Order</option>
            {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
        )}
        <SwitchLine dense on={draft.hideLibrary} onChange={on => set({ hideLibrary: on })} label="Not in library" tip="Hide titles already in my library" />
        <HideChecklist label="Genres" options={genres.map(g => { const only = hiddenOnlyIn(draft.hideGenres, g, type); return { value: g.name, label: only ? `${g.name} · ${TYPE_NAME[only]} only` : g.name } })}
          picked={hiddenNames(draft.hideGenres, genres, type)} onChange={names => set({ hideGenres: withHidden(draft.hideGenres, genres, type, names) })} />
        <HideChecklist label="Languages" options={DISCOVER_LANGUAGES.map(l => ({ value: l.code, label: l.label }))} picked={draft.hideLanguages} onChange={hideLanguages => set({ hideLanguages })} />
        <Button type="submit" size="sm" variant="primary" icon={<Search />} disabled={!dirty}>Search</Button>
        {dirty && <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(filters)}>Undo</Button>}
        {(pickCount(draft, type) > 0 || pickCount(filters, type) > 0) && (
          <Button type="button" size="sm" variant="ghost" onClick={() => { const none = clearedPicks(draft, type); setDraft(none); onApply(none) }}>Clear</Button>
        )}
      </div>
      <p className="text-micro text-fg-muted empty:hidden" aria-live="polite">
        {dirty ? 'Changes apply when you press Search.' : ignored.length ? `This list ignores: ${ignored.join(', ')}.` : ''}
      </p>
    </form>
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

