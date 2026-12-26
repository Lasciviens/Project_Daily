import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent, KeyboardEvent } from 'react'
import { CalendarDays } from 'lucide-react'
import { cx } from '../ui'
import { formatDate } from '../utils/dateFormat'
import { DatePopover } from './DatePopover'
import {
  END, backspace, checkSlots, completeSlots, deleteForward, isEmptySlots, isSeparator, isoToSlots,
  pasteText, slotsFromText, slotsToText, typeDigit, typeSeparator,
} from './dateMask'
import type { MaskState, SlotsCheck } from './dateMask'

const COARSE = '(pointer: coarse)'
function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia(COARSE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) },
    () => window.matchMedia(COARSE).matches,
    () => false,
  )
}

interface Props {
  value:       string             // YYYY-MM-DD or ''
  onChange:    (v: string) => void // emits YYYY-MM-DD or ''
  className?:  string
  placeholder?: string
  min?:        string             // YYYY-MM-DD
  max?:        string             // YYYY-MM-DD
  'aria-label'?: string
  /** Not editable (a save is running). */
  disabled?:   boolean
  /** May be empty: Reset empties it. Any other field goes back to the day it had. */
  optional?:   boolean
  /** Takes the focus as it mounts (a fact's editor opened from a list). */
  autoFocus?:  boolean
}

function problem(check: SlotsCheck, min?: string, max?: string): string | undefined {
  if (check.state === 'bad') return 'Not a real date'
  if (check.state === 'partial') return 'Type the whole date, DD.MM.YYYY'
  if (check.state !== 'out') return undefined
  if (min && max) return `Pick a date from ${formatDate(min)} to ${formatDate(max)}`
  return min ? `Pick ${formatDate(min)} or later` : `Pick ${formatDate(max)} or earlier`
}

/**
 * A date field. The text is always __.__.____: a key writes or clears one
 * digit and never moves the others (rules and tests: dateMask.ts). It takes
 * 07122026, 071226, 7.12.2026, 07.12.26, 7-12-2026 or 7/12/26, typed or
 * pasted. The value changes once the date is whole, real and inside min–max;
 * anything else shows red and is not saved.
 */
