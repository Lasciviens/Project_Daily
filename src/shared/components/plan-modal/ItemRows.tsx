// ─────────────────────────────────────────────────────────────────────────────
//  The item screen's grouped rows (THEME §8, The item screen), drawn as iOS
//  Calendar draws its event screen: a quiet header over a rounded group,
//  rows of one height with the label left and the value right (fixed widths,
//  so nothing moves when a value changes), inset hairlines between rows, and
//  editors (a wheel, a month, a list of choices) that open inside the group
//  under the row tapped.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { ChevronRight, ChevronsUpDown } from 'lucide-react'
import { cx, Switch, Truncate } from '../../ui'
import { useMotion } from '../../hooks/useMotion'
import { FilledMark } from './FillMark'
import { DatePopover } from '../DatePopover'
import { FieldSelect, type FieldChoice } from '../FieldSelect'
import { CardBanner, CardMarksScope } from './FieldMark'
import { MarkRowContext, useCardMarks, type CardMark, type RegisterMark } from './cardMarks'

/** A row's top hairline, inset like Apple's; the first row of a group has none. */
export const LINE = 'relative before:absolute before:left-3.5 before:right-0 before:top-0 before:h-px before:bg-line first:before:content-none'
const ROW = `${LINE} flex min-h-11 w-full items-center gap-2.5 px-3.5 text-lead`

/**
 * A group of rows. A titled card's rows' marks (where each field goes) are one banner tucked behind its top-right,
 * beside its title (FieldMark.CardBanner: `isolate` keeps it under the card and above the sheet). An untitled card
 * has no room for one above it (only a grey sliver showed — owner-critic, 24.11.2026): its rows' marks go to the
 * next card's banner (`marksTo` here, `carried` there), or stay in their rows when it passes them nowhere.
 */
export function Section({ title, marksTo, carried, children }: {
  title?: string
  /** An untitled card's marks, reported to the card after it (that card's `carried`). */
  marksTo?: RegisterMark
  /** Marks a card before this one passed on: drawn first in this card's banner. */
  carried?: readonly CardMark[]
  children: ReactNode
}) {
  const own = useCardMarks()
  const marks = carried?.length ? [...carried, ...own.marks] : own.marks
  const register = marksTo ?? (title ? own.register : null)
  return (
    <section className="relative isolate flex flex-col gap-1.5">
      {title && <h3 className="section-label self-start px-3.5">{title}</h3>}
      {/* After the heading: the banner is read and tabbed to after the card's name. */}
      {title && <CardBanner marks={marks} />}
      <div className="overflow-hidden rounded-row bg-surface">
        {register ? <CardMarksScope register={register}>{children}</CardMarksScope> : children}
      </div>
    </section>
  )
}

/** The label and its mark, left — and ✨'s mark while a fill of that row waits to be kept (FillMark). The mark learns
 *  its row's name (a card's banner words name the rows). */
function Label({ children, mark, grow = true }: { children: ReactNode; mark?: ReactNode; grow?: boolean }) {
  return (
    <span className={cx('flex min-w-0 items-center gap-1.5 text-fg', grow ? 'flex-1' : 'shrink-0')}>
      {children}<FilledMark row={children} />
      <MarkRowContext.Provider value={typeof children === 'string' ? children : null}>{mark}</MarkRowContext.Provider>
    </span>
  )
}

/** A row whose value is a control of its own (pills, a switch, a segmented choice). `wide`: the value takes the room
 *  and may wrap (the labels). */
export function Row({ label, mark, children, className, wide = false }: {
  label: ReactNode
  mark?: ReactNode
  children?: ReactNode
  className?: string
  wide?: boolean
}) {
  return (
    <div className={cx(ROW, className)}>
      <Label mark={mark} grow={!wide}>{label}</Label>
      {children}
    </div>
  )
}

