import type { ReactNode } from 'react'
import { useScrapePrefs } from '../../../scraper/useScrape'

/** "3 fields are set to Replace" in red: what a save by "What to save" would write over. `none`: what is said otherwise; `before`: what joins it to the words in front of it. */
export function ReplaceNote({ none = null, before }: { none?: ReactNode; before?: string }) {
  const { prefs } = useScrapePrefs()
  const n = Object.values(prefs.fields).filter(p => p === 'replace').length
  return n ? <>{before}<b className="font-semibold text-danger">{n} field{n === 1 ? ' is' : 's are'} set to Replace</b></> : none
}
