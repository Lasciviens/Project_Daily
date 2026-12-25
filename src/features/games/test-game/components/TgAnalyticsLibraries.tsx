import { ChevronRight } from 'lucide-react'
import { formatDay } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import type { TgaLibraryRow } from './tgAnalyticsMore'
import { fmtHours } from './tgAnalyticsData'
import { TGA_ROW_H } from './tgAnalyticsFormat'
import { TGA_LIB_META, TGA_LIB_TABLE, libraryCells } from './tgAnalyticsPlay'
import { TgAnalyticsCard } from './TgAnalyticsCard'
import { Truncate, cx } from '../../../../shared/ui'

const ROW = [
  'grid w-full grid-cols-2 gap-x-3 gap-y-2.5 rounded-row bg-surface-2 px-3 py-3 text-left transition-colors',
  '@[18rem]:grid-cols-3 @[30rem]:grid-cols-6',
  '@[40rem]:items-center @[40rem]:gap-x-2 @[40rem]:gap-y-0 @[40rem]:rounded-control @[40rem]:bg-transparent @[40rem]:px-2 @[40rem]:py-1',
  '[@media(hover:hover)]:hover:bg-surface-hover [@media(hover:none)]:active:bg-surface-hover',
  TGA_ROW_H, TGA_LIB_TABLE,
].join(' ')

function Row({ row }: { row: TgaLibraryRow }) {
  const meta = TGA_LIB_META[row.library]
  return (
    <li>
      {/* The setter is read at click time: it never changes, so subscribing would only add renders. */}
      <button type="button" onClick={() => useTestGameStore.getState().setAnalyticsLibrary(row.library)} className={ROW}>
        <span className="col-span-full flex min-w-0 items-center gap-2 @[40rem]:col-span-1">
          <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: meta.color }} />
          <Truncate className="text-body font-semibold text-fg">{meta.label}</Truncate>
          {/* A block keeps the last session beside its name; the table has a column for it. */}
          <span className="ml-auto shrink-0 text-meta tabular-nums text-fg-muted @[40rem]:hidden">{row.lastSession ? `last ${formatDay(row.lastSession)}` : 'no session'}</span>
          <ChevronRight size={14} strokeWidth={2.2} aria-hidden className="shrink-0 text-fg-faint @[40rem]:hidden" />
        </span>
        {libraryCells(row, fmtHours).map(c => (
          <span key={c.key} className={cx('min-w-0 flex-col @[40rem]:block', c.key === 'last' ? 'hidden' : 'flex', '@[40rem]:text-right')} title={c.title}>
            <span className="text-micro leading-snug text-fg-muted @[40rem]:sr-only" title={c.label}>{c.head}</span>
            <Truncate fullText={c.title ? `${c.value} (${c.title})` : undefined} className="text-body font-semibold tabular-nums text-fg @[40rem]:font-medium">{c.value}</Truncate>
            {c.key === 'launches' && c.title && <span className="sr-only"> ({c.title})</span>}
          </span>
        ))}
        <span className="sr-only">. Show only {meta.label} in Stats</span>
      </button>
    </li>
  )
}

/**
 * Retro, Steam and PlayStation side by side. One markup for both layouts:
 * from 40rem the rows line up under a header as a table; narrower, each
 * library is a block of labelled figures (the labels a table would carry in
 * its header move into the cells, and stay there for screen readers). A row
 * narrows the whole Stats screen to that library.
 */
export function TgAnalyticsLibraries({ rows, className = '' }: { rows: TgaLibraryRow[]; className?: string }) {
  if (rows.length < 2) return null
  const head = libraryCells(rows[0], fmtHours)
  return (
    <TgAnalyticsCard label="Libraries compared" meta="lifetime figures" className={className}>
      {/* Capped: across a monitor-wide card the columns would drift too far apart to read as rows. */}
      <div className="max-w-[58rem]">
        <div aria-hidden className={`hidden items-end gap-x-2 border-b border-line pb-2 text-micro font-medium leading-tight text-fg-muted @[40rem]:grid ${TGA_LIB_TABLE}`}>
          <span>Library</span>
          {head.map(c => <span key={c.key} className="text-right" title={c.key === 'median' ? c.title : undefined}>{c.head}</span>)}
        </div>
        <ul className="flex flex-col gap-2 @[40rem]:-mx-2 @[40rem]:mt-1 @[40rem]:gap-0">
          {rows.map(r => <Row key={r.library} row={r} />)}
        </ul>
      </div>
    </TgAnalyticsCard>
  )
}
