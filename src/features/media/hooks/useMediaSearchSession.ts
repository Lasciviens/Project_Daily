import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'
import { useDebouncedValue } from '../../../shared/hooks/useDebouncedValue'
import { livePage, passOverEntry, whenHistorySettled } from '../../../shared/hooks/useHistoryDismiss'
import { landedOn, openedOn, typeOf, withSearch, type LiveSearch } from '../mediaSearchRules'
import { rememberSearch } from '../recentSearches'
import type { MediaType } from '../types'

const PATH = '/media'
/** The state of the entry a search was started with, and of a step the page itself made. */
const START = { mediaSearch: true }, STEP = { mediaStep: true }
const stateOf = (state: unknown) => (state ?? {}) as { mediaSearch?: boolean; mediaStep?: boolean }
const placeInHistory = () => { const at = (window.history.state as { idx?: unknown } | null)?.idx; return typeof at === 'number' ? at : 0 }

/**
 * Media's one search: the words and Movies | TV, the same in every view (mediaSearchRules.ts has the rules of the
 * history). The box edits LOCAL state; the address follows once typing settles — a router update per keystroke can drop
 * letters on iOS — except the first letter on the overview, which pushes the search's one entry.
 */
export function useMediaSearchSession(overview: boolean) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navType = useNavigationType()
  const navigate = useNavigate()
  const { mediaSearch: start = false, mediaStep = false } = stateOf(location.state)
  const entry = () => ({ words: params.get('q') ?? '', type: typeOf(params), start, at: placeInHistory() })
  const [search, setSearch] = useState<LiveSearch>(() => openedOn(entry()))
  const [seen, setSeen] = useState(() => ({ key: location.key, at: placeInHistory(), passOver: false }))
  if (location.key !== seen.key) {
    const e = entry()
    let next = { search, passOver: false }
    if (navType === 'POP') next = landedOn(search, e, e.at < seen.at)
    // The page's own steps carry the words on screen (which may have run ahead of the address by now); a link brings its own.
    else if (navType === 'PUSH') next = { search: start ? { ...search, startedAt: e.at } : mediaStep ? search : openedOn(e), passOver: false }
    setSeen({ key: location.key, at: e.at, passOver: next.passOver })
    if (next.search !== search) setSearch(next.search)
  }

  // Takes the entry we are on out of the way, and goes to the one beneath.
  const leaveEntry = useCallback(() => whenHistorySettled(() => {
    const at = livePage(PATH)
    if (!at) return
    passOverEntry(PATH, withSearch(at.query, '', typeOf(at.query)))
    navigate(-1)
  }), [navigate])
  useEffect(() => { if (seen.passOver) return leaveEntry() }, [seen.passOver, leaveEntry])

  const { words, type } = search
  const settled = useDebouncedValue(words, 200)
  useEffect(() => {
    if (seen.passOver || settled !== words) return
    return whenHistorySettled(() => {
      const at = livePage(PATH)
      if (!at) return
      const next = withSearch(at.query, words, type)
      if (next.toString() !== at.query.toString()) setParams(next, { replace: true, state: at.state })
    })
  }, [seen, settled, words, type, setParams])

  // Leaving the results: the overview starts at the top, not at the results' scroll depth.
  const searching = overview && words.trim() !== ''
  const was = useRef(searching)
  useEffect(() => {
    if (was.current && !searching && overview) document.querySelector('[data-app-scroller]')?.scrollTo({ top: 0 })
    was.current = searching
  }, [searching, overview])

  // A search is remembered when it ends: the furthest it was typed, not what was left while deleting it.
  const typed = useRef('')
  useEffect(() => { if (settled.trim() && !typed.current.startsWith(settled)) typed.current = settled }, [settled])
  const remember = useCallback(() => { rememberSearch(typed.current); typed.current = '' }, [])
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
    if (overview && !words.trim() && v.trim()) setParams(withSearch(params, v, type), { state: START })
  }
  /** Another view of the page, with the same words and type: `to` turns the address into that view's. */
  const go = (to: (q: URLSearchParams) => URLSearchParams) => setParams(withSearch(to(params), words, type), { state: STEP })
  const setType = (t: MediaType) => setSearch(s => ({ ...s, type: t }))

  return { text: words, settled: settled.trim(), pending: settled.trim() !== words.trim(), searching, type, setType, change, clear, go, remember }
}