export function DateInput({ value, onChange, className, placeholder, min, max, 'aria-label': ariaLabel, disabled, optional, autoFocus }: Props) {
  const coarse = useCoarsePointer()
  const inputRef = useRef<HTMLInputElement>(null)
  const caretRef = useRef<number | null>(null)
  const [slots, setSlots] = useState(() => isoToSlots(value))
  const slotsRef = useRef(slots)
  const [focused, setFocused] = useState(false)
  // Re-sync when the parent changes `value` (adjust-during-render, not an effect).
  const [syncedValue, setSyncedValue] = useState(value)
  if (value !== syncedValue) {
    setSyncedValue(value)
    setSlots(isoToSlots(value))
  }

  // React rewrites the text after a change, which puts the caret at the end.
  useLayoutEffect(() => {
    slotsRef.current = slots
    const el = inputRef.current
    if (el && caretRef.current !== null && document.activeElement === el) el.setSelectionRange(caretRef.current, caretRef.current)
    caretRef.current = null
  })

  const check = checkSlots(slots, min, max)
  const shown = focused || !isEmptySlots(slots) ? slotsToText(slots) : ''
  const invalid = check.state === 'bad' || check.state === 'out' || (check.state === 'partial' && !focused)

  function emit(next: string) {
    const c = checkSlots(next, min, max)
    if (c.state === 'ok' && c.iso !== value) onChange(c.iso)
    else if (c.state === 'empty' && value) onChange('')
  }

  /** While typing, the value changes only once the last digit is in, so retyping a year never saves 1026 on the way to 1999. */
  function apply(next: MaskState, whole = false) {
    const el = inputRef.current
    if (el) {
      el.value = slotsToText(next.slots)
      el.setSelectionRange(next.caret, next.caret)
    }
    caretRef.current = next.caret
    slotsRef.current = next.slots
    setSlots(next.slots)
    if (whole || next.caret === END || isEmptySlots(next.slots)) emit(next.slots)
  }

  function finish() {
    const done = completeSlots(slotsRef.current)
    if (done !== slotsRef.current) {
      slotsRef.current = done
      setSlots(done)
    }
    emit(done)
  }

  const selection = (el: HTMLInputElement) => {
    const start = el.selectionStart ?? 0
    return [start, el.selectionEnd ?? start] as const
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    const s = slotsRef.current
    // Enter saves the form around it only when the date is whole. The first one writes a short date out ("071226" is 07.12.2026): a
    // save in the same press would still see the old day. One that can't be a date turns red and nothing is saved.
    if (e.key === 'Enter') {
      const done = completeSlots(s), { state } = checkSlots(done, min, max)
      if (done !== s || (state !== 'ok' && state !== 'empty')) e.preventDefault()
      if (state === 'partial') setFocused(false)
      finish()
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const [start, end] = selection(e.currentTarget)
    let next: MaskState
    if (/^\d$/.test(e.key)) next = typeDigit(s, start, end, e.key)
    else if (isSeparator(e.key)) next = typeSeparator(s, start, end)
    else if (e.key === 'Backspace') next = backspace(s, start, end)
    else if (e.key === 'Delete') next = deleteForward(s, start, end)
    else {
      if (e.key.length === 1) e.preventDefault()
      return
    }
    e.preventDefault()
    apply(next)
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault()
    const [start, end] = selection(e.currentTarget)
    apply(pasteText(slotsRef.current, start, end, e.clipboardData.getData('text')), true)
  }

  function handleCut(e: ClipboardEvent<HTMLInputElement>) {
    const [start, end] = selection(e.currentTarget)
    if (start === end) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', e.currentTarget.value.slice(start, end))
    apply(backspace(slotsRef.current, start, end))
  }

  function handleDrop(e: DragEvent<HTMLInputElement>) {
    e.preventDefault()
    apply(pasteText(slotsRef.current, END, END, e.dataTransfer.getData('text')), true)
  }

  // Anything the keys above didn't handle (undo, autofill): read the text again.
  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const next = slotsFromText(e.target.value)
    apply({ slots: next, caret: Math.min(e.target.selectionStart ?? END, END) }, true)
  }

  function handleFocus() {
    setFocused(true)
    if (isEmptySlots(slotsRef.current)) caretRef.current = 0
  }

  function handleBlur() {
    setFocused(false)
    finish()
  }

  // Touch screens: the field itself opens the calendar (no keyboard, so no caret drawn at the sheet's pre-animation
  // position — a real iOS bug). Mouse and keyboard: type the date, or open the calendar from its icon.
  const full = /(^|\s)w-full(\s|$)/.test(className ?? '')
  const field = cx(/(^|\s)input/.test(className ?? '') ? className : cx('input', className), 'items-center gap-2 text-left tabular-nums', full ? 'flex w-full' : 'inline-flex min-w-fit')
  const pick = ({ date }: { date: string }) => { setSlots(isoToSlots(date)); onChange(date) }
  const picker = { value: { date: value, time: '' }, onChange: pick, min, max, optional, disabled }

  if (coarse) {
    return (
      <DatePopover {...picker} label={ariaLabel ?? 'Pick a date'} className={cx('relative', full ? 'block w-full' : 'inline-block')}
        buttonClassName={cx(field, 'data-[open]:border-accent-500')}>
        {({ date }) => (
          <>
            <CalendarDays className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden />
            <span className={date || shown ? undefined : 'text-fg-faint'}>{date ? formatDate(date) : shown || (placeholder ?? 'DD.MM.YYYY')}</span>
          </>
        )}
      </DatePopover>
    )
  }

  return (
    <DatePopover {...picker} label="Open calendar" className={cx(field, 'relative focus-within:border-accent-500 has-[[data-open]]:border-accent-500 has-[[aria-invalid=true]]:border-danger')}
      buttonClassName="-my-2 -ml-1.5 grid h-8 w-7 shrink-0 place-items-center rounded-control text-fg-muted hover:text-fg disabled:opacity-50"
      after={(
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          spellCheck={false}
          value={shown}
          onKeyDown={handleKeyDown}
          onChange={handleChange}
          onPaste={handlePaste}
          onCut={handleCut}
          onDrop={handleDrop}
          onFocus={handleFocus}
          onBlur={handleBlur}
          placeholder={placeholder ?? 'DD.MM.YYYY'}
          aria-label={ariaLabel}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          title={invalid ? problem(check, min, max) : undefined}
          className="w-[6.2em] min-w-0 flex-1 bg-transparent tabular-nums outline-none placeholder:text-fg-faint"
        />
      )}>
      {() => <CalendarDays className="h-4 w-4" aria-hidden />}
    </DatePopover>
  )
}
