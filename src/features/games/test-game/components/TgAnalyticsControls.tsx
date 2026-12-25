import { LoaderCircle, RotateCw, TriangleAlert } from 'lucide-react'
import { FieldSelect } from '../../../../shared/components/FieldSelect'
import { LIST_PICK, PickChevron } from '../../../../shared/components/ListBar'
import { SegmentedControl } from '../../../../shared/components/SegmentedControl'
import { Button, Truncate, cx } from '../../../../shared/ui'
import { TGA_LIBRARIES, TGA_TABS, TGA_WINDOWS, type TgaLibrary, type TgaTab, type TgaWindow } from './tgAnalyticsModel'

interface Props {
  tab: TgaTab
  onTab: (t: TgaTab) => void
  period: TgaWindow
  onPeriod: (w: TgaWindow) => void
  library: TgaLibrary
  onLibrary: (l: TgaLibrary) => void
  /** Visible games per library; a library with none is not offered. */
  libraryCounts: Record<TgaLibrary, number>
  providersLoading: boolean
  providerError: boolean
  onRetryProviders: () => void
}

const TABS = TGA_TABS.map(t => ({
  value: t.key,
  label: t.short ? <><span className="@[40rem]:hidden">{t.short}</span><span className="hidden @[40rem]:inline">{t.label}</span></> : t.label,
  tip: t.short ? t.label : undefined,
}))
const PICK = cx(LIST_PICK, '!bg-surface min-w-0 flex-1 @[40rem]:w-auto @[40rem]:flex-none disabled:cursor-default disabled:opacity-60')

/** One row over everything it scopes: which figures, then the time window and the library. On a phone the two choices share a second line. */
export function TgAnalyticsControls(p: Props) {
  const libs = TGA_LIBRARIES.filter(l => l.key === 'all' || p.libraryCounts[l.key] > 0)
    .map(l => ({ value: l.key, label: l.key === 'all' ? 'All libraries' : l.label, count: p.libraryCounts[l.key] }))
  // Data health describes the library as it is: the window has nothing to say there.
  const now = p.tab === 'health'

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 @[40rem]:flex-row @[40rem]:items-center @[40rem]:gap-3">
        <SegmentedControl label="Stats" options={TABS} value={p.tab} onChange={p.onTab} />
        <div className="flex min-w-0 gap-2">
          <FieldSelect value={p.period} options={TGA_WINDOWS.map(w => ({ value: w.key, label: w.label }))} onChange={p.onPeriod}
            label="Time period" spoken={now ? 'as it is today' : undefined} disabled={now} buttonClassName={cx(PICK, '@[40rem]:min-w-[11em]')}>
            {shown => <><Truncate>{now ? 'As it is today' : shown?.label ?? ''}</Truncate>{!now && <PickChevron />}</>}
          </FieldSelect>
          {libs.length > 2 && (
            <FieldSelect value={p.library} options={libs} onChange={p.onLibrary} label="Library" buttonClassName={cx(PICK, '@[40rem]:min-w-[11em]')}>
              {shown => <><Truncate>{shown?.label ?? ''}</Truncate><PickChevron /></>}
            </FieldSelect>
          )}
        </div>
      </div>
      {p.providersLoading && !p.providerError && (
        <p role="status" className="flex items-center gap-2 text-meta text-fg-muted">
          <LoaderCircle aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-600" />
          Steam and PlayStation are still loading — their games join these numbers when they arrive.
        </p>
      )}
      {p.providerError && (
        <div role="alert" data-tone="danger" className="tone-soft flex flex-wrap items-center gap-x-3 gap-y-1 rounded-row py-1 pl-3 pr-1 text-body text-fg">
          <TriangleAlert aria-hidden className="tone-text h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">Steam or PlayStation didn’t load, so their games are missing from these numbers.</span>
          <Button size="sm" variant="ghost" icon={<RotateCw />} onClick={p.onRetryProviders}>Try again</Button>
        </div>
      )}
    </div>
  )
}
