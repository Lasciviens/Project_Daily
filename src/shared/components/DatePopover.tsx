import { Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import { cx } from '../ui'
import { useHistoryDismiss } from '../hooks/useHistoryDismiss'
import { useIdlePreload } from '../hooks/useIdlePreload'
import { lazyPart } from '../utils/lazyPage'
import type { Moment } from './DatePanel'

// The month and the wheel come after the page that has a date on it, before anyone taps it.
const DatePanel = lazyPart('date-panel', () => import('./DatePanel').then(m => m.DatePanel))
const PANEL = [DatePanel]

const same = (a: Moment, b: Moment) => a.date === b.date && a.time === b.time

/**
 * A field's date (and time) picked in a panel under it, with a small arrow to the field. A pick shows in the field at
 * once and is the value when the panel closes: ✓, Back or a tap beside it. Esc leaves everything as it was. Reset empties a
 * field that may be empty (`optional`), and puts any other back as it was when the panel opened.
 */
export function DatePopover({ value, onChange, parts = 'date', first, extra, min, max, optional = false, live = false, disabled, label, title, className, buttonClassName, after, children }: {
  value: Moment
  onChange: (next: Moment) => void
  parts?: 'date' | 'time' | 'both'
  /** With both: which it opens on. */
  first?: 'date' | 'time'
  /** One more way to answer, under the month; `close` shuts the panel without its pick. */
  extra?: (close: () => void) => ReactNode
  min?: string
  max?: string
  optional?: boolean
  /** Every pick is the value at once: something on the screen follows it (the item screen's timeline). */
  live?: boolean
  disabled?: boolean
  label?: string
  title?: string
  className?: string
  buttonClassName?: string
  /** After the button, inside the same field (a typed date's text box). */
  after?: ReactNode
  /** The button's content, for what is picked so far. */
  children: (shown: Moment, open: boolean) => ReactNode
}) {
  return (
    <Popover className={className}>
      {({ open, close }) => (
        <Field {...{ value, onChange, parts, first, extra, min, max, optional, live, disabled, label, title, buttonClassName, after, open, close }}>{children}</Field>
      )}
    </Popover>
  )
}

function Field({ value, onChange, parts, first, extra, min, max, optional, live, disabled, label, title, buttonClassName, after, open, close, children }: {
  value: Moment; onChange: (next: Moment) => void; parts: 'date' | 'time' | 'both'; first?: 'date' | 'time'; extra?: (close: () => void) => ReactNode; min?: string; max?: string; optional: boolean; live: boolean
  disabled?: boolean; label?: string; title?: string; buttonClassName?: string; after?: ReactNode; open: boolean; close: () => void
  children: (shown: Moment, open: boolean) => ReactNode
}) {
  const [draft, setDraft] = useState<Moment | null>(null)
  const [opened, setOpened] = useState(value)
  const [wasOpen, setWasOpen] = useState(open)
  // Live, the value itself says where a pick landed (an end before its start is the next day).
  const shown = open && !live ? draft ?? value : value
  // Opening: from the value as it is. (Closing hands the draft over in the effect below.)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setOpened(value); setDraft(null) }
  }
  const pick = (next: Moment) => { setDraft(next); if (live) onChange(next) }
  // Back closes the panel alone, never the sheet or the page under it, and keeps the pick as a tap beside it does.
  useHistoryDismiss(open, close)
  // Closed by ✓, Back or a tap beside it: what was picked is the value. Never when the field itself goes away with its sheet.
  const latest = useRef({ draft, value, onChange })
  useLayoutEffect(() => { latest.current = { draft, value, onChange } })
  useEffect(() => {
    if (open) return
    const { draft: d, value: v, onChange: change } = latest.current
    if (d && !live && !same(d, v)) change(d)
    if (d) setDraft(null)
  }, [open, live])

  useIdlePreload(PANEL)

  /** Esc takes the pick back, from the panel and from its field (a click in the panel doesn't take the focus there in Safari). */
  const onEsc = (e: KeyboardEvent) => { if (open && e.key === 'Escape') { if (live && draft) onChange(opened); setDraft(null) } }
  const button = useRef<HTMLButtonElement>(null)
  const empty: Moment = { date: '', time: parts === 'both' ? shown.time : '' }
  const back = optional ? empty : opened
  return (
    <>
      <PopoverButton ref={button} onKeyDown={onEsc} disabled={disabled} aria-label={label} title={title} className={buttonClassName}>{children(shown, open)}</PopoverButton>
      {after}
      <PopoverPanel anchor="bottom" modal={false} className="z-toast w-[min(20rem,calc(100vw-1rem))] [@media(max-height:500px)]:w-[min(30rem,calc(100vw-1rem))] !overflow-visible outline-none [--anchor-padding:8px]"
        onKeyDown={onEsc}>
        <Bubble field={button} className={parts === 'time' ? 'mx-auto w-[15rem]' : undefined}>
          <Suspense fallback={<div className="h-[21rem]" />}><DatePanel value={shown} parts={parts} first={first} extra={extra?.(() => { setDraft(null); close() })} min={min} max={max} onPick={pick} onDone={() => close()} onReset={same(shown, back) ? undefined : () => pick(back)} /></Suspense>
        </Bubble>
      </PopoverPanel>
    </>
  )
}

/** The glass panel and its arrow, which points at the field's middle, above it or under it. */
function Bubble({ field, className, children }: { field: RefObject<HTMLElement | null>; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<{ left: number; over: boolean } | null>(null)
  useLayoutEffect(() => {
    const look = () => {
      const from = field.current?.getBoundingClientRect(), to = box.current?.getBoundingClientRect()
      if (!from || !to || to.width === 0) return
      const left = Math.round(Math.min(to.width - 34, Math.max(34, from.left + from.width / 2 - to.left))), over = to.top + to.height / 2 < from.top
      setTip(t => (t && t.left === left && t.over === over ? t : { left, over }))
    }
    // The panel is put in place a moment after it is drawn, and again as the page scrolls or turns.
    let frame = 0, times = 0
    const settle = () => { look(); if (++times < 12) frame = requestAnimationFrame(settle) }
    settle()
    window.addEventListener('scroll', look, true)
    window.addEventListener('resize', look)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', look, true); window.removeEventListener('resize', look) }
  }, [field])
  return (
    <div ref={box} className={cx('relative py-3', className)}>
      {tip && <span aria-hidden className={cx('date-tip', tip.over && 'is-over')} style={{ left: tip.left }} />}
      <div className="date-panel">{children}</div>
    </div>
  )
}
