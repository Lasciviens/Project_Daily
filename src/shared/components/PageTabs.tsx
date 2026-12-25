import { useEffect, useRef } from 'react'
import { useViewTap } from '../hooks/useViewTap'
import { cx } from '../ui/cx'
import { TabTrack } from './TabTrack'

/**
 * A page's own tabs as pills in its header (Training, Books, Settings, Developer). The tap lights its pill at once and
 * the page follows (useViewTap). The strip scrolls sideways where it does not fit; `follow` keeps the lit pill in sight.
 */
export function PageTabs<T extends string>({ label, tabs, value, onChange, follow = false, tight = false, className }: {
  /** What the tabs switch, for screen readers. */
  label: string
  tabs: readonly { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  follow?: boolean
  /** Six short names fit one row of a phone: narrower pills there, the usual ones from 768px. */
  tight?: boolean
  className?: string
}) {
  const tap = useViewTap(value, onChange)
  const lit = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (follow) lit.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [follow, tap.shown])
  return (
    <TabTrack role="tablist" aria-label={label} data-coming={tap.coming || undefined} className={cx(tight && 'max-md:justify-between', className)}>
      {tabs.map(t => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tap.shown === t.id}
          ref={tap.shown === t.id ? lit : undefined}
          onClick={() => tap.pick(t.id)}
          className={cx('pill-tab shrink-0', tight && 'max-md:!px-2')}
        >
          {t.label}
        </button>
      ))}
    </TabTrack>
  )
}
