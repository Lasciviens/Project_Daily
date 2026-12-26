import { useId, useState, type ReactNode } from 'react'
import { CardHeader, FoldArrow, Skeleton, Truncate, cx, type Tone } from '../../../../shared/ui'
import { useBreakpoint } from '../../../../shared/hooks/useBreakpoint'

// ─────────────────────────────────────────────────────────────────────────────
//  Shared anatomy for the glance-board cells. Every module is one card in a
//  FIXED grid slot of TodaySummary (h-full, so a row's cards line up). Header =
//  icon chip + title + exactly one right-side control. On a phone the board is ONE
//  pane with a line for each card — icon, name, its one or two key figures — that
//  opens in place to the same card (owner, 26.12.2026: "B both").
// ─────────────────────────────────────────────────────────────────────────────

interface CellProps {
  icon: ReactNode
  title: string
  /** The header's one control on the right: the way to the card's page. */
  action?: ReactNode
  /** The card's key figures on its one line on a phone (`Fig`); LineLoading while its reads are on the way, LINE_FAILED
   *  when they couldn't be read — never a zero nobody read. */
  line: ReactNode
  children: ReactNode
}

export function Cell({ line, ...card }: CellProps) {
  const phone = useBreakpoint() === 'phone'
  if (phone) return <LineCell line={line} {...card} />
  return (
    <section className="card flex h-full min-w-0 flex-col gap-3 p-4">
      <CardHeader className="!mb-0 min-h-[44px]" icon={card.icon} title={card.title} action={card.action} />
      {card.children}
    </section>
  )
}

/** The phone's card: its line, and the whole card in place once it is tapped. Closed again on the next visit. */
function LineCell({ icon, title, action, line, children }: CellProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const toggle = () => setOpen(o => !o)
  return (
    <section className="min-w-0 px-4">
      <div className="flex min-h-[46px] items-center gap-1.5">
        <h3 className="flex min-w-0 flex-1 self-stretch">
          <button type="button" onClick={toggle} aria-expanded={open} aria-controls={open ? id : undefined} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
            <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
            <span className="shrink-0 text-ui font-semibold text-fg">{title}</span>
            {!open && <Truncate reveal="none" className="min-w-0 flex-1 text-right text-body font-normal tabular-nums text-fg-muted">{line}</Truncate>}
          </button>
        </h3>
        {open && action}
        {/* The arrow is part of the line's tap; the button above says it. */}
        <button type="button" onClick={toggle} aria-hidden tabIndex={-1} className="-mr-2 grid place-items-center self-stretch px-2"><FoldArrow open={open} /></button>
      </div>
      {open && <div id={id} className="flex flex-col gap-3 pb-4 pt-0.5">{children}</div>}
    </section>
  )
}

/** A key figure on a card's line; the words around it stay quiet. */
export function Fig({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-fg">{children}</span>
}

/** The line's grey shape while the card's reads are on the way. */
export function LineLoading() {
  return <span className="flex h-5 items-center justify-end"><Skeleton className="h-3 w-24" /></span>
}
export const LINE_FAILED = 'Couldn\'t load'

// ─────────────────────────────────────────────────────────────────────────────
//  The one box every card on the board is made of (owner, 16.10.2026: "Not
//  horizontal. Make them in a box"; 26.10.2026: "Easy, understandable and
//  clear design!"): a small label with its icon, ONE big number or word, and
//  at most two short lines under it — StatTile's `inset` look, with a bar,
//  a name or a second line where a card needs one. A box that opens something is a button.
// ─────────────────────────────────────────────────────────────────────────────

export function StatBox({ icon, label, children, className, onClick, ariaLabel }: {
  icon?: ReactNode
  label: string
  children: ReactNode
  className?: string
  /** The box opens something (a session, a title, the food details). */
  onClick?: () => void
  /** Its name for a screen reader when it is a button (the label alone says little). */
  ariaLabel?: string
}) {
  const body = (
    <>
      <p className="flex min-w-0 items-center gap-1.5 section-label [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0">{icon}<Truncate as="span" className="min-w-0">{label}</Truncate></p>
      {children}
    </>
  )
  const cls = cx('flex min-w-0 flex-col gap-1 rounded-row bg-surface-2 px-3 py-2.5 text-left', className)
  return onClick
    ? <button type="button" onClick={onClick} aria-label={ariaLabel} className={cx(cls, 'transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40')}>{body}</button>
    : <div className={cls}>{body}</div>
}

/** The box's one big number or word. `text`: a name from the owner's data
 *  (a session, an opponent) — up to two lines, the rest on tap (<Truncate>);
 *  a number stays one line, as on the Health card. */
export function StatValue({ children, tone, className, text = false }: { children: ReactNode; tone?: Tone; className?: string; text?: boolean }) {
  const cls = cx('min-w-0 text-title font-bold tabular-nums tracking-tight', tone ? 'tone-text' : 'text-fg', className)
  return text
    ? <Truncate as="p" lines={2} className={cx(cls, 'leading-tight')}><span data-tone={tone}>{children}</span></Truncate>
    : <p data-tone={tone} className={cx(cls, 'truncate leading-none')}>{children}</p>
}

/** A short line under the value. */
export function StatNote({ children, tone, className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <p data-tone={tone} className={cx('min-w-0 text-meta', tone ? 'tone-text font-medium' : 'text-fg-muted', className)}>{children}</p>
}

/** What a box says while it loads or has nothing for the day. */
export function StatEmpty({ loading, text = 'No data' }: { loading: boolean; text?: string }) {
  return loading ? <span className="flex h-6 items-center"><Skeleton className="h-3 w-16" /></span> : <p className="py-1 text-meta text-fg-muted">{text}</p>
}
