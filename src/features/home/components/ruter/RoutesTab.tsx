import { useState, useMemo, useEffect, useRef } from 'react'
import { ArrowUpDown, LocateFixed, Plus, RefreshCw, Save, X } from 'lucide-react'
import { quayLabel, type StopResult, type TransitPlace, type TripPattern } from '../../api/ruterApi'
import { useTransitRoutes, type UserTransitRoute } from '../../hooks/useTransitRoutes'
import { useTransitStops, type UserTransitStop } from '../../hooks/useTransitStops'
import { useTransitRecentSearches, type RecentSearch } from '../../hooks/useTransitRecentSearches'
import { useGeolocation } from '../../hooks/useGeolocation'
import { useStopDirections, useStopPosition, useTrips } from '../../hooks/useTransitQueries'
import { Button, IconButton, RowList, SectionLabel, Skeleton, Truncate, cx } from '../../../../shared/ui'
import { StopSearchInput } from './StopSearchInput'
import { TripCard } from './TripCard'
import { VehicleSlot } from './VehicleSlot'
import { fmtLastUpdated, fmtTime, stopChipLine } from './transitUtils'
import { firstRideCall, groupTripsByRoute, tripKey, tripStep } from './tripRoutes'
import { useElementWidthRem } from '../../../../shared/hooks/useElementWidth'
import { toast } from '../../../../app/store'
import { DateInput } from '../../../../shared/components/DateInput'
import { todayStr as todayString } from '../../../../shared/utils/dateUtils'
import { findPlace } from '../../transitPlaces'
import { PlaceButtons } from './PlaceButtons'
import { WorkTripButton } from './WorkTripButton'
import { workDirectionOf } from '../../workTrip'
import { Select } from '../../../../shared/components/Select'

interface RoutesTabProps {
  /** False while the surrounding widget/sheet is closed: no fetching then. */
  active: boolean
  now: number
  // Lets Settings' "Favourite routes" list select a route here: TransitPanel
  // sets pendingRouteId + switches to this tab; this effect applies it once,
  // then reports back so TransitPanel clears it.
  pendingRouteId?:   string | null
  onRouteConsumed?:  () => void
  /** A saved stop to plan to from here, once (Home's To home / To work shortcuts). */
  pendingStopId?:    string | null
  onStopConsumed?:   () => void
}

// Inline "name this route" form — appears both under the draft planner and
// under a search result; was duplicated identically in both spots.
function SaveRouteForm({
  label, onLabelChange, onSave, onCancel, saving, placeholder, heading,
}: {
  label:         string
  onLabelChange: (v: string) => void
  onSave:        () => void
  onCancel:      () => void
  saving:        boolean
  placeholder:   string
  heading?:      string
}) {
  return (
    <div className="space-y-2">
      {heading && <p className="section-label">{heading}</p>}
      <div className="flex items-center gap-2">
        <input
          value={label} onChange={e => onLabelChange(e.target.value)}
          placeholder={placeholder} autoFocus
          onKeyDown={e => e.key === 'Enter' && onSave()}
          aria-label="Route name"
          className="input min-w-0 flex-1"
        />
        <Button variant="primary" onClick={onSave} disabled={!label.trim()} loading={saving}>Save route</Button>
        <IconButton label="Cancel" onClick={onCancel}><X /></IconButton>
      </div>
    </div>
  )
}

type LocationState = 'idle' | 'loading' | 'granted' | 'denied' | 'error'
type WhenPreset    = 'now' | '+15' | '+30' | '+1h' | 'arriveBy' | 'custom'
type TripMode      = 'departAt' | 'arriveBy'

interface SearchParams {
  from:           TransitPlace
  to:             TransitPlace
  /** Optional stop the trip must pass through (EnTur's `via` argument). */
  via?:           TransitPlace | null
  dateTime?:      string
  arriveBy:       boolean
  label:          string
  preferredLine?: string
  version:        number
}

function getCurrentLocation(): Promise<TransitPlace> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Geolocation not supported')); return }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ kind: 'coords', lat: pos.coords.latitude, lon: pos.coords.longitude, name: 'Current location' }),
      err => reject(err),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    )
  })
}


function nowTimeString(): string {
  const d = new Date()
  const mins = Math.ceil(d.getMinutes() / 15) * 15
  const rounded = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), mins)
  return `${String(rounded.getHours()).padStart(2, '0')}:${String(rounded.getMinutes()).padStart(2, '0')}`
}

