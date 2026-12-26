import { useState, type ReactNode } from 'react'
import { CardHeader, FoldArrow, Skeleton, Truncate, cx, type Tone } from '../../../../shared/ui'
import { LOOK } from '../../../../shared/look'

// ─────────────────────────────────────────────────────────────────────────────
//  Shared anatomy for the glance-board cells. Every module is one card in a
//  FIXED grid slot of TodaySummary (h-full, so a row's cards line up). Header =
//  icon chip + title + exactly one right-side control.
// ─────────────────────────────────────────────────────────────────────────────

interface CellProps {
  icon: ReactNode
  title: string
  /** The header's one control on the right. */
  action?: ReactNode
  /** Look b: its one or two key figures, on the card's one line while it is closed. Undefined while they load. */
  figures?: ReactNode
  children: ReactNode
}

export function Cell({ icon, title, action, figures, children }: CellProps) {
  if (LOOK === 'b') return <FoldCell icon={icon} title={title} action={action} figures={figures}>{children}</FoldCell>
  if (LOOK === 'a') return (
    <section className="card flex h-full min-w-0 flex-col gap-2 px-4 pb-3.5 pt-2.5">
      <CardHeader className="!mb-0 !min-h-8" icon={icon} title={title} action={action && <div className="-my-1.5 -mr-1.5">{action}</div>} />
      {children}
    </section>
  )
  return (
    <section className="card flex h-full min-w-0 flex-col gap-3 p-4">
      <CardHeader className="!mb-0 min-h-[44px]" icon={icon} title={title} action={action} />
      {children}
    </section>
  )
}

/** Look b: a card as one line of the board's one pane — icon, name, key figures — that opens in place to the whole card. */
function FoldCell({ icon, title, action, figures, children }: CellProps) {
  const [open, setOpen] = useState(false)
  const toggle = () => setOpen(o => !o)
  return (
    <section className="min-w-0 px-4">
      <div className="flex min-h-[46px] items-center gap-1.5">
        <button type="button" onClick={toggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch text-left">
          <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
          <h3 className="shrink-0 text-ui font-semibold text-fg">{title}</h3>
          {!open && (figures === undefined
            ? <span className="flex flex-1 justify-end"><Skeleton className="h-3 w-24" /></span>
            : <Truncate reveal="none" className="min-w-0 flex-1 text-right text-body tabular-nums text-fg-muted">{figures}</Truncate>)}
        </button>
        {open && action}
        <button type="button" onClick={toggle} aria-hidden tabIndex={-1} className="-mr-2 grid self-stretch place-items-center px-2"><FoldArrow open={open} /></button>
      </div>
      {open && <div className="flex flex-col gap-3 pb-4 pt-0.5">{children}</div>}
    </section>
  )
}

/** A key figure in a card's one line (look b); its words around it stay quiet. */
export function Fig({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-fg">{children}</span>
}

/** Look a: a card's figures without boxes, on one or two lines of three (or two) equal columns. */
export const FIGURES_3 = 'grid grid-cols-3 gap-x-3 gap-y-2'
export const FIGURES_2 = 'grid grid-cols-2 gap-x-3 gap-y-2'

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
  if (LOOK === 'a') {
    const plain = cx('flex min-w-0 flex-col text-left', className)
    const inside = <><Truncate as="p" className="min-w-0 text-meta text-fg-muted">{label}</Truncate>{children}</>
    return onClick
      ? <button type="button" onClick={onClick} aria-label={ariaLabel} className={cx(plain, 'rounded-[6px] press-feedback focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40')}>{inside}</button>
      : <div className={plain}>{inside}</div>
  }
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
  const cls = cx('min-w-0 tabular-nums', LOOK === 'a' ? 'text-lead font-semibold !leading-5' : 'text-title font-bold tracking-tight', tone ? 'tone-text' : 'text-fg', className)
  return text
    ? <Truncate as="p" lines={2} className={cx(cls, 'leading-tight')}><span data-tone={tone}>{children}</span></Truncate>
    : <p data-tone={tone} className={cx(cls, 'truncate leading-none')}>{children}</p>
}

/** A short line under the value. */
export function StatNote({ children, tone, className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <p data-tone={tone} className={cx('min-w-0', LOOK === 'a' ? 'text-micro' : 'text-meta', tone ? 'tone-text font-medium' : 'text-fg-muted', className)}>{children}</p>
}

/** What a box says while it loads or has nothing for the day. */
export function StatEmpty({ loading, text = 'No data' }: { loading: boolean; text?: string }) {
  return loading ? <span className="flex h-6 items-center"><Skeleton className="h-3 w-16" /></span> : <p className="py-1 text-meta text-fg-muted">{text}</p>
}
