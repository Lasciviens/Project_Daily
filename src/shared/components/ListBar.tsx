import { useEffect, useRef } from 'react'
import { ArrowDownUp, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { dialogIsOpen, isTypingTarget } from '../list/shortcutKeys'
import { IconButton, cx } from '../ui'
import { FieldSelect } from './FieldSelect'

// The parts of the bar over a list, one look on every page: the search, the look of a choice's button, the order (SortPick)
// and the way to the filters (FiltersButton → FilterSheet). Which choices stand in it is the page's own.

/** A choice's button: the search field's own look, as wide as its room on a phone and as its words on a wide card. */
export const LIST_PICK = 'input flex cursor-pointer items-center justify-between gap-1.5 text-left font-medium'
export const PickChevron = ({ className }: { className?: string }) => <ChevronDown aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint', className)} />

/** The search field. "/" jumps to it (⌘K / Ctrl+K is the app's own search, over everything). */
export function ListSearch({ value, onChange, onClear, onEnter, label, placeholder, name, slash = true, autoFocus, bar, className = 'min-w-0 flex-1 @[40rem]:max-w-md' }: {
  value: string; onChange: (value: string) => void
  /** ✕ and Escape, when they do more than empty the field; the field then keeps the focus only if it had it. */
  onClear?: () => void
  /** Enter, the phone keyboard's Search. */
  onEnter?: () => void
  label: string; placeholder: string; name: string
  /** "/" jumps to it; off where a page has two of them, or in a popup. */
  slash?: boolean
  autoFocus?: boolean
  /** 36 px (44 on touch): in a bar of small controls (`.input-bar`). */
  bar?: boolean
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const clear = () => (onClear ? onClear() : onChange(''))
  useEffect(() => {
    if (!slash) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || isTypingTarget(e.target) || dialogIsOpen(e.target)) return
      e.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [slash])
  return (
    <div className={cx('relative', className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" />
      <input
        ref={input} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck={false} name={name}
        aria-label={label} aria-keyshortcuts={slash ? '/' : undefined} autoFocus={autoFocus} placeholder={placeholder}
        value={value} onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { onEnter?.(); e.currentTarget.blur() } // the phone's keyboard goes, the covers show
          if (e.key !== 'Escape') return
          e.preventDefault()
          if (value) clear(); else e.currentTarget.blur()
        }}
        className={cx('input text-ellipsis pl-9', bar && 'input-bar', value && 'pr-10')}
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
export function FiltersButton({ picked, label, onClick, bar }: { picked: number; label: string; onClick: () => void
  /** As high as a bar of small controls: 36 px (44 on touch). */
  bar?: boolean }) {
  return (
    <span className="relative shrink-0">
      <IconButton bordered size={bar ? 'sm' : 'md'} label={label} onClick={onClick} className={bar ? undefined : LIST_ICON}><SlidersHorizontal aria-hidden /></IconButton>
      {picked > 0 && <span aria-hidden className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent-500 px-1 text-micro font-bold tabular-nums text-on-accent ring-2 ring-surface">{picked}</span>}
    </span>
  )
}

export interface SortChoice<T extends string> {
  value: T
  /** "Recently added". */
  label: string
  /** On a narrow card, where the whole label has no room: "Added". */
  short?: string
}

/** The order of a list: ⇅ and its name; the choices open in the shared list. One place for it, right of the search or the list's name. */
export function SortPick<T extends string>({ value, options, onChange, label = 'Sort', className }: {
  value: T; options: readonly SortChoice<T>[]; onChange: (value: T) => void; label?: string; className?: string
}) {
  const now = options.find(o => o.value === value)
  return (
    <FieldSelect value={value} options={options.map(o => ({ value: o.value, label: o.label }))} onChange={onChange} label={label} align="end" long buttonClassName={cx(LIST_PICK, '!w-auto shrink-0', className)}>
      {() => (
        <>
          <ArrowDownUp aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
          {now?.short
            ? <><span className="whitespace-nowrap @[40rem]:hidden">{now.short}</span><span className="hidden whitespace-nowrap @[40rem]:inline">{now.label}</span></>
            : <span className="whitespace-nowrap">{now?.label}</span>}
        </>
      )}
    </FieldSelect>
  )
}
