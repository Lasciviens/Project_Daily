import { useRef, useState, useSyncExternalStore } from 'react'
import { X } from 'lucide-react'
import { toast } from '../../../app/store'
import { ListSearch } from '../../../shared/components/ListBar'
import { useElementWidthRem } from '../../../shared/hooks/useElementWidth'
import { Truncate, cx } from '../../../shared/ui'
import { forgetSearch, keptSearches, readSearches, rememberSearch, watchSearches } from '../recentSearches'

/**
 * Media's search box, the one on the overview (all of TMDB) and in the library (your titles): the same words in both.
 * It only edits them; what they find is under it. Focused and empty it offers the last searches made on this device.
 */
export function MediaSearch({ value, onChange, onClear, label, placeholders, className }: {
  value: string
  onChange: (value: string) => void
  /** ✕, Escape and an emptied box: the search ends, everywhere. */
  onClear: () => void
  label: string
  /** The longest first: the one the box has room for stands in it. */
  placeholders: readonly string[]
  className?: string
}) {
  const [focused, setFocused] = useState(false)
  const kept = useSyncExternalStore(watchSearches, keptSearches)
  const recent = focused && !value ? readSearches(kept) : []
  const field = useRef<HTMLDivElement>(null)
  const toField = () => field.current?.querySelector('input')?.focus()
  const { ref, width } = useElementWidthRem()
  // Beside the glass and the padding (3.25rem), at up to half a rem a letter (a phone's 16px).
  const placeholder = placeholders.find(p => width == null || p.length * 0.5 <= width - 3.25) ?? placeholders[placeholders.length - 1]
  const remove = (w: string) => { const putBack = forgetSearch(w); toField(); toast.undo('Search removed', putBack) }
  return (
    <div
      ref={field} className={cx('relative', className)} onFocus={() => setFocused(true)}
      // Tab goes on to the chips: they close only when the focus leaves them too.
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}
    >
      <div ref={ref} aria-hidden />
      <ListSearch value={value} onChange={onChange} onClear={onClear} onEnter={() => { if (value) rememberSearch(value) }} label={label} placeholder={placeholder} name="media-query" className="w-full" />
      {recent.length > 0 && (
        // A press here keeps the field focused: losing it would take the chips away before the tap lands.
        <div role="group" aria-label="Recent searches" onMouseDown={e => e.preventDefault()} onKeyDown={e => { if (e.key === 'Escape') toField() }} className="absolute left-0 top-full z-20 mt-1 flex w-max max-w-[min(22rem,calc(100vw-3.5rem))] flex-wrap gap-1.5 rounded-control border border-line bg-surface p-2 shadow-menu">
          {recent.map(w => (
            <span key={w} className="chip !gap-0 !p-0">
              <button type="button" title={`${w} — search it again`} onClick={() => { toField(); onChange(w) }} className="min-h-[32px] min-w-0 pl-2.5 pr-1 press-feedback"><Truncate>{w}</Truncate></button>
              <button type="button" aria-label={`Remove ${w}`} title={`Remove ${w} from the recent searches`} onClick={() => remove(w)} className="grid min-h-[32px] w-7 shrink-0 place-items-center text-fg-muted"><X aria-hidden className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