/** A whole row that opens its editor in the list (a chevron that turns down while open). */
export function TapRow({ label, mark, value, open, onClick, disabled, tone }: {
  label: ReactNode
  mark?: ReactNode
  value: ReactNode
  open?: boolean
  onClick: () => void
  disabled?: boolean
  /** The value as a status (a refused send). */
  tone?: 'danger' | 'warn'
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-expanded={open}
      className={cx(ROW, 'text-left transition-colors hover:bg-surface-hover active:bg-surface-hover disabled:cursor-default disabled:hover:bg-transparent')}>
      <Label mark={mark}>{label}</Label>
      <span data-tone={tone} className={cx('flex min-w-0 max-w-[60%] items-center justify-end gap-1.5 tabular-nums', tone ? 'tone-text' : open ? 'text-accent-600' : 'text-fg-muted')}>
        {typeof value === 'string' ? <Truncate className="min-w-0">{value}</Truncate> : value}
      </span>
      {!disabled && <ChevronRight aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform motion-reduce:transition-none', open && 'rotate-90')} />}
    </button>
  )
}

/**
 * A row whose value is one of a list (Category, Travel Time, Alert, Calendar, List, Time Zone, End Repeat): the whole
 * row opens the shared field list under it (FieldSelect — the Show / Movie search's list, owner 28.11.2026), never a
 * list of its own in the group. ⇕ says it is a list; `value` draws the value when it is more than the choice's words.
 */
export function SelectRow<T extends string>({ label, mark, value, options, onChange, shown, spoken, tone, footer, openOnMount, after }: {
  label: string
  mark?: ReactNode
  value: T
  options: readonly FieldChoice<T>[]
  onChange: (value: T) => void
  /** The value as the row shows it, when not the choice's words (the Calendar row's mark). */
  shown?: ReactNode
  /** The value as it is spoken, when the words shown don't say it all ("Pick one", a refused send). */
  spoken?: string
  /** The value as a status (a refused send, an end that can't be saved). */
  tone?: 'danger' | 'warn'
  footer?: ReactNode
  openOnMount?: boolean
  /** Controls of the value in the same row, after the list's button (End Repeat's date pill, its − count +). */
  after?: ReactNode
}) {
  const inside = (choice: FieldChoice<T> | undefined, open: boolean) => (
    <>
      <Label mark={mark}>{label}</Label>
      {shown !== null && (
        <span data-tone={tone} className={cx('flex min-w-0 max-w-[60%] items-center justify-end gap-1.5 tabular-nums', tone ? 'tone-text' : open ? 'text-accent-600' : 'text-fg-muted')}>
          {shown ?? <Truncate className="min-w-0">{choice?.label ?? ''}</Truncate>}
        </span>
      )}
      <ChevronsUpDown aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />
    </>
  )
  const hover = 'text-left transition-colors hover:bg-surface-hover active:bg-surface-hover data-[open]:bg-surface-hover'
  if (!after) {
    return (
      <FieldSelect label={label} value={value} options={options} onChange={onChange} footer={footer} openOnMount={openOnMount} spoken={spoken}
        buttonClassName={cx(ROW, hover)}>
        {inside}
      </FieldSelect>
    )
  }
  return (
    <div className={cx(ROW, 'pr-3.5')}>
      <FieldSelect label={label} value={value} options={options} onChange={onChange} footer={footer} openOnMount={openOnMount} spoken={spoken} align="start"
        buttonClassName={cx('-ml-3.5 flex min-w-0 flex-1 items-center gap-2.5 self-stretch rounded-r-control pl-3.5 pr-1', hover)}>
        {inside}
      </FieldSelect>
      {after}
    </div>
  )
}

export function ToggleRow({ label, mark, on, onChange, note, disabled, tip }: {
  label: string
  mark?: ReactNode
  on: boolean
  onChange: (on: boolean) => void
  /** A short word before the switch ("Today" — where a dated item is filed). */
  note?: string
  disabled?: boolean
  /** What the switch does, in full: the row's tooltip (a long press on touch) and the switch's accessible name. */
  tip?: string
}) {
  return (
    <div title={tip} className="contents">
      <Row label={label} mark={mark}>
        {note && <span className="text-meta text-fg-muted">{note}</span>}
        <Switch size="sm" on={on} onChange={onChange} label={tip ?? label} disabled={disabled} />
      </Row>
    </div>
  )
}

/** An editor opened in the list under its row. */
export function Panel({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const motion = useMotion()
  // Opened, it comes into view (a month under the last row would open below the screen's edge).
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' })
  }, [motion])
  return <div ref={ref} role="group" aria-label={label} className={cx(LINE, 'scroll-my-3 px-3.5 pb-3 pt-2', className)}>{children}</div>
}

/** A line of explanation or warning inside a group. */
export function NoteRow({ children, tone }: { children: ReactNode; tone?: 'danger' | 'warn' }) {
  return (
    <p data-tone={tone} className={cx(LINE, 'px-3.5 py-2 text-meta', tone ? 'tone-text' : 'text-fg-muted')}>{children}</p>
  )
}

/**
 * A Starts / Ends pill: a date (`wide`) or a time, each at least one width — nothing jumps sideways as values change —
 * and wider only when its text needs it, never cut ("Wed 25.11.2026" ran into the time pill in the owner's screenshot,
 * 27.11.2026; the harness at Display scale 80 % reproduces it). Sized in em, all of it: the pill follows its own px
 * text, not the Display scale. Struck through red when the end can't be.
 */
const pillClass = (wide?: boolean, bad?: boolean) => cx(
  'inline-flex h-[2.125em] shrink-0 items-center justify-center whitespace-nowrap rounded-control px-[0.5em] text-lead tabular-nums transition-colors',
  wide ? 'min-w-[9.6em]' : 'min-w-[4.5em]',
  bad ? 'bg-danger-soft text-danger line-through' : 'bg-surface-2 text-fg hover:bg-surface-hover data-[open]:bg-accent-50 data-[open]:text-accent-600',
  'disabled:text-fg-muted disabled:hover:bg-surface-2',
)

/** …that only does something ("None": adds an end). */
export function Pill({ children, label, onClick, wide, disabled }: { children: ReactNode; label: string; onClick: () => void; wide?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} aria-label={label} disabled={disabled} className={pillClass(wide)}>{children}</button>
}

/** …that opens the app's one date picker under it (DatePopover); `children` is its text for what is picked. */
export function DatePill({ children, wide, bad, ...picker }: { wide?: boolean; bad?: boolean } & Omit<ComponentProps<typeof DatePopover>, 'className' | 'buttonClassName' | 'after'>) {
  return <DatePopover {...picker} className="inline-flex" buttonClassName={pillClass(wide, bad)}>{children}</DatePopover>
}
