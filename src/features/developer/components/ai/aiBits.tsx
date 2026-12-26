import { useState, type ReactNode } from 'react'
import { FoldArrow, TonePill, cx } from '../../../../shared/ui'
import { InfoBubble } from '../../../../shared/components/InfoBubble'
import { callOutcomeMeta } from '../../../ai/claude/ledgerRules'
import { glossaryOf } from './aiGlossary'

// Small parts every view of Developer → AI shares.

/** A part that opens in place: its words, the fold arrow at the right end. Closed until tapped. */
export function Fold({ title, className, children }: { title: ReactNode; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={className}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-1.5 text-left text-meta font-medium text-fg-2 [@media(pointer:coarse)]:min-h-[36px]">
        {title}
        <FoldArrow open={open} className="ml-auto" />
      </button>
      {open && children}
    </div>
  )
}

/** How a call ended: its plain word on its tone (a reserved call with no answer after the function's limit reads "Stopped"). */
export function OutcomePill({ call, className }: { call: { outcome: string; created_at: string }; className?: string }) {
  const meta = callOutcomeMeta(call)
  return <TonePill tone={meta.tone} className={cx('max-w-full', className)}>{meta.label}</TonePill>
}

/** A label with an ⓘ that says the glossary's plain words for it. */
export function Term({ children, term, className }: { children: ReactNode; term: string; className?: string }) {
  const what = glossaryOf(term)
  return (
    <span className={cx('inline-flex items-center gap-1.5', className)}>
      {children}
      {what && <InfoBubble label={`What “${term}” means`}>{what}</InfoBubble>}
    </span>
  )
}

/**
 * Logged or fixed text exactly as it is: a <pre> whose content is a text node — never HTML, never a link —
 * that wraps inside its box and scrolls once it is taller than 20rem.
 */
export function PlainText({ children, className }: { children: string; className?: string }) {
  return (
    <pre className={cx('scroll-y max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-row bg-surface-2 p-3 font-mono text-meta text-fg-2', className)}>
      {children}
    </pre>
  )
}
