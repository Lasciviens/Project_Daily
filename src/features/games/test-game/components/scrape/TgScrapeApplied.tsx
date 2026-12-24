import { CircleAlert, CircleCheckBig, Link2, Save, Undo2 } from 'lucide-react'
import type { TgGame } from '../../testGameModel'
import { openGame } from '../../../openGame'
import type { ApplyResult } from '../../../scraper/ssApi'
import { useUndoScrape } from '../../../scraper/useScrape'
import { FIELD_LABEL } from '../../../scraper/ssPlan'
import { mediaInfo } from '../../../scraper/ssMediaCatalog'
import { display, formatBytes, type FieldRow } from './tgScrapeModel'
import { Button } from '../../../../../shared/ui'

const TITLE: Record<ApplyResult['outcome'], string> = {
  applied: 'Saved', no_match: 'Not found any more', stale: 'The entry changed', error: 'Could not save',
}

/** What the save actually did — each field old → new, each file copied,
 *  online or failed — with Undo (also available later under Recent saves). */
export function TgScrapeApplied({ game, runId, result, rows, onBack, onAgain }: {
  game: TgGame
  runId: string
  result: ApplyResult
  rows: FieldRow[]
  onBack?: () => void
  onAgain: () => void
}) {
  const undo = useUndoScrape()
  const ok = result.outcome === 'applied'
  const copied = (result.media ?? []).filter(m => m.ok && m.mode === 'store')
  const online = (result.media ?? []).filter(m => m.ok && m.mode === 'on_demand')
  const failed = (result.media ?? []).filter(m => !m.ok)

  return (
    <div className="flex flex-col gap-3">
      <section className="card p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span data-tone={ok ? 'success' : 'danger'} className="tone-soft tone-text grid h-11 w-11 shrink-0 place-items-center rounded-row">
            {ok ? <CircleCheckBig className="h-5 w-5" aria-hidden /> : <CircleAlert className="h-5 w-5" aria-hidden />}
          </span>
          <div className="min-w-0">
            <h2 className="text-title font-bold text-fg">{ok ? `Saved to ${game.title}` : TITLE[result.outcome]}</h2>
            <p className="text-meta text-fg-muted">
              {ok ? `From ScreenScraper: ${result.matched_title ?? '—'}${result.verified_rom ? ' · your exact ROM' : ''}` : result.reason}
            </p>
          </div>
        </div>

        {ok && (
          <div className="mt-4 flex flex-col gap-4 text-body text-fg">
            <div>
              <h3 className="section-label mb-1.5">Fields written · {result.written?.length ?? 0}</h3>
              {result.written?.length ? (
                <dl className="flex flex-col gap-1">
                  {result.written.map(f => {
                    const row = rows.find(r => r.field === f)
                    return (
                      <div key={f} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
                        <dt className="text-fg-muted">{FIELD_LABEL[f]}</dt>
                        <dd className="min-w-0 break-words">
                          {row && !row.isImage && !row.currentEmpty && <span className="mr-1.5 text-fg-muted line-through">{display(row.current, f).slice(0, 80)}</span>}
                          {row?.isImage ? 'new image' : row ? display(row.theirs, f).slice(0, 140) : '—'}
                        </dd>
                      </div>
                    )
                  })}
                </dl>
              ) : <p className="text-fg-muted">None — nothing new, or every field was set to Keep.</p>}
            </div>
            <div>
              <h3 className="section-label mb-1 flex items-center gap-1.5"><Save className="h-3.5 w-3.5" aria-hidden />Copied to storage · {formatBytes(result.bytes_stored ?? 0)}</h3>
              <p>{copied.length ? copied.map(m => m.bytes ? `${mediaInfo(m.type).label} (${formatBytes(m.bytes)})` : `${mediaInfo(m.type).label} (${m.reason ?? 'kept'})`).join(', ') : <span className="text-fg-muted">None</span>}</p>
            </div>
            <div>
              <h3 className="section-label mb-1 flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" aria-hidden />Shown online (no storage)</h3>
              {online.length ? (
                // Each item with its own reason — one shared line read as if it covered all of them.
                <ul className="flex flex-col gap-0.5">
                  {online.map(m => (
                    <li key={m.type}>{mediaInfo(m.type).label}{m.reason && <span className="text-meta text-fg-muted"> — {m.reason}</span>}</li>
                  ))}
                </ul>
              ) : <p className="text-fg-muted">None</p>}
            </div>
            {failed.length > 0 && (
              <div>
                <h3 className="section-label mb-1 !text-danger">Did not work</h3>
                <p className="text-meta">{failed.map(m => `${m.type === 'platform' ? 'Platform fields' : mediaInfo(m.type).label}: ${m.reason}`).join(' · ')}</p>
              </div>
            )}
          </div>
        )}
        {result.remaining_today != null && <p className="mt-4 text-meta tabular-nums text-fg-muted">{result.remaining_today.toLocaleString('en-GB')} ScreenScraper requests left today</p>}
      </section>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" title="Open the game" onClick={() => openGame(game.id)}>Open game</Button>
        {ok && (
          <Button icon={<Undo2 />} disabled={undo.isPending} onClick={() => undo.mutate({ runId, gameIds: [game.id], scope: 'game' }, { onSuccess: (r) => { if (r.status === 'ok' && r.reverted) onAgain() } })}>
            {undo.isPending ? 'Undoing…' : 'Undo'}
          </Button>
        )}
        {onBack ? <Button title="Back to the results" onClick={onBack}>Back</Button> : <Button onClick={onAgain}>Review again</Button>}
      </div>
    </div>
  )
}
