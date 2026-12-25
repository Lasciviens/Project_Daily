import { useEffect, useRef, type ReactNode } from 'react'
import { PageBoard, type BoardLayouts } from '../../../../shared/ui'
import { useViewTap } from '../../../../shared/hooks/useViewTap'
import { HEALTH_SECTIONS, type HealthSectionId } from '../sectionTypes'
import { TabTrack } from '../../../../shared/components/TabTrack'

/** The window strip. It scrolls sideways on a phone, so the ACTIVE pill is
 *  kept in view (the edge fade would otherwise cover it). */
export function HealthSectionTabs({ value, onChange }: { value: HealthSectionId; onChange: (id: HealthSectionId) => void }) {
  const activeRef = useRef<HTMLButtonElement>(null)
  const tap = useViewTap(value, onChange)
  useEffect(() => {
    activeRef.current?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [tap.shown])
  return (
    <TabTrack role="tablist" aria-label="Health sections" data-coming={tap.coming || undefined}>
      {HEALTH_SECTIONS.map(s => (
        <button
          key={s.id}
          id={`health-tab-${s.id}`}
          type="button"
          role="tab"
          aria-selected={tap.shown === s.id}
          aria-controls={`health-panel-${s.id}`}
          ref={tap.shown === s.id ? activeRef : undefined}
          onClick={() => tap.pick(s.id)}
          className="pill-tab shrink-0 gap-1.5 px-3"
        >
          <s.icon className="h-4 w-4" aria-hidden />{s.label}
        </button>
      ))}
    </TabTrack>
  )
}

/** One window's content: an optional one-line note, then its cards laid out
 *  by the window's PageBoard (healthBoards.ts): the main chart card in the
 *  main track, trend and timing cards beside it, mini-metric grids after. */
export function SectionPanel<K extends string>({ id, note, sections, layout, stackGap = 'gap-3' }: {
  id: HealthSectionId
  note?: ReactNode
  sections: Record<K, ReactNode>
  layout: BoardLayouts<K>
  stackGap?: string
}) {
  return (
    <section id={`health-panel-${id}`} role="tabpanel" aria-labelledby={`health-tab-${id}`} className="flex min-w-0 flex-col gap-3">
      {note && <p className="text-meta text-fg-muted">{note}</p>}
      <PageBoard sections={sections} layout={layout} stackGap={stackGap} />
    </section>
  )
}
