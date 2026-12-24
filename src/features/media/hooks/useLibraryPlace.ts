import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom'
import { livePage, whenHistorySettled } from '../../../shared/hooks/useHistoryDismiss'
import { placeFromQuery, placeToQuery, samePlace, type LibraryPlace } from '../libraryPlace'

/**
 * The library's place (status, order, filters) and its address, kept in step both ways. State first: a pick acts
 * at once, and the address follows once no popup's own history entry is on top (`whenHistorySettled` — replaced while
 * the filters' sheet is open, that entry would take the address with it when the sheet closes). Any other way in — Back,
 * a link, the page's own tab — brings its place from the address.
 */
export function useLibraryPlace(open: boolean): [LibraryPlace, (change: (p: LibraryPlace) => LibraryPlace) => void] {
  const [params, setParams] = useSearchParams()
  const { key } = useLocation()
  const navType = useNavigationType()
  const [place, setPlace] = useState(() => placeFromQuery(params))
  const [seen, setSeen] = useState(open ? key : null)
  if (seen !== (open ? key : null)) {
    setSeen(open ? key : null)
    // A replace while it is open is its own write (or a push's ids leaving the address).
    if (open && (seen === null || navType !== 'REPLACE')) {
      const named = placeFromQuery(params)
      if (!samePlace(place, named)) setPlace(named)
    }
  }

  useEffect(() => {
    if (!open) return
    return whenHistorySettled(() => {
      const live = livePage('/media')
      if (live?.query.get('view') !== 'library') return
      const next = placeToQuery(place, live.query)
      if (next.toString() !== live.query.toString()) setParams(next, { replace: true, state: live.state })
    })
  }, [open, place, setParams])

  return [place, useCallback(change => setPlace(change), [])]
}
