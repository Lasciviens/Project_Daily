import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'
import { useDebouncedValue } from '../../../shared/hooks/useDebouncedValue'
import { livePage, passOverEntry, whenHistorySettled } from '../../../shared/hooks/useHistoryDismiss'
import { WHOLE_LIBRARY, placeFromQuery, placeToQuery } from '../libraryPlace'
import { useMediaPrefs } from '../mediaPrefsStore'
import { landedOn, openedOn, typeOf, withSearch, type LiveSearch } from '../mediaSearchRules'
import { isAnother, rememberSearch } from '../recentSearches'
import { pickFrom } from '../typePick'
import type { TypePick } from '../types'

const PATH = '/media'
/** The state of the entry a search was started with, and of a step the page itself made. */
const START = { mediaSearch: true }, STEP = { mediaStep: true }
const stateOf = (state: unknown) => (state ?? {}) as { mediaSearch?: boolean; mediaStep?: boolean }
/** The router numbers every entry it makes; one without a number was typed into the address bar. */
const numbered = () => (window.history.state as { idx?: unknown } | null)?.idx
/** What the switch was last set to on this device. Read when the page opens, so another tab's pick changes nothing here. */
const lastType = () => pickFrom(useMediaPrefs.getState().type)
const placeInHistory = () => { const at = numbered(); return typeof at === 'number' ? at : 0 }

/**
 * What Media is open on, the same in every view: the one search's words, All | Shows | Movies, and the library's status,
 * order and filters (mediaSearchRules.ts has the rules of the history). A pick acts at once and the address follows, once no
 * popup's own history entry is on top (`whenHistorySettled`: replaced while the filters' sheet is open, that entry would
 * take the address with it when the sheet closes). The box edits LOCAL state; the address follows once typing settles — a router update per keystroke can drop
 * letters on iOS — except the first letter on the overview, which pushes the search's one entry.
 */
export function useMediaSearchSession(overview: boolean) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navType = useNavigationType()
  const navigate = useNavigate()
  const { mediaSearch: start = false, mediaStep = false } = stateOf(location.state)
  const entry = () => ({ words: params.get('q') ?? '', type: typeOf(params), start, at: placeInHistory() })
  const [search, setSearch] = useState<LiveSearch>(() => openedOn(entry(), lastType()))
  const [place, setPlace] = useState(() => placeFromQuery(params))
  const [seen, setSeen] = useState(() => ({ key: location.key, at: placeInHistory(), passOver: false }))
  if (location.key !== seen.key) {
    const e = entry()
    // The page's own steps carry what is on screen (which may have run ahead of the address by now); a link brings its own.
    const link = navType === 'PUSH' ? !start && !mediaStep : navType === 'POP' && typeof numbered() !== 'number'
    let next = { search, passOver: false }
    if (link) next.search = openedOn(e, lastType())
    else if (navType === 'POP') next = landedOn(search, e, e.at < seen.at)
    else if (navType === 'PUSH' && start) next.search = { ...search, startedAt: e.at }
    setSeen({ key: location.key, at: e.at, passOver: next.passOver })
    if (next.search !== search) setSearch(next.search)
    if (link) setPlace(placeFromQuery(params))
  }
  const { words, type, named: typeNamed } = search
  /** An address naming all of it. */
  const named = useCallback((q: URLSearchParams, w = words) => withSearch(placeToQuery(place, q), { words: w, type, named: typeNamed }), [place, words, type, typeNamed])

  const latest = useRef(named)
  useLayoutEffect(() => { latest.current = named }, [named])

  // Takes the entry we are on out of the way, and goes to the one beneath: once, whatever changes until it lands.
  const leaveEntry = useCallback(() => whenHistorySettled(() => {
    const at = livePage(PATH)
    if (!at) return
    passOverEntry(PATH, latest.current(at.query, ''))
    navigate(-1)
  }), [navigate])
  useEffect(() => { if (seen.passOver) return leaveEntry() }, [seen.passOver, leaveEntry])

  const settled = useDebouncedValue(words, 200)
  useEffect(() => {
    if (seen.passOver || settled !== words) return
    return whenHistorySettled(() => {
      const at = livePage(PATH)
      if (!at) return
      const next = named(at.query)
      if (next.toString() !== at.query.toString()) setParams(next, { replace: true, state: at.state })
    })
  }, [seen, settled, words, named, setParams])

  // Leaving the results: the overview starts at the top, not at the results' scroll depth.
  const searching = overview && words.trim() !== ''
  const was = useRef(searching)
  useEffect(() => {
    if (was.current && !searching && overview) document.querySelector('[data-app-scroller]')?.scrollTo({ top: 0 })
    was.current = searching
  }, [searching, overview])

  // A search is remembered when it ends: the furthest it was typed, not what was left while deleting it.
  const typed = useRef('')
  const remember = useCallback(() => { rememberSearch(typed.current); typed.current = '' }, [])
  useEffect(() => {
    if (!settled.trim() || typed.current.startsWith(settled)) return
    if (typed.current && isAnother(typed.current, settled)) remember()
    typed.current = settled
  }, [settled, remember])
  useEffect(() => { if (!words.trim()) remember() }, [words, remember])
  useEffect(() => remember, [remember])

  /** ✕, Esc, an emptied box, the open Overview tab: the words go, everywhere. */
  const clear = () => {
    setSearch(s => ({ ...s, words: '', startedAt: null, left: false }))
    // On its own entry (read live: the first letter may not be drawn yet) the search takes that away too.
    if (overview && stateOf(livePage(PATH)?.state).mediaSearch) leaveEntry()
  }
  const change = (v: string) => {
    if (words.trim() && !v.trim()) { clear(); return }
    setSearch(s => ({ ...s, words: v }))
    if (overview && !words.trim() && v.trim()) setParams(named(params, v), { state: START })
  }
  /** Another view of the page: everything goes along. `whole`: the library without a status or a filter. */
  const go = (view: string | null, whole = false) => {
    const to = new URLSearchParams(params)
    if (view) to.set('view', view); else to.delete('view')
    if (whole) setPlace(WHOLE_LIBRARY)
    setParams(whole ? placeToQuery(WHOLE_LIBRARY, named(to)) : named(to), { state: STEP })
  }
  const setType = (t: TypePick) => { useMediaPrefs.getState().setType(t); setSearch(s => ({ ...s, type: t, named: true })) }

  return { text: words, settled: settled.trim(), pending: settled.trim() !== words.trim(), searching, type, setType, place, setPlace, change, clear, go, remember }
}
