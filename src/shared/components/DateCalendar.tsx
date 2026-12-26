import { useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cx } from '../ui'
import { formatMonthYear } from '../utils/dateFormat'
import { todayStr } from '../utils/dateUtils'
import {
  MONTH_SHORT, canShift, monthAllowed, monthCells, moveToYear, shiftMonth, startView, yearAllowed, yearForKey, yearRange,
  type MonthView,
} from './dateCalendarMath'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const monthName = (v: MonthView) => formatMonthYear(new Date(v.year, v.month, 1, 12))
/** One day's place. On a low screen (a phone sideways) the rows close up, so the whole month stays in view. */
const ROW = 'h-10 [@media(max-height:500px)]:h-[1.9rem]'

/**
 * A month to pick one day in (yyyy-MM-dd), drawn as the owner's picture has it (26.12.2026: "Second attachment is showing
 * how all date selection should look like"): the month's name on the left, ‹ › on the right, its own days only, the picked
 * one a filled circle, today tinted. Days outside min/max are dimmed; the arrows never move past a month with nothing
 * pickable. The name opens a year list + month grid, so going back ten years is three taps instead of 120.
 * With `selected` it marks several days (the caller toggles them in onPick); `value` then only picks the month it opens on.
 */
export function DateCalendar({ value, min, max, onPick, selected }: {
  value: string
  min?: string
  max?: string
  onPick: (iso: string) => void
  selected?: readonly string[]
}) {
  const today = todayStr()
  const [view, setView] = useState(() => startView(value, min, max, today))
  const [picking, setPicking] = useState(false)
  // In the month/year picker the arrows step a year, else a month.
  const go = (dir: -1 | 1) => setView(v => (picking ? moveToYear(v, v.year + dir, min, max) : shiftMonth(v, dir)))
  const canGo = (dir: -1 | 1) => (picking ? yearAllowed(view.year + dir, min, max) : canShift(view, dir, min, max))
  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max)

  // Escape leaves the picker first (the popup it sits in closes on the next one).
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (picking && e.key === 'Escape') {
      e.stopPropagation()
      setPicking(false)
    }
  }

  const arrow = (dir: -1 | 1) => (
    <button type="button" onClick={() => go(dir)} disabled={!canGo(dir)} aria-label={`${dir < 0 ? 'Previous' : 'Next'} ${picking ? 'year' : 'month'}`}
      className="grid h-10 w-10 place-items-center rounded-full text-fg transition-colors hover:bg-surface-hover disabled:text-fg-faint disabled:opacity-60 disabled:hover:bg-transparent">
      {dir < 0 ? <ChevronLeft className="h-[22px] w-[22px]" strokeWidth={2.4} aria-hidden /> : <ChevronRight className="h-[22px] w-[22px]" strokeWidth={2.4} aria-hidden />}
    </button>
  )
  const cells = monthCells(view.year, view.month).filter(c => c.inMonth)
  /** The empty places before the 1st (weeks start on Monday). */
  const lead = (new Date(view.year, view.month, 1, 12).getDay() + 6) % 7
  return (
    <div className="mx-auto w-full max-w-[18.5rem] select-none" onKeyDown={onKeyDown}>
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => setPicking(p => !p)} aria-expanded={picking}
          aria-label={`${monthName(view)}, ${picking ? 'back to the days' : 'pick a month and year'}`}
          title={picking ? 'Back to the days' : 'Pick a month and year'}
          className="flex h-10 min-w-0 items-center gap-1.5 rounded-control pl-2.5 pr-2 text-title font-semibold text-fg hover:bg-surface-hover">
          {monthName(view)}
          <ChevronRight className={cx('h-[18px] w-[18px] shrink-0 text-accent-600 transition-transform', picking && 'rotate-90')} strokeWidth={2.8} aria-hidden />
        </button>
        {/* A button's own content is not announced as it changes; this is. */}
        <span className="sr-only" aria-live="polite">{monthName(view)}</span>
        <span className="flex shrink-0 gap-1">{arrow(-1)}{arrow(1)}</span>
      </div>
      {picking ? (
        <MonthYearPicker view={view} today={today} min={min} max={max}
          onYear={year => setView(v => moveToYear(v, year, min, max))}
          onMonth={month => { setView(v => ({ ...v, month })); setPicking(false) }} />
      ) : (
        // At least five weeks high, so that nothing under it moves for a short February.
        <div data-step-view={view.year * 12 + view.month} className="grid auto-rows-min grid-cols-7 content-start text-center">
          {WEEKDAYS.map(w => <span key={w} className="py-1.5 text-micro font-semibold uppercase tracking-wide text-fg-faint">{w}</span>)}
          {cells.map((c, i) => {
            const ok = allowed(c.date)
            const isSelected = selected ? selected.includes(c.date) : c.date === value
            return (
              <button key={c.date} type="button" disabled={!ok} onClick={() => onPick(c.date)}
                style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
                aria-label={`${c.date.slice(8)}.${c.date.slice(5, 7)}.${c.date.slice(0, 4)}`}
                aria-pressed={isSelected}
                className={cx('group grid w-full place-items-center disabled:cursor-not-allowed', ROW)}>
                <span className={cx(
                  'grid aspect-square w-[min(100%,2.5rem)] place-items-center rounded-full text-head tabular-nums transition-colors [@media(max-height:500px)]:w-[min(100%,1.9rem)]',
                  isSelected ? 'bg-fg font-semibold text-surface'
                    : !ok ? 'text-fg-faint opacity-60'
                    : c.date === today ? 'bg-accent-50 text-accent-600 group-hover:bg-accent-100'
                    : 'text-fg group-hover:bg-surface-hover',
                )}>
                  {c.day}
                </span>
              </button>
            )
          })}
          {cells.length + lead <= 28 && <span aria-hidden className={cx('col-span-7', ROW)} />}
        </div>
      )}
    </div>
  )
}