function timeSlots(): string[] {
  const slots: string[] = []
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 15, 30, 45]) {
      slots.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`)
    }
  }
  return slots
}
const TIME_SLOTS = timeSlots()

function offsetISO(now: number, offsetMins: number): string {
  return new Date(now + offsetMins * 60_000).toISOString()
}

function toTransitPlace(s: StopResult): TransitPlace | null {
  if (s.id.startsWith('NSR:')) return { kind: 'stop', id: s.id, name: s.name }
  if (s.lat !== undefined && s.lon !== undefined) return { kind: 'coords', lat: s.lat, lon: s.lon, name: s.name }
  return null
}

function planningLabel(preset: WhenPreset, mode: TripMode, dateTime: string | undefined): string {
  const modeLabel = (preset === 'arriveBy' || (preset === 'custom' && mode === 'arriveBy')) ? 'Arrive by' : 'Leave'
  if (preset === 'now') return 'Leave now'
  if (dateTime) {
    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    return `${modeLabel} ${DAYS[new Date(dateTime).getDay()]} ${fmtTime(dateTime)}`
  }
  return `${modeLabel} now`
}

function suggestLabel(from: TransitPlace, to: TransitPlace): string {
  return `${from.name.split(',')[0].trim()} → ${to.name.split(',')[0].trim()}`
}

// Stop card with quay direction hints.
// Uses fetchStopDirections (lightweight: 20 departures, one per line+destination)
// to get "Toward Oslo S" / "Toward Snarøya" labels from real departure context.
const PLACE_DOT: Record<'From' | 'Via' | 'To', string> = { From: 'bg-danger', Via: 'bg-warn', To: 'bg-success' }

function PlaceDisplay({ place, label, onClear }: { place: TransitPlace; label: 'From' | 'Via' | 'To'; onClear: () => void }) {

  const { data: hints = [] } = useStopDirections(place.kind === 'stop' ? place.id : null)

  const directions = useMemo(() => [...new Set(hints.map(quayLabel))], [hints])

  return (
    <div className="flex items-center gap-2 px-2.5 py-2 bg-surface-2 border border-line rounded-row min-h-[44px]">
      <span aria-hidden className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${PLACE_DOT[label]}`} />
      <div className="flex-1 min-w-0">
        <Truncate as="p" className="text-body font-medium text-fg leading-snug">{place.name}</Truncate>
        {directions.length > 0 && (
          <Truncate as="p" className="text-micro text-fg-muted leading-tight">{directions.join(' · ')}</Truncate>
        )}
      </div>
      <IconButton label={`Clear ${label.toLowerCase()} stop`} onClick={onClear}><X /></IconButton>
    </div>
  )
}

function SavedRouteChip({ route, active, onSelect, onDelete }: {
  route: UserTransitRoute; active: boolean; onSelect: () => void; onDelete: () => void
}) {
  return (
    <div className="relative group inline-flex">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className={cx(
          'flex min-h-[44px] flex-col rounded-row border py-2 pl-3 pr-8 text-left transition-colors duration-150',
          active ? 'border-accent-500 bg-accent-500 text-on-accent' : 'border-line bg-surface text-fg-2 hover:bg-surface-hover',
        )}
      >
        <span className="text-meta font-semibold leading-tight">{route.label}</span>
        <Truncate fullText={`${route.from_stop_name.split(',')[0]} → ${route.to_stop_name.split(',')[0]}`} className={`text-micro leading-tight mt-0.5 max-w-[130px] ${active ? 'text-on-accent/70' : 'text-fg-muted'}`}>
          {route.from_stop_name.split(',')[0]} → {route.to_stop_name.split(',')[0]}
        </Truncate>
      </button>
      {/* Always visible on touch; hover-revealed only where hover exists. */}
      <button
        type="button"
        onClick={e => { e.stopPropagation(); onDelete() }}
        aria-label={`Remove ${route.label}`}
        className={cx(
          'absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full transition-opacity duration-150',
          '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100',
          active ? 'bg-on-accent/20 text-on-accent' : 'bg-surface-2 text-fg-muted hover:bg-danger-soft hover:text-danger',
        )}
      ><X aria-hidden className="h-3.5 w-3.5" /></button>
    </div>
  )
}

