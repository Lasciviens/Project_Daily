import { createContext, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useNavigationType } from 'react-router-dom'
import { forgetDepths } from './listDepth'

/** The page a list stands on: whose places its scroll is kept under, and whether that page itself has arrived. */
export interface ListPage {
  name: string
  /** False until the page has arrived: its first scroll place is the app shell's (the top, or Back's own). */
  arrived: RefObject<boolean>
}

const ListPageContext = createContext<ListPage>({ name: '', arrived: { current: false } })
export const ListPageProvider = ListPageContext.Provider
export const useListPageContext = () => useContext(ListPageContext)

/**
 * A page with lists whose places are kept: a new visit starts every one at its top; Back to the page returns to where it
 * was left. `section`: the lists stand in one section of a page (Media's library), which is what is visited — Back
 * inside the page is not the shell's to restore.
 */
export function useListPage(name: string, section = false): ListPage {
  const back = useNavigationType() === 'POP'
  useState(() => { if (!back) forgetDepths(name) })
  const arrived = useRef(section)
  useEffect(() => { arrived.current = true }, [])
  return useMemo(() => ({ name, arrived }), [name])
}
