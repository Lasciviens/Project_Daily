// A plain choice's list (Headless UI Listbox), the same list as a search's (FieldOptions): anchored under its row or
// chip, sized to what the keyboard leaves of the screen and never under the status bar (useOptionsRoom), the menu card
// with one line per choice — its words, a short line under them when it needs one (a hint, or why it can't be picked),
// an icon before, a ✓ after the one chosen. Owner, 28.11.2026: "İ loved the dropdown from "Show"/"Movie" selecting... I
// almodt want everything to use that type dropdown.." — every choice on the item screen uses it (THEME §8).
// The button is the caller's (a whole row, a chip): FieldSelect gives it the Listbox's keys and ARIA; `children`
// draws its inside from the choice shown. FieldMultiSelect is the same list with several choices ticked at once (a
// filter: the Games library's statuses): it stays open while you tick, its first line clears them all.

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react'
import { Check } from 'lucide-react'
import { cx, Truncate } from '../ui'
import { midRowCut, OPTIONS_MARGIN, type ListRow } from './fieldOptionsRoom'
import { FIELD_LIST, roomStyle, useOptionsRoom } from './useOptionsRoom'
import { useHistoryDismiss } from '../hooks/useHistoryDismiss'
import { num } from '../utils/number'

export interface FieldChoice<T extends string> {
  value: T
  label: string
  /** A short line under the words (what it does), or why it can't be picked when `disabled`. */
  hint?: string
  icon?: ReactNode
  /** How many things the choice leaves (a filter), at the line's end. */
  count?: number
  /** The heading the choice stands under (a console's maker), written once above the first of its group. */
  group?: string
  disabled?: boolean
}

export function FieldSelect<T extends string>({ value, options, onChange, label, spoken, buttonClassName, align = 'end', footer, listClassName, disabled, openOnMount = false, long = false, children }: {
  value: T
  options: readonly FieldChoice<T>[]
  onChange: (value: T) => void
  /** What it picks ("Alert"): the button's accessible name starts with it, the list's name is it. */
  label: string
  /** The value as it is spoken, when the choice's words don't say it all ("Pick one", a refused send). */
  spoken?: string
  buttonClassName: string
  align?: 'start' | 'end'
  /** A line under the choices (where the setting behind them lives). */
  footer?: ReactNode
  listClassName?: string
  disabled?: boolean
  /** Opened as it shows (a menu's "Move to list…" opens the screen at that row), once the sheet has come in; `now`: at once, by the tap that built it. */
  openOnMount?: boolean | 'now'
  /** Many choices (every console): the list takes the room it finds and scrolls, instead of moving the page up to fit whole. */
  long?: boolean
  /** The button's inside, from the choice shown and whether the list is open. */
  children: (shown: FieldChoice<T> | undefined, open: boolean) => ReactNode
}) {
  const shown = options.find(o => o.value === value)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!openOnMount) return
    const id = window.setTimeout(() => button.current?.click(), openOnMount === 'now' ? 0 : 350)
    return () => window.clearTimeout(id)
  }, [openOnMount])
  return (
    <Listbox value={value} onChange={onChange} disabled={disabled}>
      {({ open }) => (
        <>
          <ListboxButton ref={button} aria-label={`${label}: ${spoken ?? shown?.label ?? value}`} className={buttonClassName}>
            {children(shown, open)}
          </ListboxButton>
          {open && <FieldSelectList button={button} label={label} options={options} align={align} footer={footer} className={listClassName} long={long} />}
        </>
      )}
    </Listbox>
  )
}

/** The room a `long` list asks for, in px: about seven choices and the start of the next. */
const LONG_LIST = 320

/** The value of a multi list's first line ("All"): ticked while nothing else is, and it clears the others. */
const NONE = ''

