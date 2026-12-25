import { useEffect, useRef } from 'react'
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { dialogIsOpen, isTypingTarget } from '../list/shortcutKeys'
import { IconButton, cx } from '../ui'

// The parts of the bar over a long list of covers (Games' library, Media's): the search, the look of a choice's button,
// and the way to the filters (FilterSheet). Which choices stand in it is the page's own.

/** A choice's button: the search field's own look, as wide as its room on a phone and as its words on a wide card. */
export const LIST_PICK = 'input flex cursor-pointer items-center justify-between gap-1.5 text-left font-medium'
export const PickChevron = ({ className }: { className?: string }) => <ChevronDown aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint', className)} />

/** The search field. "/" jumps to it (⌘K / Ctrl+K is the app's own search, over everything). */
export function ListSearch({ value, onChange, onClear, onEnter, label, placeholder, name, className = 'min-w-0 flex-1 @[40rem]:max-w-md' }: {
  value: string; onChange: (value: string) => void
  /** ✕ and Escape, when they do more than empty the field; the field then keeps the focus only if it had it. */
  onClear?: () => void
  /** Enter, the phone keyboard's Search. */
  onEnter?: () => void
  label: string; placeholder: string; name: string
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const clear = () => (onClear ? onClear() : onChange(''))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || isTypingTarget(e.target) || dialogIsOpen(e.target)) return
      e.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className={cx('relative', className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" />
      <input
        ref={input} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck={false} name={name}
        aria-label={label} aria-keyshortcuts="/" placeholder={placeholder}
        value={value} onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { onEnter?.(); e.currentTarget.blur() } // the phone's keyboard goes, the covers show
          if (e.key !== 'Escape') return
          e.preventDefault()
          if (value) clear(); else e.currentTarget.blur()
        }}
        className={cx('input text-ellipsis pl-9', value && 'pr-10')}
      />
      {value && (
        <button
          type="button" aria-label="Clear search" title="Clear search"
          onMouseDown={onClear && (e => e.preventDefault())} onClick={() => { clear(); if (!onClear) input.current?.focus() }}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-input text-fg-muted [@media(hover:hover)]:hover:text-fg"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

/** An icon button as high as the fields beside it. */
export const LIST_ICON = '!h-10 !w-10 !rounded-input [@media(pointer:coarse)]:!h-11 [@media(pointer:coarse)]:!w-11'

/** Opens the filters; its number says how many are picked. `label` starts with "Filters". */
export function FiltersButton({ picked, label, onClick }: { picked: number; label: string; onClick: () => void }) {
  return (
    <span className="relative shrink-0">
      <IconButton bordered label={label} onClick={onClick} className={LIST_ICON}><SlidersHorizontal aria-hidden /></IconButton>
      {picked > 0 && <span aria-hidden className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent-500 px-1 text-micro font-bold tabular-nums text-on-accent ring-2 ring-surface">{picked}</span>}
    </span>
  )
}