/**
 * The heading's picker: a scrolling year list (opened on the shown year) beside
 * the twelve months. A year changes the shown month's year at once; a month
 * goes back to the days.
 */
function MonthYearPicker({ view, today, min, max, onYear, onMonth }: {
  view: MonthView
  today: string
  min?: string
  max?: string
  onYear: (year: number) => void
  onMonth: (month: number) => void
}) {
  const todayYear = Number(today.slice(0, 4))
  const todayMonth = Number(today.slice(5, 7)) - 1
  const years = yearRange(view.year, todayYear, min, max)
  // The list's one Tab stop: the shown year (the first when it lies outside min–max).
  const tabYear = years.includes(view.year) ? view.year : years[0]
  const listRef = useRef<HTMLDivElement>(null)

  // Keep the shown year in sight: centred when it is out of view (opening, the
  // arrows), left alone when it was just tapped (the list never jumps under a finger).
  useLayoutEffect(() => {
    const list = listRef.current
    const item = list?.querySelector<HTMLElement>(`[data-year="${view.year}"]`)
    if (!list || !item) return
    const top = item.offsetTop
    const bottom = top + item.offsetHeight
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
    }
  }, [view.year])

  // Keyboard: one Tab stop (the shown year); ↑/↓, Page Up/Down, Home/End move it.
  function onYearKey(e: KeyboardEvent<HTMLDivElement>) {
    const next = yearForKey(years, view.year, e.key)
    if (next === null) return
    e.preventDefault()
    onYear(next)
    listRef.current?.querySelector<HTMLElement>(`[data-year="${next}"]`)?.focus({ preventScroll: true })
  }

  return (
    <div className="flex h-[14.75rem] gap-2 pt-1.5 [@media(max-height:500px)]:h-[11.5rem]">
      <div ref={listRef} role="group" aria-label="Year" onKeyDown={onYearKey}
        className="relative w-[4.5rem] shrink-0 overflow-y-auto overscroll-contain rounded-row border border-line">
        {years.map(y => {
          const selected = y === view.year
          return (
            <button key={y} type="button" data-year={y} aria-pressed={selected} tabIndex={y === tabYear ? 0 : -1} onClick={() => onYear(y)}
              className={cx(
                'block h-9 w-full text-lead tabular-nums transition-colors',
                selected ? 'bg-fg font-semibold text-surface'
                  : y === todayYear ? 'bg-accent-50 text-accent-600 hover:bg-accent-100'
                  : 'text-fg hover:bg-surface-hover',
              )}>
              {y}
            </button>
          )
        })}
      </div>
      <div role="group" aria-label={`Months of ${view.year}`} className="grid min-w-0 flex-1 grid-cols-3 grid-rows-4 gap-1">
        {MONTH_SHORT.map((m, i) => {
          const selected = i === view.month
          return (
            <button key={m} type="button" disabled={!monthAllowed(view.year, i, min, max)} aria-pressed={selected}
              aria-label={monthName({ year: view.year, month: i })} onClick={() => onMonth(i)}
              className={cx(
                'rounded-control text-lead transition-colors',
                selected ? 'bg-fg font-semibold text-surface'
                  : view.year === todayYear && i === todayMonth ? 'bg-accent-50 text-accent-600 hover:bg-accent-100'
                  : 'text-fg hover:bg-surface-hover',
                'disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent',
              )}>
              {m}
            </button>
          )
        })}
      </div>
    </div>
  )
}
