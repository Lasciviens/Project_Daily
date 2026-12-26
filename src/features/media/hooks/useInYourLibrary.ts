import { useDeferredValue, useMemo } from 'react'
import { findTitles } from '../librarySearch'
import { covers } from '../typePick'
import type { TypePick } from '../types'
import { useLibraryIndex } from './useLibraryIndex'

/** More than a strip is for: the library has them all, one tap away. */
const STRIP = 12

/** What of the words is already yours: from the library on this device, so it is known while TMDB is still asked. */
export function useInYourLibrary(words: string, type: TypePick) {
  const index = useLibraryIndex()
  const asked = useDeferredValue(words)
  return useMemo(() => {
    const { titles, closest } = asked.trim() ? findTitles([...index.values()].filter(i => covers(type, i.mediaType)), asked) : { titles: [], closest: false }
    return { strip: titles.slice(0, STRIP), all: titles.length, closest }
  }, [index, type, asked])
}