export function RoutesTab({ active, now, pendingRouteId, onRouteConsumed, pendingStopId, onStopConsumed }: RoutesTabProps) {
  const { routes, addRoute, removeRoute } = useTransitRoutes()
  const { stops: savedStops, isLoading: stopsLoading } = useTransitStops()
  const { recent: recentSearches, recordSearch } = useTransitRecentSearches()
  const { data: geo, dataUpdatedAt: geoUpdatedAt } = useGeolocation()

  const [draftFrom,      setDraftFrom]      = useState<TransitPlace | null>(null)
  const [draftTo,        setDraftTo]        = useState<TransitPlace | null>(null)
  const [draftVia,       setDraftVia]       = useState<TransitPlace | null>(null)
  // The From/Via/To card: the stop lists are as wide as it (StopSearchInput widthFrom).
  const placesCard = useRef<HTMLDivElement>(null)
  const [showVia,        setShowVia]        = useState(false)
  const [fromLocState,   setFromLocState]   = useState<LocationState>('idle')
  const [toLocState,     setToLocState]     = useState<LocationState>('idle')
  const [draftWhen,      setDraftWhen]      = useState<WhenPreset>('now')
  const [draftDate,      setDraftDate]      = useState(todayString)
  const [draftTime,      setDraftTime]      = useState(nowTimeString)
  const [draftMode,      setDraftMode]      = useState<TripMode>('departAt')
  const [draftLine,      setDraftLine]      = useState('')
  const [showLineFilter, setShowLineFilter] = useState(false)
  const [formCollapsed,  setFormCollapsed]  = useState(false)
  const [search,         setSearch]         = useState<SearchParams | null>(null)
  const [saveLabel,      setSaveLabel]      = useState('')
  const [showSaveForm,   setShowSaveForm]   = useState(false)
  const [saving,         setSaving]         = useState(false)
  // How many steps of trips each results list shows (tripStep trips a step).
  const [bestSteps,      setBestSteps]      = useState(1)
  const [otherSteps,     setOtherSteps]     = useState(1)
  const [autoFilledFrom, setAutoFilledFrom] = useState(false)

  // Prefill "From" with the user's real location once it's available, so
  // planning a trip doesn't require tapping 📍 every time — but only once,
  // and only if From is still empty, so it never fights a manual choice or
  // re-fills itself right after the user clears it on purpose.
  if (!autoFilledFrom && !draftFrom && geo?.source === 'gps') {
    setDraftFrom({ kind: 'coords', lat: geo.lat, lon: geo.lon, name: 'Current location' })
    setAutoFilledFrom(true)
  }
  // The panel's "Location from … · Update" (TransitPanel) refreshes the shared
  // fix; a From still set to the current location follows it.
  const [seenGeoAt, setSeenGeoAt] = useState(geoUpdatedAt)
  if (geoUpdatedAt !== seenGeoAt) {
    setSeenGeoAt(geoUpdatedAt)
    if (geo?.source === 'gps' && draftFrom?.kind === 'coords' && draftFrom.name === 'Current location') {
      setDraftFrom({ kind: 'coords', lat: geo.lat, lon: geo.lon, name: 'Current location' })
    }
  }

  // A favorite Route selected from the Settings tab lands here once, applied
  // the same way tapping a "Saved routes" chip would.
  useEffect(() => {
    if (!pendingRouteId) return
    const route = routes.find(r => r.id === pendingRouteId)
    if (route) applyPreset(route)
    onRouteConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRouteId, routes])

  // Home's To home / To work: plan from here to that saved stop once the
  // saved stops have arrived, exactly like tapping the same button here.
  useEffect(() => {
    if (!pendingStopId) return
    const stop = savedStops.find(s => s.id === pendingStopId)
    if (!stop) return
    void planGpsToStop(stop, { fallbackToDefault: true })
    onStopConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingStopId, savedStops])

  // Saved stops that are not Home/Work — those two have their own buttons.
  const otherStops = useMemo(() => {
    const placeIds = new Set([findPlace(savedStops, 'home')?.id, findPlace(savedStops, 'work')?.id])
    return savedStops.filter(s => !placeIds.has(s.id))
  }, [savedStops])

  function clearVia() { setDraftVia(null); setShowVia(false) }

  const favoriteStops = useMemo(() => {
    const seen = new Set<string>()
    const stops: { id: string; name: string }[] = []
    for (const r of routes) {
      if (!seen.has(r.from_stop_id)) { seen.add(r.from_stop_id); stops.push({ id: r.from_stop_id, name: r.from_stop_name }) }
      if (!seen.has(r.to_stop_id))   { seen.add(r.to_stop_id);   stops.push({ id: r.to_stop_id,   name: r.to_stop_name   }) }
    }
    return stops
  }, [routes])

  function applyPreset(r: UserTransitRoute) {
    const from: TransitPlace = { kind: 'stop', id: r.from_stop_id, name: r.from_stop_name }
    const to:   TransitPlace = { kind: 'stop', id: r.to_stop_id,   name: r.to_stop_name   }
    setDraftFrom(from); setDraftTo(to); clearVia(); setDraftWhen('now'); setShowSaveForm(false)
    setSearch({ from, to, dateTime: undefined, arriveBy: false, label: 'Leave now',
      preferredLine: draftLine.trim() || undefined, version: (search?.version ?? 0) + 1 })
    setFormCollapsed(true)
  }

  function swapStops() { setDraftFrom(draftTo); setDraftTo(draftFrom) }

  // Every async action must give feedback on completion (AGENTS.md) — the
  // 'error' bucket (timeout / position unavailable) previously set state but
  // rendered NO message anywhere, so a GPS timeout failed completely silently
  // (only 'denied' had a visible message). A toast covers both branches.
  function reportLocationError(err: GeolocationPositionError): 'denied' | 'error' {
    if (err.code === 1) { toast.error('Location permission denied'); return 'denied' }
    toast.error(err.code === 3 ? 'Getting your location timed out' : 'Could not get your location')
    return 'error'
  }

  // Reuses the already-cached app-wide geolocation (shared with Weather, Home,
  // etc via useGeolocation's React Query cache) instead of hitting the browser
  // GPS API fresh on every click — a real bug this replaces: every "use current
  // location" action here called its own raw getCurrentLocation(), ignoring the
  // cache entirely and re-prompting/re-computing location every single time.
  async function resolveGpsPlace(): Promise<TransitPlace> {
    if (geo?.source === 'gps') return { kind: 'coords', lat: geo.lat, lon: geo.lon, name: 'Current location' }
    return getCurrentLocation()
  }

  async function planGpsToStop(stop: UserTransitStop, opts?: { fallbackToDefault?: boolean }) {
    setFromLocState('loading')
    try {
      const fallback = opts?.fallbackToDefault ? savedStops.find(s => s.is_default && s.id !== stop.id && s.stop_id.startsWith('NSR:')) : undefined
      const gpsPlace: TransitPlace = await resolveGpsPlace().catch(err => {
        if (!fallback) throw err
        toast.info(`No location — planning from ${fallback.label ?? fallback.stop_name}`)
        return { kind: 'stop', id: fallback.stop_id, name: fallback.label ?? fallback.stop_name }
      })
      const isAddress = !stop.stop_id.startsWith('NSR:')
      // Real bug fix: an address favorite has no NSR stop id, so passing it as
      // `{kind:'stop'}` sent an invalid id to EnTur's trip planner (silently no
      // results) — addresses need their stored lat/lon as coordinates instead.
      const toPlace: TransitPlace = isAddress && stop.lat != null && stop.lon != null
        ? { kind: 'coords', lat: stop.lat, lon: stop.lon, name: stop.label ?? stop.stop_name }
        : { kind: 'stop', id: stop.stop_id, name: stop.label ?? stop.stop_name }
      setDraftFrom(gpsPlace); setDraftTo(toPlace); clearVia(); setFromLocState('granted')
      setSearch({
        from: gpsPlace, to: toPlace, dateTime: undefined, arriveBy: false,
        label: 'Leave now', preferredLine: undefined,
        version: (search?.version ?? 0) + 1,
      })
      setShowSaveForm(false); setFormCollapsed(true)
    } catch (e) {
      setFromLocState(reportLocationError(e as GeolocationPositionError))
    }
  }

  async function locateFor(side: 'from' | 'to') {
    const setState = side === 'from' ? setFromLocState : setToLocState
    const setPlace = side === 'from' ? setDraftFrom    : setDraftTo
    setState('loading')
    try {
      const place = await resolveGpsPlace()
      setPlace(place); setState('granted')
    } catch (e) {
      setState(reportLocationError(e as GeolocationPositionError))
    }
  }

  function handlePlan() {
    if (!draftFrom || !draftTo) return
    let dateTime: string | undefined
    if      (draftWhen === '+15')      dateTime = offsetISO(now, 15)
    else if (draftWhen === '+30')      dateTime = offsetISO(now, 30)
    else if (draftWhen === '+1h')      dateTime = offsetISO(now, 60)
    else if (draftWhen === 'arriveBy') dateTime = new Date(`${todayString()}T${draftTime}`).toISOString()
    else if (draftWhen === 'custom')   dateTime = new Date(`${draftDate}T${draftTime}`).toISOString()
    setSearch({
      from: draftFrom, to: draftTo, via: draftVia, dateTime,
      arriveBy: draftWhen === 'arriveBy' || (draftWhen === 'custom' && draftMode === 'arriveBy'),
      label: planningLabel(draftWhen, draftMode, dateTime),
      preferredLine: draftLine.trim() || undefined,
      version: (search?.version ?? 0) + 1,
    })
    setShowSaveForm(false); setFormCollapsed(true)
    // Only stop→stop searches can be recorded (the recent-searches table has
    // no coordinate columns, so an address/GPS endpoint can't be represented;
    // nor a via column, so a via trip isn't recorded either).
    if (!draftVia && draftFrom.kind === 'stop' && draftTo.kind === 'stop') {
      recordSearch({ id: draftFrom.id, name: draftFrom.name }, { id: draftTo.id, name: draftTo.name })
    }
  }

  function planFromRecent(r: RecentSearch) {
    const from: TransitPlace = { kind: 'stop', id: r.from_stop_id, name: r.from_stop_name }
    const to:   TransitPlace = { kind: 'stop', id: r.to_stop_id,   name: r.to_stop_name   }
    setDraftFrom(from); setDraftTo(to); clearVia(); setDraftWhen('now'); setShowSaveForm(false)
    setSearch({ from, to, dateTime: undefined, arriveBy: false, label: 'Leave now',
      preferredLine: undefined, version: (search?.version ?? 0) + 1 })
    setFormCollapsed(true)
  }

  // Reset the load-more window whenever a fresh search runs.
  const [seenVersion, setSeenVersion] = useState(search?.version)
  if (seenVersion !== search?.version) {
    setSeenVersion(search?.version)
    setBestSteps(1)
    setOtherSteps(1)
  }

  const { data, isLoading, error, refetch, isFetching, dataUpdatedAt } = useTrips(search, { enabled: active })

  const { filteredData, lineFilterActive, lineMatchCount } = useMemo(() => {
    if (!data) return { filteredData: undefined, lineFilterActive: false, lineMatchCount: 0 }
    const pref = search?.preferredLine?.trim().toLowerCase()
    if (!pref) return { filteredData: data, lineFilterActive: false, lineMatchCount: 0 }
    const matched = data.filter(trip =>
      trip.legs.some(leg => leg.line?.toLowerCase() === pref || leg.line?.toLowerCase().includes(pref))
    )
    return { filteredData: matched.length > 0 ? matched : data, lineFilterActive: true, lineMatchCount: matched.length }
  }, [data, search?.preferredLine])

  // Left: the best trip's route; right: trips on other lines or stops (tripRoutes.ts).
  const groups = useMemo(() => groupTripsByRoute(filteredData ?? []), [filteredData])
  // A trip planned to or from the saved Work place logs the work day (222): by the places the search was given.
  // A trip from your location counts as leaving work within 300 m of Work's stop: its position, asked only then.
  const { data: workAt } = useStopPosition(findPlace(savedStops, 'work')?.stop_id, { enabled: active && search?.from.kind === 'coords' })
  const workDirection = search ? workDirectionOf(search.from, search.to, savedStops, workAt ?? null) : null
  const workAction = (trip: TripPattern) => (workDirection ? <WorkTripButton trip={trip} direction={workDirection} /> : undefined)

  // Saved routes are plain stop→stop pairs (no via column).
  const canSave = !!(search && !search.via && search.from.kind === 'stop' && search.to.kind === 'stop')
  const alreadySaved = canSave && routes.some(
    r => r.from_stop_id === (search!.from as { id: string }).id && r.to_stop_id === (search!.to as { id: string }).id
  )
  // Can save directly from draft (before planning) when both stops are NSR stops
  const draftCanSave = !formCollapsed && !draftVia && !!(draftFrom?.kind === 'stop' && draftTo?.kind === 'stop')
  const draftAlreadySaved = draftCanSave && routes.some(
    r => r.from_stop_id === (draftFrom as { id: string }).id && r.to_stop_id === (draftTo as { id: string }).id
  )

  async function handleSaveRoute() {
    if (!saveLabel.trim()) return
    // Use search state if available, fall back to draft state (before planning)
    const from = search?.from.kind === 'stop' ? search.from : draftFrom
    const to   = search?.to.kind   === 'stop' ? search.to   : draftTo
    if (!from || !to || from.kind !== 'stop' || to.kind !== 'stop') return
    setSaving(true)
    try {
      await addRoute(saveLabel.trim(), from as StopResult, to as StopResult)
      setSaveLabel(''); setShowSaveForm(false)
    } catch { /* toasted by the hook */ } finally { setSaving(false) }
  }

  const canPlan = !!(draftFrom && draftTo)
  // Two-up rows (place chips | route card, best route | other routes) from 44rem
  // of the tab's own width (THEME §6.6 W1: `@container`, never the viewport) —
  // a phone held sideways too; upright it is one compact column. The same width,
  // measured, sets how many trips a list shows (tripStep).
  const { ref: tabRef, width: tabRem } = useElementWidthRem()
  const twoUp = (tabRem ?? 0) >= 44
  const hasOther = groups.other.length > 0
  const step = tripStep(twoUp, hasOther)
  const twoColumns = 'grid grid-cols-1 items-start gap-x-4 gap-y-2 @[44rem]:grid-cols-2'

  return (
    <div ref={tabRef} className="@container space-y-3">
      {/* Row 2: one-tap trips from where you are on the left, the route card on the right */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {!stopsLoading && (
          <PlaceButtons stops={savedStops} disabled={fromLocState === 'loading'}
            onPick={stop => void planGpsToStop(stop, { fallbackToDefault: true })} />
        )}

        {/* Planner form — collapses to a summary bar after planning */}
        {formCollapsed && search ? (
          <div className={cx('flex w-fit max-w-full items-center gap-2 rounded-row border border-accent-500/30 bg-accent-50 py-2 pl-3 pr-1 @[30rem]:max-w-sm @[44rem]:ml-auto')}>
            {/* Route summary with colored origin/dest dots */}
            <div className="flex-1 min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-danger flex-shrink-0" />
                <Truncate as="p" className="text-meta font-medium text-fg-2">{search.from.name.split(',')[0]}</Truncate>
              </div>
              {search.via && (
                <div className="flex items-center gap-1.5 min-w-0">
                  <span aria-hidden className="w-2 h-2 rounded-full bg-warn flex-shrink-0" />
                  <Truncate as="p" className="text-meta text-fg-muted">via {search.via.name.split(',')[0]}</Truncate>
                </div>
              )}
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-success flex-shrink-0" />
                <Truncate as="p" className="text-meta font-medium text-fg-2">{search.to.name.split(',')[0]}</Truncate>
              </div>
              <p className="text-micro text-accent-600 pl-3.5">{search.label}</p>
            </div>
            {/* Refresh button — solid accent, always visible */}
            <IconButton label="Refresh routes" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={cx(isFetching && 'animate-spin motion-reduce:animate-none')} />
            </IconButton>
            <button
              onClick={() => setFormCollapsed(false)}
              className="text-meta font-medium text-accent-600 hover:text-accent-700 transition-colors duration-150 flex-shrink-0 min-h-[44px] px-2 flex items-center"
            >Edit</button>
          </div>
        ) : (
          <div className="w-full max-w-2xl space-y-3">

            {/* FROM + TO — grouped in a single card with a swap divider */}
            <div ref={placesCard} className="rounded-row border border-line bg-surface overflow-hidden divide-y divide-line">

              {/* FROM field */}
              <div className="px-3 pt-3 pb-3">
                {draftFrom ? (
                  <PlaceDisplay place={draftFrom} label="From" onClear={() => { setDraftFrom(null); setFromLocState('idle') }} />
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 min-w-0">
                        <StopSearchInput placeholder="From — stop or address…" favorites={favoriteStops} widthFrom={placesCard}
                          onSelect={s => { const p = toTransitPlace(s); if (p) setDraftFrom(p) }} />
                      </div>
                      <button
                        onClick={() => locateFor('from')}
                        disabled={fromLocState === 'loading'}
                        title="Use current location"
                        aria-label="Use current location"
                        className="icon-btn shrink-0 disabled:opacity-50"
                      >
                        <LocateFixed aria-hidden className={cx('h-[18px] w-[18px]', fromLocState === 'loading' && 'animate-pulse')} />
                      </button>
                    </div>
                    {fromLocState === 'denied' && (
                      <span className="text-micro text-danger block">Location permission denied</span>
                    )}
                  </div>
                )}
              </div>

              {/* Middle row: add a via stop · swap From/To */}
              {((!draftVia && !showVia) || (draftFrom && draftTo)) && (
                <div className="flex items-center justify-between gap-2 px-3">
                  {!draftVia && !showVia ? (
                    <button title="Via stop — add a via stop" type="button" onClick={() => setShowVia(true)}
                      className="flex min-h-[44px] items-center gap-1.5 text-meta font-medium text-fg-muted transition-colors duration-150 hover:text-accent-600">
                      <Plus aria-hidden className="h-3.5 w-3.5" /> Via stop
                    </button>
                  ) : <span />}
                  {draftFrom && draftTo && (
                    <button type="button" onClick={swapStops}
                      className="flex min-h-[44px] items-center gap-1 px-1 text-meta text-fg-muted transition-colors duration-150 hover:text-accent-600">
                      <ArrowUpDown aria-hidden className="h-3.5 w-3.5" /> Swap
                    </button>
                  )}
                </div>
              )}

              {/* VIA — optional; the trip must pass through this stop */}
              {draftVia ? (
                <div className="px-3 py-3">
                  <PlaceDisplay place={draftVia} label="Via" onClear={clearVia} />
                </div>
              ) : showVia && (
                <div className="flex items-center gap-1.5 px-3 py-3">
                  <div className="min-w-0 flex-1">
                    <StopSearchInput placeholder="Via — pass through this stop…" favorites={favoriteStops} widthFrom={placesCard}
                      onSelect={s => { const p = toTransitPlace(s); if (p) setDraftVia(p) }} />
                  </div>
                  <IconButton label="Remove via stop" onClick={clearVia}><X /></IconButton>
                </div>
              )}

              {/* TO field */}
              <div className="px-3 pt-3 pb-3">
                {draftTo ? (
                  <PlaceDisplay place={draftTo} label="To" onClear={() => { setDraftTo(null); setToLocState('idle') }} />
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 min-w-0">
                        <StopSearchInput placeholder="To — stop or address…" favorites={favoriteStops} widthFrom={placesCard}
                          onSelect={s => { const p = toTransitPlace(s); if (p) setDraftTo(p) }} />
                      </div>
                      <button
                        onClick={() => locateFor('to')}
                        disabled={toLocState === 'loading'}
                        title="Use current location"
                        aria-label="Use current location"
                        className="icon-btn shrink-0 disabled:opacity-50"
                      >
                        <LocateFixed aria-hidden className={cx('h-[18px] w-[18px]', toLocState === 'loading' && 'animate-pulse')} />
                      </button>
                    </div>
                    {toLocState === 'denied' && (
                      <span className="text-micro text-danger block">Location permission denied</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* When chips + line filter trigger, same row */}
            <div>
              <div className="flex flex-wrap items-center gap-1.5 mb-2">
                {(['now', '+15', '+30', '+1h', 'arriveBy', 'custom'] as WhenPreset[]).map(p => (
                  <button key={p} onClick={() => setDraftWhen(p)}
                    className={`text-meta px-3 py-2 rounded-control border transition-colors duration-150 min-h-[44px] ${
                      draftWhen === p
                        ? 'bg-accent-500 text-on-accent border-accent-500'
                        : 'text-fg-2 border-line hover:border-accent-500/40'
                    }`}>
                    {p === 'now' ? 'Now' : p === 'arriveBy' ? 'Arrive by…' : p === 'custom' ? 'Custom…' : p}
                  </button>
                ))}

                {!showLineFilter ? (
                  <button onClick={() => setShowLineFilter(true)}
                    className="text-meta px-3 py-2 rounded-control border border-dashed border-line text-fg-muted hover:text-fg-2 hover:border-line-strong transition-colors duration-150 min-h-[44px]">
                    + Line №
                  </button>
                ) : (
                  <div className="flex items-center gap-1">
                    <input value={draftLine} onChange={e => setDraftLine(e.target.value)}
                      placeholder="e.g. 68" autoFocus
                      aria-label="Line number" className="input w-20" />
                    <IconButton label="Clear line filter" onClick={() => { setDraftLine(''); setShowLineFilter(false) }}><X /></IconButton>
                  </div>
                )}
              </div>

              {draftWhen === 'arriveBy' && (
                <div className="space-y-1">
                  <Select aria-label="Arrive by" value={draftTime} onChange={e => setDraftTime(e.target.value)}
                    className="select w-full">
                    {TIME_SLOTS.map(t => <option key={t} value={t}>{t}</option>)}
                  </Select>
                  <p className="text-micro text-fg-muted">Arrive by this time today</p>
                </div>
              )}

              {draftWhen === 'custom' && (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    {(['departAt', 'arriveBy'] as TripMode[]).map(m => (
                      <button key={m} onClick={() => setDraftMode(m)}
                        className={`flex-1 text-meta py-2 rounded-control border transition-colors duration-150 min-h-[44px] ${
                          draftMode === m ? 'bg-fg text-surface border-fg' : 'text-fg-muted border-line hover:border-line-strong'
                        }`}>
                        {m === 'departAt' ? 'Leave at' : 'Arrive by'}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <DateInput value={draftDate} onChange={setDraftDate} min={todayString()}
                      className="input min-w-0 flex-1" />
                    <Select value={draftTime} onChange={e => setDraftTime(e.target.value)} aria-label="Time"
                      className="select min-w-0 flex-1">
                      {TIME_SLOTS.map(t => <option key={t} value={t}>{t}</option>)}
                    </Select>
                  </div>
                </div>
              )}
            </div>

            {/* Plan button — only shown once both stops are picked */}
            {canPlan && (
              <Button variant="primary" block onClick={handlePlan}>Plan route</Button>
            )}

            {/* Save as favorite — available as soon as both stops are NSR stops */}
            {draftCanSave && !draftAlreadySaved && !showSaveForm && (
              <button title="Favourite — save as a favourite route"
                onClick={() => {
                  setSaveLabel(suggestLabel(draftFrom!, draftTo!))
                  setShowSaveForm(true)
                }}
                className="text-micro text-accent-600 hover:text-accent-700 transition-colors duration-150 min-h-[44px] flex items-center"
              >
                <Save aria-hidden className="mr-1 h-3.5 w-3.5" /> Favourite
              </button>
            )}
            {draftCanSave && !draftAlreadySaved && showSaveForm && (
              <SaveRouteForm
                label={saveLabel} onLabelChange={setSaveLabel}
                onSave={handleSaveRoute} onCancel={() => { setShowSaveForm(false); setSaveLabel('') }}
                saving={saving} placeholder="e.g. Work to home" heading="Name this route"
              />
            )}
          </div>
        )}
      </div>

      {fromLocState === 'loading' && !geo && (
        <p className="text-micro text-fg-muted">Getting location…</p>
      )}

      {/* Shortcuts — saved routes, other saved stops from here, recent searches */}
      {(routes.length > 0 || otherStops.length > 0 || (recentSearches.length > 0 && !formCollapsed)) && (
        <div className="space-y-3">
          {routes.length > 0 && (
            <div>
              <SectionLabel className="mb-1.5">Saved routes</SectionLabel>
              <RowList className="flex flex-wrap gap-2">
                {routes.map(r => {
                  const active = draftFrom?.kind === 'stop' && draftFrom.id === r.from_stop_id &&
                                 draftTo?.kind   === 'stop' && draftTo.id   === r.to_stop_id
                  return (
                    <SavedRouteChip key={r.id} route={r} active={active}
                      onSelect={() => applyPreset(r)}
                      onDelete={() => void removeRoute(r.id, r.label)} />
                  )
                })}
              </RowList>
            </div>
          )}

          {otherStops.length > 0 && (
            <div>
              <SectionLabel className="mb-1.5">From here to</SectionLabel>
              {/* Compact chips, two a row on an upright phone and three when wide: no empty track beside three. */}
              <div className="grid grid-cols-2 gap-2 @[40rem]:grid-cols-3">
                {otherStops.map(s => {
                  const name = s.label ?? s.stop_name.split(',')[0]
                  // The direction alone in the owner's "Tw" form; the platform as a badge.
                  const { direction, platform } = stopChipLine(s.quay_description)
                  const tip = `${name} — plan from here${s.quay_description ? ` (${s.quay_description})` : ''}`
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => planGpsToStop(s)}
                      title={tip}
                      aria-label={tip}
                      className="flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-row border border-line px-2.5 py-1 text-left text-meta text-fg-2 transition-colors duration-150 hover:bg-surface-hover"
                    >
                      <LocateFixed aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className="flex min-w-0 items-center gap-1">
                          <Truncate>{name}</Truncate>
                          {platform && <span aria-hidden className="shrink-0 rounded bg-surface-2 px-1 text-micro font-semibold tabular-nums text-fg-muted">{platform}</span>}
                        </span>
                        {direction && <Truncate fullText={s.quay_description ?? undefined} className="text-micro text-fg-muted">{direction}</Truncate>}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {recentSearches.length > 0 && !formCollapsed && (
            <div>
              <SectionLabel className="mb-1.5">Recent</SectionLabel>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map(r => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => planFromRecent(r)}
                    className="flex min-h-[44px] max-w-full items-center gap-1.5 rounded-row border border-line px-3 py-1.5 text-meta text-fg-2 transition-colors duration-150 hover:bg-surface-hover"
                  >
                    <Truncate className="max-w-[100px]">{r.from_stop_name.split(',')[0]}</Truncate>
                    <span aria-hidden className="text-fg-faint">→</span>
                    <Truncate className="max-w-[100px]">{r.to_stop_name.split(',')[0]}</Truncate>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Results: the best trip's route on the left, other routes on the right (one
          column on an upright phone, in the same order); with no other route the
          best route's trips fill both columns. */}
      {isLoading && (
        <div className={twoColumns}>
          <div className="space-y-2">{[0, 1].map(i => <Skeleton key={i} className="h-20 w-full" rounded="rounded-row" />)}</div>
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center gap-2 py-1 text-meta text-danger">
          <span>{(error as Error).message?.includes('Rate') ? 'Rate limited — wait a moment and retry.' : (error as Error).message}</span>
          <button type="button" onClick={() => refetch()} className="min-h-[44px] font-semibold text-accent-600">Retry</button>
        </div>
      )}

      {filteredData && search && (() => {
        // + Save on the left, "Updated HH:MM" right-aligned: above the left column,
        // or above both when the best route fills them.
        const head = (
          <div className="min-w-0 space-y-2">
            <div className="flex items-center gap-2">
              {canSave && !alreadySaved && !showSaveForm && (
                <button title="Save this route" onClick={() => { setSaveLabel(suggestLabel(search.from, search.to)); setShowSaveForm(true) }}
                  className="text-micro text-accent-600 hover:text-accent-700 transition-colors duration-150 min-h-[44px] flex items-center">
                  + Save
                </button>
              )}
              <span className="ml-auto text-micro tabular-nums text-fg-muted">{dataUpdatedAt ? `Updated ${fmtLastUpdated(dataUpdatedAt)}` : ''}</span>
            </div>

            {lineFilterActive && (
              <div className="text-micro px-3 py-2 rounded-control bg-accent-50 border border-accent-500/20 text-accent-700">
                {lineMatchCount > 0
                  ? `Showing ${lineMatchCount} trip${lineMatchCount !== 1 ? 's' : ''} using line ${search.preferredLine}`
                  : `No trips found with line ${search.preferredLine} — showing all`}
              </div>
            )}

            {canSave && !alreadySaved && showSaveForm && (
              <SaveRouteForm
                label={saveLabel} onLabelChange={setSaveLabel}
                onSave={handleSaveRoute} onCancel={() => { setShowSaveForm(false); setSaveLabel('') }}
                saving={saving} placeholder="Name this route…"
              />
            )}
          </div>
        )
        // Where each shown trip's first ride is now (Entur's Vehicle Positions): one question for the trips on screen.
        const best = groups.best.slice(0, bestSteps * step)
        const other = groups.other.slice(0, otherSteps * step)
        const rideCalls = [...best, ...other].sort((a, b) => a.departure.localeCompare(b.departure)).map(firstRideCall)
        const rideNote = (trip: TripPattern) => <VehicleSlot calls={rideCalls} call={firstRideCall(trip)} now={now} />
        const reader = <VehicleSlot calls={rideCalls} active={active} />
        const bestShown = best
          .map((trip, i) => <TripCard key={tripKey(trip)} trip={trip} now={now} tag={i === 0 ? 'Best' : undefined} action={workAction(trip)} note={rideNote(trip)} />)
        const bestMore = <ShowMore total={groups.best.length} shown={bestSteps * step} step={step} onMore={() => setBestSteps(n => n + 1)} />

        if (!hasOther) return (
          <div className="space-y-2">
            {reader}
            {head}
            {groups.best.length === 0
              ? <p className="text-body text-fg-muted">{search.via ? 'No trips found via that stop' : 'No trips found'}</p>
              : <section aria-label="Trips" className={twoColumns}>{bestShown}</section>}
            {bestMore}
          </div>
        )
        return (
          <div className={twoColumns}>
            <div className="@[44rem]:col-start-1 @[44rem]:row-start-1">{reader}{head}</div>
            <section aria-label="Fastest trips" className="min-w-0 space-y-2 @[44rem]:col-start-1 @[44rem]:row-start-2">
              {bestShown}
              {bestMore}
            </section>
            {/* The first Alternative tag is the column's label (owner). */}
            <section aria-label="Other routes" className="min-w-0 space-y-2 @[44rem]:col-start-2 @[44rem]:row-start-2">
              {other.map((trip, i) => <TripCard key={tripKey(trip)} trip={trip} now={now} tag={i === 0 ? 'Alternative' : undefined} action={workAction(trip)} note={rideNote(trip)} />)}
              <ShowMore total={groups.other.length} shown={otherSteps * step} step={step} onMore={() => setOtherSteps(n => n + 1)} />
            </section>
          </div>
        )
      })()}
    </div>
  )
}

function ShowMore({ total, shown, step, onMore }: { total: number; shown: number; step: number; onMore: () => void }) {
  if (total <= shown) return null
  const more = Math.min(step, total - shown)
  return (
    <button
      type="button"
      title={`Show ${more} more trip${more !== 1 ? 's' : ''}`}
      onClick={onMore}
      className="min-h-[44px] w-full border-t border-line pt-2 text-meta font-medium text-fg-muted transition-colors duration-150 hover:text-accent-600"
    >
      Show {more} more
    </button>
  )
}
