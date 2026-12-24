import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useCleanupStorage, useRefreshSystems, useScraperStatus, useStorageUsage } from '../../../scraper/useScrape'
import { formatBytes } from './tgScrapeModel'
import { Button } from '../../../../../shared/ui'
import type { Tone } from '../../../../../shared/ui/Tone'

const PLAN_BYTES = 1024 * 1024 * 1024
const CATEGORY: Record<string, { label: string; note: string; tone: Tone }> = {
  esde_original: { label: 'ES-DE originals', note: 'full-size cover images uploaded by the handheld — it keeps them on its SD card too', tone: 'highlight' },
  esde_cover: { label: 'ES-DE covers', note: 'the small covers the library shows', tone: 'info' },
  screenscraper: { label: 'ScreenScraper', note: 'copies saved by Scrape', tone: 'success' },
  pending: { label: 'Old previews', note: "left over from the old scraper's review", tone: 'neutral' },
}
const ORDER = ['esde_original', 'esde_cover', 'screenscraper', 'pending']

/**
 * How full the artwork bucket is, by what fills it, against the budget and
 * the plan's 1 GB — plus today's ScreenScraper allowance, and a way to free
 * ScreenScraper copies nothing uses any more. Reads Storage from one SQL query
 * on the server (migration 104), not the ScreenScraper API.
 */
export function TgScrapeStorage({ budgetMb, enabled }: { budgetMb: number; enabled: boolean }) {
  const storage = useStorageUsage(enabled)
  const status = useScraperStatus(enabled)
  const cleanup = useCleanupStorage()
  const refreshSystems = useRefreshSystems()
  const [preview, setPreview] = useState<{ files: number; bytes: number } | null>(null)
  const budget = Math.min(budgetMb, storage.data?.hard_cap_mb ?? 850) * 1024 * 1024

  if (storage.isLoading) return <div className="skeleton h-24 !rounded-row" aria-label="Loading storage" />
  if (storage.error || !storage.data) {
    return (
      <p data-tone="danger" className="tone-soft rounded-row p-3 text-body text-danger">
        {storage.error ? storage.error.message : 'Storage usage cannot be read until migration 104 is applied — and until then nothing is copied to storage (images are shown online instead).'}
      </p>
    )
  }
  const { total, groups } = storage.data
  const byCat = new Map(groups.map(g => [g.category, g]))
  const account = status.data?.account

  const findLeftovers = () => cleanup.mutate(true, { onSuccess: r => setPreview({ files: r.files, bytes: r.bytes }) })
  const deleteLeftovers = () => cleanup.mutate(false, { onSuccess: () => setPreview(null) })

  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-3">
          <span className="text-head font-bold tabular-nums text-fg">{formatBytes(total)}</span>
          <span className="text-meta tabular-nums text-fg-muted">budget {formatBytes(budget)} · plan 1 GB</span>
        </div>
        <div className="relative h-3 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${formatBytes(total)} of 1 GB used`}>
          <div className="flex h-full">
            {ORDER.map(k => {
              const g = byCat.get(k)
              if (!g?.bytes) return null
              return <span key={k} data-tone={CATEGORY[k].tone} className="tone-solid" style={{ width: `${Math.min(100, (g.bytes / PLAN_BYTES) * 100)}%` }} />
            })}
          </div>
          <span aria-hidden className="absolute inset-y-0 w-[2px] bg-danger" style={{ left: `${Math.min(100, (budget / PLAN_BYTES) * 100)}%` }} />
        </div>
        <p className="mt-1 text-micro text-fg-muted">The red line is your budget.</p>
      </div>
      <ul className="flex flex-col gap-1.5">
        {ORDER.map(k => {
          const g = byCat.get(k)
          if (!g) return null
          return (
            <li key={k} className="grid grid-cols-[10px_minmax(0,1fr)_auto] items-start gap-2 text-meta">
              <span aria-hidden data-tone={CATEGORY[k].tone} className="tone-solid mt-1 h-2.5 w-2.5 rounded-full" />
              <span className="min-w-0"><span className="font-semibold text-fg">{CATEGORY[k].label}</span> <span className="text-fg-muted">— {CATEGORY[k].note}</span></span>
              <span className="tabular-nums text-fg-muted">{formatBytes(g.bytes)} · {g.files}</span>
            </li>
          )
        })}
      </ul>
      {(byCat.get('esde_original')?.bytes ?? 0) > 100 * 1024 * 1024 && (
        <p className="rounded-row bg-surface-2 px-3 py-2 text-meta text-fg-muted">
          The biggest win is the ES-DE originals: they duplicate the small covers and live on the handheld's SD card anyway. Stop uploading them from the RP6 widget (covers-only sync) and they can be cleared — that is the handheld's setting, not this page's.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!preview ? (
          <Button size="sm" icon={<Trash2 />} title="Find unused ScreenScraper copies" onClick={findLeftovers} disabled={cleanup.isPending}>{cleanup.isPending ? 'Checking…' : 'Find unused'}</Button>
        ) : preview.files === 0 ? (
          <p className="text-meta text-fg-muted">Nothing unused to delete.</p>
        ) : (
          <>
            <p className="text-meta text-fg">{preview.files} unused cop{preview.files === 1 ? 'y' : 'ies'} · {formatBytes(preview.bytes)}</p>
            <Button size="sm" variant="danger" onClick={deleteLeftovers} disabled={cleanup.isPending}>{cleanup.isPending ? 'Deleting…' : 'Delete them'}</Button>
            <Button size="sm" onClick={() => setPreview(null)}>Cancel</Button>
          </>
        )}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-meta tabular-nums text-fg-muted">
        {status.data?.systems_known != null ? `${status.data.systems_known.toLocaleString('en-GB')} ScreenScraper systems known` : 'ScreenScraper systems'}
        <Button size="sm" variant="ghost" title="Refresh the list" onClick={() => refreshSystems.mutate()} disabled={refreshSystems.isPending}>{refreshSystems.isPending ? 'Refreshing…' : 'Refresh'}</Button>
      </p>
      {account && (
        <p className="text-meta tabular-nums text-fg-muted">
          ScreenScraper today: {account.used.toLocaleString('en-GB')} of {account.max.toLocaleString('en-GB')} requests
          {account.ko_max ? ` · ${(account.ko_used ?? 0).toLocaleString('en-GB')} of ${account.ko_max.toLocaleString('en-GB')} misses` : ''}
          {account.premium ? ` · ${account.threads} threads` : ' · not premium'} (shared with the handheld).
        </p>
      )}
    </div>
  )
}
