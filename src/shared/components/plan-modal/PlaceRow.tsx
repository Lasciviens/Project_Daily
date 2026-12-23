// ─────────────────────────────────────────────────────────────────────────────
//  The item screen's Location row (186; owner, 02.11.2026: "Can we use that
//  [EnTur] as location finding?"): a field with no edges, "Location" — the
//  saved Home/Work places (Settings → Places) as it opens, EnTur's stops,
//  addresses and named places as you type (the transit card's own search),
//  and "Use … as typed" (a name, no map pin). A picked place reads
//  "Jernbanetorget, Oslo" with a pin (a crossed-out pin: no map pin); × takes
//  it off, a tap searches again. Apple Calendar gets the name and the pin; the
//  pin is what lets the iPhone's Time to Leave work. A cinema trip's row reads
//  "Cinema" and offers the places of earlier cinema trips first (215).
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Combobox, ComboboxInput, ComboboxOption } from '@headlessui/react'
import { Briefcase, Clapperboard, Home, MapPin, MapPinOff, Pencil, X } from 'lucide-react'
import { Truncate } from '../../ui'
import { FieldOptions } from '../FieldOptions'
import { typingHints } from './fieldStyles'
import { placeFromGeo, placeFromSaved, placeFromText, placeLabel, placeOfRow, type ItemPlace } from '../../../features/items/itemPlace'
import { useStopSearch } from '../../../features/home/hooks/useTransitQueries'
import { placeLine } from '../../../features/home/api/enturGeocoder'
import { useTransitStops } from '../../../features/home/hooks/useTransitStops'
import { findPlace, PLACE_LABEL, type PlaceKind } from '../../../features/home/transitPlaces'

const ROW = 'flex min-h-11 w-full items-center gap-2.5 px-3.5 text-lead'

