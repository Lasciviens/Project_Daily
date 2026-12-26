import { useMemo, useState } from 'react'
import { ExternalLink, FileText, Film, Play } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals'
import { FailedRead } from '../../../shared/components/FailedRead'
import { Button, ShowAll, SkeletonText, Truncate } from '../../../shared/ui'
import { ssGamePage, ssMediaUrl, type GameScrapeData } from '../scraper/ssApi'
import { SsAttribution } from '../scraper/SsAttribution'
import { SsImage } from '../scraper/SsImage'
import { mediaInfo } from '../scraper/ssMediaCatalog'
import { mediaModeFor } from '../scraper/ssPlan'
import { pickMediaEntry } from '../scraper/ssRules'
import type { SsCandidate, SsMediaEntry } from '../scraper/ssTypes'
import { useGameScrapeData, useScrapePrefs, useUndoScrape } from '../scraper/useScrape'
import { TgScrapeRecord } from '../test-game/components/scrape/TgScrapeRecord'
import { formatBytes, savedByHash } from '../test-game/components/scrape/tgScrapeModel'
import { formatDay, type TgGame } from '../test-game/testGameModel'
import { PhotoViewer } from './PhotoViewer'
import { VideoViewer } from './VideoViewer'

const PREVIEW = 8
const TILE = 'relative grid aspect-square w-full place-items-center overflow-hidden rounded-control border border-line bg-surface-2 text-accent-600'

interface Tile { key: string; type: string; label: string; entry: SsMediaEntry; stored: string | null; kind: 'image' | 'pdf' | 'video' }

/**
 * Everything saved from ScreenScraper's record of the game and a gallery of every file they have: copies straight from
 * the app's storage, the rest shown online through the signed proxy (a fresh signature per visit; none is stored).
 */
export function GameScrapeRecord({ game, onScrape }: { game: TgGame; onScrape: () => void }) {
  const q = useGameScrapeData(game.id)
  if (q.isLoading) return <SkeletonText lines={4} />
  if (q.error) return <FailedRead what="what was saved from ScreenScraper" onRetry={() => { void q.refetch() }} retrying={q.isFetching} />
  const data = q.data
  if (data?.provider && data.summary) return <Record game={game} data={data} onScrape={onScrape} />
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-body text-fg-muted">
        {data?.provider
          ? `Matched to #${data.provider.jeu_id}, but their full record is not saved here — scrape again to fetch it.`
          : data?.legacy || game.ss_jeu_id || game.external_source === 'screenscraper'
            ? 'Matched with the old scraper, which kept only part of their record — scrape again to get all of it.'
            : 'Not matched yet.'}
      </p>
      <Button size="sm" tip="Scrape this game on ScreenScraper" onClick={onScrape}>Scrape</Button>
    </div>
  )
}

