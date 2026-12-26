import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue'
import { useOnline } from '../../shared/hooks/useOnline'
import { qk, STALE } from '../../shared/query'
import { useHiddenImport } from '../calendar/imports/useImportMarks'
import { earlierWords, type EarlierItem } from './earlierItems'
import { fetchEarlierItems } from './earlierItemsApi'

const NONE: EarlierItem[] = []

/** Earlier items that fit the title typed so far (three letters or more), asked once per pause in typing. None without a
 *  connection, and none of an iPhone calendar the owner unticked (D8). */
export function useEarlierItems(title: string): EarlierItem[] {
  const words = earlierWords(title)
  const asked = useDebouncedValue(words, 200)
  const online = useOnline()
  const hidden = useHiddenImport()
  const { data } = useQuery({
    queryKey: qk.items.similar(asked.toLowerCase()),
    queryFn: () => fetchEarlierItems(asked),
    enabled: online && asked !== '',
    staleTime: STALE.live,
    // Of no use once the words have moved on, and never in the device copy (persistRules.mayKeep).
    gcTime: 0,
    // The list stays while the next words are asked, so it doesn't blink at every letter.
    placeholderData: keepPreviousData,
  })
  if (!words || !asked || !online || !data?.length) return NONE
  const shown = data.filter(e => !hidden({ taskId: e.taskId }))
  return shown.length ? shown : NONE
}
