import type { ReactNode } from 'react'
import { Truncate, cx } from '../../../shared/ui'
import { detailSections, platformVariants, type DetailRow, type PlatformVariant } from '../test-game/components/tgDetailFieldsModel'
import type { TgGame } from '../test-game/testGameModel'

function Value({ row }: { row: DetailRow }) {
  if (!row.chips?.length) return <>{row.value}</>
  return <span className="flex flex-wrap gap-1.5">{row.chips.map(c => <span key={c} className="chip">{c}</span>)}</span>
}

/**
 * One line per fact, the labels in one column over every part. Where the block is wide short facts stand two to a line;
 * paragraphs and chips always take a whole one.
 */
export function Rows({ rows }: { rows: DetailRow[] }) {
  return (
    <div className="@container">
      <dl className="grid grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1 text-body @[34rem]:grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)_max-content_minmax(0,1fr)]">
        {rows.map(row => row.long ? (
          <div key={row.label} className="col-span-full flex flex-col gap-0.5 pt-0.5">
            <dt className="text-fg-muted">{row.label}</dt>
            <dd className="whitespace-pre-line break-words text-fg-2">{row.value}</dd>
          </div>
        ) : (
          <div key={row.label} className="contents">
            <dt className={cx('max-w-[9rem] text-fg-muted', !!row.chips?.length && 'col-start-1')}><Truncate>{row.label}</Truncate></dt>
            <dd className={cx('min-w-0 break-words font-medium text-fg', !!row.chips?.length && '@[34rem]:col-span-3')}><Value row={row} /></dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section><h4 className="section-label mb-1">{title}</h4>{children}</section>
}

function Variant({ v }: { v: PlatformVariant }) {
  return (
    <div className="flex flex-col gap-1 rounded-control bg-surface-2 px-2.5 py-2">
      <div className="flex items-center gap-2">
        <Truncate className="flex-1 text-body font-semibold text-fg">{v.name}</Truncate>
        {v.primary && <span className="shrink-0 rounded-full bg-accent-50 px-2 text-micro font-semibold text-accent-600">Primary</span>}
      </div>
      {v.rows.length > 0 && <Rows rows={v.rows} />}
    </div>
  )
}

/** Every other fact the library keeps: about it, the owner's progress, its platforms and files, where it came from. */
export function GameFacts({ game, store }: { game: TgGame; store?: { developer?: string; publisher?: string } }) {
  const sections = detailSections(game, store)
  const variants = platformVariants(game)
  const source = sections.find(s => s.key === 'source')
  return (
    <div className="flex flex-col gap-3.5">
      {sections.filter(s => s.key !== 'source').map(s => <Part key={s.key} title={s.title}><Rows rows={s.rows} /></Part>)}
      {variants.length > 0 && (
        <Part title={variants.length === 1 ? 'Platform' : `Platforms · ${variants.length}`}>
          <div className="flex flex-col gap-1.5">{variants.map(v => <Variant key={v.id} v={v} />)}</div>
        </Part>
      )}
      {source && <Part title={source.title}><Rows rows={source.rows} /></Part>}
    </div>
  )
}