function Record({ game, data, onScrape }: { game: TgGame; data: GameScrapeData; onScrape: () => void }) {
  const p = data.provider!
  const { prefs } = useScrapePrefs()
  const undo = useUndoScrape()
  const modal = useEntityModal()
  const [all, setAll] = useState(false)
  const [zoom, setZoom] = useState<number | null>(null)
  const [video, setVideo] = useState<{ src: string; label: string } | null>(null)
  const candidate: SsCandidate = { ...(data.summary as SsCandidate), media: data.summary?.media ?? [], media_sig: data.sig?.sig ?? null, media_exp: data.sig?.exp ?? null }
  const ref = { jeuId: p.jeu_id, systemId: p.system_id, sig: data.sig?.sig ?? null, exp: data.sig?.exp ?? null }
  const linked = useMemo(() => (p.linked && !Array.isArray(p.linked) ? p.linked : {}) as Record<string, string>, [p.linked])

  // One tile per type (the version chosen for it): copies first, then what is online, then the rest they have.
  // "All" adds every other version.
  const tiles = useMemo((): Tile[] => {
    const types = [...new Set(candidate.media.map(m => m.type))]
    const rank = (t: string) => (p.saved[t] ? 0 : linked[t] ? 1 : mediaModeFor(prefs, t) === 'skip' ? 3 : 2)
    const main = types
      .map((t): Tile | null => {
        const info = mediaInfo(t)
        const entry = candidate.media.find(m => m.token === linked[t]) ?? pickMediaEntry(candidate.media, t, prefs.regions)
        return entry ? { key: entry.token, type: t, label: info.label, kind: info.kind, stored: p.saved[t] ?? null, entry } : null
      })
      .filter((x): x is Tile => !!x)
      .sort((a, b) => rank(a.type) - rank(b.type))
    if (!all) return main
    const shown = new Set(main.map(t => t.key))
    return [...main, ...candidate.media.filter(m => !shown.has(m.token)).map((m): Tile => {
      const info = mediaInfo(m.type)
      return { key: m.token, type: m.type, label: `${info.label}${m.region ? ` · ${m.region.toUpperCase()}` : ''}${m.support ? ` · disc ${m.support}` : ''}`, kind: info.kind, stored: null, entry: m }
    })]
  }, [candidate.media, p.saved, linked, prefs, all])
  const visible = all ? tiles : tiles.filter(t => mediaModeFor(prefs, t.type) !== 'skip' || t.stored).slice(0, PREVIEW)
  const images = visible.filter(t => t.kind === 'image')
  const total = candidate.media.length
  const undoScrape = async () => {
    const runId = data.undoableRun
    if (runId && await modal.confirm({
      title: `Undo the last scrape of ${game.title}?`,
      message: 'Only this game: its fields go back to what they were before (anything you changed since is kept) and the copies that scrape made are deleted.',
      confirmLabel: 'Undo', destructive: false,
    })) undo.mutate({ runId, gameIds: [game.id] })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-meta text-fg-muted">
        {`Fetched ${formatDay(p.fetched_at)}${p.system_name ? ` · ${p.system_name}` : ''} · ${total} files · ${Object.keys(p.saved).length} copied${p.verified_rom ? ' · your exact ROM' : ''}`}
      </p>
      {visible.length > 0 && (
        <ul className="grid grid-cols-4 gap-2 md:grid-cols-6">
          {visible.map(t => {
            const src = t.stored ?? ssMediaUrl(ref, t.entry, { width: 200, format: mediaInfo(t.type).alpha ? 'png' : 'jpg' })
            const play = t.kind === 'video' ? ssMediaUrl(ref, t.entry) : null
            return (
              <li key={t.key} className="flex min-w-0 flex-col gap-1">
                {t.kind === 'image' ? (
                  <button type="button" onClick={() => setZoom(images.indexOf(t))} aria-label={`View ${t.label}`} className={TILE}>
                    <SsImage src={src} proxied={!t.stored} className="h-full w-full" imgClassName="h-full w-full object-contain"
                      fallback={<span className="absolute inset-0 grid place-items-center text-micro text-fg-faint">…</span>} />
                  </button>
                ) : t.kind === 'video' ? (
                  <button type="button" disabled={!play} onClick={() => { if (play) setVideo({ src: play, label: t.label }) }} aria-label={`Play ${t.label}`} className={`${TILE} disabled:opacity-40`}>
                    <Film className="h-6 w-6" aria-hidden />
                    <span className="absolute bottom-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent-500 text-on-accent"><Play className="h-3 w-3 fill-current" aria-hidden /></span>
                  </button>
                ) : (
                  <a href={ssMediaUrl(ref, t.entry) ?? undefined} target="_blank" rel="noreferrer" aria-label={`Open ${t.label}`} className={TILE}><FileText className="h-6 w-6" aria-hidden /></a>
                )}
                <Truncate className="text-micro text-fg-muted">{t.label}{t.stored ? ' · copy' : ''}</Truncate>
                <span className="-mt-1 text-micro tabular-nums text-fg-faint">{formatBytes(t.entry.size)}</span>
              </li>
            )
          })}
        </ul>
      )}
      <TgScrapeRecord candidate={candidate} storedRaw={data.raw ?? undefined} byHash={savedByHash(p, game)} />
      <div className="flex flex-wrap items-center gap-2">
        {(tiles.length > visible.length || all || total > tiles.length) && (
          <ShowAll open={all} onToggle={() => setAll(a => !a)} total={total} what="files they have" />
        )}
        <a href={ssGamePage(p.jeu_id)} target="_blank" rel="noreferrer" title={`Open #${p.jeu_id} on ScreenScraper`} className="btn-secondary btn-sm">Open <ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>
        <Button size="sm" tip="Scrape again" onClick={onScrape}>Scrape</Button>
        {data.undoableRun && <Button size="sm" variant="ghost" tip="Undo the last scrape" loading={undo.isPending} onClick={() => { void undoScrape() }}>Undo</Button>}
      </div>
      <SsAttribution />
      <PhotoViewer images={images.map(t => t.stored ?? ssMediaUrl(ref, t.entry, { width: 1280 }) ?? '')} index={zoom} onClose={() => setZoom(null)} onIndex={setZoom} />
      <VideoViewer src={video?.src ?? null} title={`${game.title} · ${video?.label ?? 'Video'}`} onClose={() => setVideo(null)} />
    </div>
  )
}