export function PlaceRow({ value, onChange, mark, label = 'Location', earlier }: {
  value: ItemPlace | null
  onChange: (place: ItemPlace | null) => void
  mark?: ReactNode
  /** The row's name: "Cinema" for a cinema trip. */
  label?: string
  /** Earlier places of this kind, offered first (rows read back: each cleaned through placeOfRow). */
  earlier?: readonly unknown[]
}) {
  const [editing, setEditing] = useState(false)
  // A saved stop just picked has no pin of its own: look it up once (never for a place the screen opened with).
  const [pinFor, setPinFor] = useState<string | null>(null)
  const pick = (p: ItemPlace) => {
    onChange(p)
    setPinFor(p.id && p.lat === undefined ? p.id : null)
    setEditing(false)
  }
  if (editing || !value) {
    return (
      <div className={ROW}>
        <MapPin aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
        <PlaceSearch autoFocus={editing} onPick={pick} onClose={() => setEditing(false)} label={label} earlier={earlier} />
        {mark}
      </div>
    )
  }
  const pinned = value.lat !== undefined && value.lon !== undefined
  const looking = !!pinFor && value.id === pinFor && !pinned
  return (
    <div className={ROW}>
      {pinned || looking ? <MapPin aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" /> : <MapPinOff aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />}
      <button type="button" onClick={() => setEditing(true)} className="min-w-0 flex-1 py-2 text-left text-fg"
        aria-label={`${label}: ${placeLabel(value)}${pinned ? '' : ', no map pin'} — change it`}
        title={pinned ? 'Apple Calendar gets its map pin (Time to Leave)' : looking ? 'Finding its map pin…' : 'No map pin'}>
        <bdi className="block min-w-0"><Truncate>{placeLabel(value)}</Truncate></bdi>
      </button>
      <button type="button" onClick={() => onChange(null)} aria-label={`Remove the ${label.toLowerCase()}`}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-fg-faint hover:bg-surface-hover hover:text-fg">
        <X aria-hidden className="h-4 w-4" />
      </button>
      {mark}
      {looking && <PinLookup place={value} onFound={p => { onChange(p); setPinFor(null) }} />}
    </div>
  )
}

type Choice = { key: string; place: ItemPlace; label: string; sub?: string; kind: 'saved-home' | 'saved-work' | 'earlier' | 'found' | 'typed' }

/** The search, in the row; its queries run only once something is typed (the saved places are read with the page). */
function PlaceSearch({ onPick, onClose, autoFocus, label, earlier }: {
  onPick: (p: ItemPlace) => void
  onClose: () => void
  autoFocus: boolean
  label: string
  earlier?: readonly unknown[]
}) {
  const [query, setQuery] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const [debounced, setDebounced] = useState('')
  // 300 ms: a search per pause in typing, not per key (as the transit card's).
  useEffect(() => { const id = setTimeout(() => setDebounced(query.trim()), 300); return () => clearTimeout(id) }, [query])
  const found = useStopSearch(debounced)
  const { stops } = useTransitStops()

  const choices: Choice[] = []
  // Earlier places of this kind first (a cinema trip's cinemas), once each, those that match what is typed.
  const seenEarlier = new Set<string>()
  for (const raw of earlier ?? []) {
    const place = placeOfRow(raw)
    const name = place ? placeLabel(place) : ''
    if (!place || seenEarlier.has(name.toLowerCase()) || (query.trim() && !name.toLowerCase().includes(query.trim().toLowerCase()))) continue
    seenEarlier.add(name.toLowerCase())
    if (seenEarlier.size > 5) break
    choices.push({ key: `earlier-${choices.length}`, place, label: place.name, sub: place.locality ?? `an earlier ${label.toLowerCase()}`, kind: 'earlier' })
  }
  if (debounced.length < 2) {
    for (const kind of ['home', 'work'] as PlaceKind[]) {
      const s = findPlace(stops, kind)
      const place = s ? placeFromSaved(s) : null
      if (place) choices.push({ key: `saved-${kind}`, place, label: PLACE_LABEL[kind], sub: placeLabel(place), kind: `saved-${kind}` })
    }
  } else {
    const seen = new Set<string>()
    for (const g of found.data ?? []) {
      const place = placeFromGeo(g)
      // Two of EnTur's entries that read the same (a stop and its group) are one choice here: the first, a stop.
      const label = place ? placeLabel(place).toLowerCase() : ''
      if (!place || seen.has(label)) continue
      seen.add(label)
      choices.push({ key: `found-${g.id}`, place, label: place.name, sub: placeLine(g), kind: 'found' })
    }
  }
  const typed = placeFromText(query)
  if (typed) choices.push({ key: 'typed', place: typed, label: `Use “${typed.name}”`, sub: 'as typed · no map pin', kind: 'typed' })
  const note = debounced.length >= 2 && found.isError ? 'Place search is not answering — use what you typed'
    : debounced.length >= 2 && found.isSuccess && !found.data?.length ? 'Nothing found in Norway — use what you typed' : null

  return (
    <Combobox<Choice | null> value={null} onChange={c => { if (c) onPick(c.place) }} onClose={() => { if (!query) onClose() }} immediate>
      <div className="relative min-w-0 flex-1">
        <ComboboxInput
          ref={field}
          autoFocus={autoFocus}
          aria-label={`${label}: search a place`}
          placeholder={label}
          maxLength={120}
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery('') } }}
          // Leaving the field with words typed and nothing picked (another row, closing the screen) keeps them as a typed
          // place — never dropped without a word (as the labels do); a picked option keeps the focus here, so it never adds twice.
          onBlur={() => { if (typed) onPick(typed); else onClose() }}
          {...typingHints('q-place', 'search')}
          className="input-bare pb-0 text-lead"
        />
        {(choices.length > 0 || note) && (
          // Not modal (as the screen's other pickers). Below the row, sized to what the keyboard leaves (FieldOptions).
          <FieldOptions field={field} align="start" gap={8} className="min-w-[15rem]">
            {note && <p className="px-3 py-2 text-meta text-fg-muted">{note}</p>}
            {choices.map(c => (
              <ComboboxOption key={c.key} value={c} className="menu-item cursor-pointer data-[focus]:bg-surface-hover">
                {c.kind === 'earlier' ? <Clapperboard aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
                  : c.kind === 'saved-home' ? <Home aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
                  : c.kind === 'saved-work' ? <Briefcase aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
                  : c.kind === 'typed' ? <Pencil aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
                  : <MapPin aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />}
                <span className="flex min-w-0 flex-1 flex-col">
                  <bdi className="min-w-0"><Truncate>{c.label}</Truncate></bdi>
                  {c.sub && <bdi className="min-w-0 text-meta text-fg-muted"><Truncate>{c.sub}</Truncate></bdi>}
                </span>
              </ComboboxOption>
            ))}
          </FieldOptions>
        )}
      </div>
    </Combobox>
  )
}

/**
 * A saved stop has no coordinates of its own: EnTur's search by its name finds the same stop (by id) with them. The
 * app's own lookup, not a search someone typed: it goes without the phone's position as a ranking hint (`near: false`).
 */
function PinLookup({ place, onFound }: { place: ItemPlace; onFound: (p: ItemPlace) => void }) {
  const found = useStopSearch(place.name, { near: false })
  useEffect(() => {
    const hit = found.data?.find(g => g.id === place.id)
    const pinned = hit ? placeFromGeo({ ...hit, name: place.name, locality: place.locality }) : null
    if (pinned?.lat !== undefined) onFound(pinned)
  }, [found.data, place, onFound])
  return null
}