/** Several choices at once: `values` are the ticked ones, none = all of them. */
export function FieldMultiSelect<T extends string>({ values, options, onChange, all, label, spoken, buttonClassName, align = 'start', listClassName, children }: {
  values: readonly T[]
  options: readonly FieldChoice<T>[]
  onChange: (values: T[]) => void
  /** The first line, ticked while nothing is picked ("All statuses"). */
  all: Omit<FieldChoice<T>, 'value'>
  /** What it picks ("Status"): the button's accessible name starts with it, the list's name is it. */
  label: string
  /** The picks as they are spoken ("Playing, Backlog"). */
  spoken: string
  buttonClassName: string
  align?: 'start' | 'end'
  listClassName?: string
  /** The button's inside. */
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  const pick = (next: string[]) => onChange(next.includes(NONE) ? [] : next as T[])
  return (
    <Listbox multiple value={[...values] as string[]} onChange={pick}>
      {({ open }) => (
        <>
          <ListboxButton ref={button} aria-label={`${label}: ${spoken}`} className={buttonClassName}>{children}</ListboxButton>
          {open && (
            <FieldSelectList
              button={button} label={label} options={[{ ...all, value: NONE }, ...options] as FieldChoice<string>[]} align={align} className={listClassName}
              ticked={v => (v === NONE ? values.length === 0 : (values as readonly string[]).includes(v))}
            />
          )}
        </>
      )}
    </Listbox>
  )
}

/** The open list: mounted only while open, so its room is measured when it opens (and kept while it shows). */
export function FieldSelectList<T extends string>({ button, label, options, align, footer, className, ticked, long = false }: {
  button: RefObject<HTMLButtonElement | null>
  label: string
  options: readonly FieldChoice<T>[]
  align: 'start' | 'end'
  footer?: ReactNode
  className?: string
  /** Which lines carry the ✓, when the list's own value doesn't say it (several choices, "All"). */
  ticked?: (value: T) => boolean
  long?: boolean
}) {
  // A choice is a .menu-item (44px on touch, its px type; 60 with a hint line): the height the list wants, so a row low
  // on the screen moves up enough to show it. A plain choice's list grows to the room on the screen (no 18rem cap: its
  // choices are few), and where even that is too little it is cut in the middle of a row, so it shows it scrolls.
  const headed = options.map((o, i) => !!o.group && o.group !== options[i - 1]?.group)
  const all = options.reduce((h, o, i) => h + (o.hint ? 60 : 44) + (headed[i] ? 26 : 0), 14) + (footer ? 40 : 0)
  const want = long ? Math.min(all, LONG_LIST) : all
  const room = useOptionsRoom(button, 6, want, Number.POSITIVE_INFINITY)
  const list = useRef<HTMLDivElement>(null)
  // In a popup, Back closes the list and leaves the popup and what was typed in it (the browser's own list did). Escape is
  // Headless UI's own way to close it.
  const [inPopup] = useState(() => !!button.current?.closest('[role="dialog"]'))
  useHistoryDismiss(inPopup, () => { list.current?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  const [drawn, setDrawn] = useState<{ rows: ListRow[]; full: number } | null>(null)
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const rows = [...el.querySelectorAll<HTMLElement>('[role=option]')].map(o => ({ top: o.offsetTop, height: o.offsetHeight }))
    setDrawn({ rows, full: el.scrollHeight + el.offsetHeight - el.clientHeight })
  }, [options.length])
  const height = room === null ? null : drawn ? midRowCut(room, drawn.rows, drawn.full) : room
  return (
    <ListboxOptions static modal={false} aria-label={label} anchor={{ to: `bottom ${align}`, gap: 6, padding: OPTIONS_MARGIN }}
      ref={list} data-field-list="" style={roomStyle(height)} className={cx(FIELD_LIST, 'min-w-[15rem] max-w-[min(22rem,calc(100vw-1.5rem))]', className)}>
      {options.map((o, i) => (
        <Fragment key={o.value}>
          {headed[i] && <p role="presentation" className="menu-label">{o.group}</p>}
          <ListboxOption value={o.value} disabled={o.disabled}
            className="menu-item cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[focus]:bg-surface-hover">
            {({ selected }) => (
              <>
                {o.icon}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="min-w-0"><Truncate>{o.label}</Truncate></span>
                  {o.hint && <span className="text-meta text-fg-muted">{o.hint}</span>}
                </span>
                {o.count != null && <span className="shrink-0 text-meta tabular-nums text-fg-muted">{num(o.count)}</span>}
                <Check aria-hidden className={cx('h-4 w-4 shrink-0 text-accent-600', (ticked ? ticked(o.value) : selected) ? 'visible' : 'invisible')} />
              </>
            )}
          </ListboxOption>
        </Fragment>
      ))}
      {footer && <p className="px-3 pb-1.5 pt-1 text-meta text-fg-muted">{footer}</p>}
    </ListboxOptions>
  )
}
