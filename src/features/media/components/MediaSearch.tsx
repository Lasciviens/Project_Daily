import { useState, useSyncExternalStore } from 'react'
import { X } from 'lucide-react'
import { ListSearch } from '../../../shared/components/ListBar'
import { Truncate, cx } from '../../../shared/ui'
import { forgetSearch, keptSearches, readSearches, rememberSearch, watchSearches } from '../recentSearches'

/**
 * Media's search box, the one on the overview (all of TMDB) and in the library (your titles): the same words in both.
 * It only edits them; what they find is under it. Focused and empty it offers the last searches made on this device.
 */
export function MediaSearch({ value, onChange, onClear, label, placeholder, className }: {
  value: string
  onChange: (value: string) => void
  /** ✕, Escape and an emptied box: the search ends, everywhere. */
  onClear: () => void
  label: string
  placeholder: string
  className?: string
}) {
  const [focused, setFocused] = useState(false)
  const kept = useSyncExternalStore(watchSearches, keptSearches)
  const recent = focused && !value ? readSearches(kept) : []
  return (
    <div className={cx('relative', className)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      <ListSearch value={value} onChange={onChange} onClear={onClear} onEnter={() => { if (value) rememberSearch(value) }} label={label} placeholder={placeholder} name="media-query" className="w-full" />
      {recent.length > 0 && (
        // A press here keeps the field focused: losing it would take the chips away before the tap lands.
        <div role="group" aria-label="Recent searches" onMouseDown={e => e.preventDefault()} className="absolute left-0 top-full z-20 mt-1 flex w-max max-w-[min(22rem,calc(100vw-3.5rem))] flex-wrap gap-1.5 rounded-control border border-line bg-surface p-2 shadow-menu">
          {recent.map(w => (
            <span key={w} className="chip !gap-0 !p-0">
              <button type="button" title={`${w} — search it again`} onClick={() => onChange(w)} className="min-h-[32px] min-w-0 pl-2.5 pr-1 press-feedback"><Truncate>{w}</Truncate></button>
              <button type="button" aria-label={`Remove ${w}`} title={`Remove ${w} from the recent searches`} onClick={() => forgetSearch(w)} className="grid min-h-[32px] w-7 shrink-0 place-items-center text-fg-muted"><X aria-hidden className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
