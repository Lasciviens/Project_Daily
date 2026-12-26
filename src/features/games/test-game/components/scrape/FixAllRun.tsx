import { useMemo, useState } from 'react'
import { Pause, Play, Pointer, RotateCcw, Search, Undo2, X } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { useUndoScrapeRun } from '../../../scraper/useScrape'
import { toast } from '../../../../../app/store'
import { ConfirmDialog } from '../../../../../shared/components/ConfirmDialog'
import { Button, ToneDot, TonePill, Truncate, cx } from '../../../../../shared/ui'
import { queueActions } from './useScrapeQueue'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import {
  FILTER_LABEL, UNDO_CHUNK, afterUndo, handBusy, queueCounters, runParts, runState, stepNow, stopLine, type ScrapeQueue,
} from './tgScrapeQueueModel'
import { num } from '../../../../../shared/utils/number'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const nf = (n: number) => num(n)
/** Where a closed run's Undo is. */
const UNDO_AT = 'Fix → Not scraped → Recent saves'

/**
 * The running "Fix all" (owner, 23.12.2026): how far it is, what waits, what is being looked up, and its buttons. The
 * Fix tab's first screen and Not scraped show this same card. It only shows the run and takes the owner's taps: the
 * run itself belongs to the Games page (TgScrapeQueueRunner), and every rule is tgScrapeQueueModel.ts's.
 */
export function FixAllRun({ games }: { games: TgGame[] }) {
  const queue = useScrapeQueueStore(s => s.queue)
  return queue && <RunCard queue={queue} games={games} />
}

function RunCard({ queue, games }: { queue: ScrapeQueue; games: TgGame[] }) {
  const { pause, resume, close, retry, recheck } = queueActions
  const manualBusy = useTestGameStore(s => handBusy(s.scrapeBatch.inFlight, queue))
  const openPicks = useTestGameStore(s => s.openPicks)
  const undo = useUndoScrapeRun()
  const [confirm, setConfirm] = useState<'undo' | 'close' | null>(null)
  const titles = useMemo(() => new Map(games.map(g => [g.id, g.title])), [games])

  const c = queueCounters(queue)
  const parts = runParts(c)
  const state = runState(queue)
  const now = stepNow(queue, id => titles.get(id) ?? 'A game no longer in the library')
  const running = queue.status === 'running'
  const inFlight = !!queue.step
  const which = [queue.filter === 'todo' ? null : FILTER_LABEL[queue.filter], queue.system ? platformInfo(queue.system).name : null].filter(Boolean).join(' · ')
  // Its saves outlive the card, and so does their Undo.
  const end = () => { close(); if (c.undoable > 0) toast.info(`Closed. Undo is under ${UNDO_AT}.`) }
  const share = (n: number) => `${Math.min(100, (n / Math.max(1, c.total)) * 100)}%`

  return (
    <section aria-label="Fix all" className="card @container flex flex-col gap-3 p-4 sm:p-5">
      <header className="flex items-center gap-2">
        <h2 className="shrink-0 text-lead font-semibold text-fg">Fix all</h2>
        <TonePill tone={state.tone}><ToneDot tone={state.tone} />{state.label}</TonePill>
        {which && <Truncate className="min-w-0 text-meta text-fg-muted">{which}</Truncate>}
        <span className="ml-auto shrink-0 text-title text-fg-muted tabular-nums"><b className="font-bold text-fg">{nf(c.done)}</b> / {nf(c.total)}</span>
      </header>

      {/* What became of the games done, in parts: not a ProgressBar, but as high. */}
      <div role="img" aria-label={`${nf(c.done)} of ${nf(c.total)} done`} className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
        {parts.map(p => p.n > 0 && <span key={p.key} data-tone={p.tone} className="tone-solid h-full min-w-[3px] transition-[width] motion-reduce:transition-none" style={{ width: share(p.n) }} />)}
      </div>

      <div className="flex flex-col gap-3 @[46rem]:flex-row @[46rem]:items-center @[46rem]:gap-8">
        <dl className="flex shrink-0 flex-wrap gap-x-5 gap-y-2 @[46rem]:gap-x-8">
          {parts.map(p => (p.always || p.n > 0) && <Figure key={p.key} label={p.label} n={p.n} tone={p.tone} />)}
          {c.unconfirmed > 0 && <Figure label="Not confirmed" n={c.unconfirmed} tone="neutral" />}
        </dl>
        <div className={cx('flex min-w-0 flex-1 items-center justify-between gap-x-3 gap-y-2.5', !running && 'flex-wrap @[46rem]:flex-nowrap')}>
          <div role="status" aria-live="polite" className={cx('min-w-0 flex-1', !running && 'basis-full @[46rem]:basis-0')}>
            {now ? (
              <div className="flex items-center gap-2.5">
                <span aria-hidden className="grid h-10 w-[30px] shrink-0 place-items-center rounded-md border border-dashed border-line-strong bg-surface-2 text-fg-muted"><Search className={cx('h-4 w-4', running && 'animate-pulse motion-reduce:animate-none')} /></span>
                <span className="min-w-0">
                  <span className="block text-meta text-fg-muted">{now.verb}{running ? '' : ' — then it pauses'}</span>
                  <span className="flex min-w-0 items-baseline gap-1.5 text-body font-semibold text-fg">
                    <Truncate>{now.first}</Truncate>{now.more > 0 && <span className="shrink-0 font-normal text-fg-muted tabular-nums">+{now.more}</span>}
                  </span>
                </span>
              </div>
            ) : (
              <p className="text-body text-fg-2">{running ? 'Starting…' : stopLine(queue)}</p>
            )}
            {!now && <Allowance queue={queue} />}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {c.waiting > 0 && (
              <Button size="sm" variant={queue.status === 'done' ? 'primary' : 'secondary'} icon={<Pointer />} tip={`Pick — see the ${plural(c.waiting, 'match', 'matches')} waiting for you`} onClick={openPicks}>Pick</Button>
            )}
            {running && <Button size="sm" icon={<Pause />} tip="Pause — finish the call in flight, then wait" onClick={pause}>Pause</Button>}
            {!running && queue.status !== 'done' && c.left > 0 && (
              <Button size="sm" variant="primary" icon={<Play />} tip="Resume — go on from the same place" disabled={inFlight || manualBusy} onClick={resume}>Resume</Button>
            )}
            {!running && (
              <Button size="sm" variant="ghost" icon={<X />} tip="Close — end this run (what was saved stays)" disabled={inFlight} onClick={() => (c.left > 0 || c.waiting > 0 ? setConfirm('close') : end())}>Close</Button>
            )}
          </div>
        </div>
      </div>

      {(c.undoable > 0 || c.failed > 0 || c.unconfirmed > 0) && (
        <footer className="-mx-1 -mb-1.5 flex flex-wrap items-center gap-x-1 border-t border-line pt-1.5">
          {c.undoable > 0 && (
            <Button size="sm" variant="ghost" icon={<Undo2 />} tip={`Undo run — put back the ${plural(c.undoable, 'game')} this run saved`} disabled={undo.isPending || inFlight || running} onClick={() => setConfirm('undo')}>Undo run</Button>
          )}
          {/* A greyed button shows no words on a touch: say what it waits for. */}
          {c.undoable > 0 && running && <span className="-ml-2 text-meta text-fg-muted">Pause first</span>}
          {c.unconfirmed > 0 && (
            <Button size="sm" variant="ghost" icon={<RotateCcw />} disabled={inFlight || manualBusy} onClick={recheck}
              tip={`Check again — the save of ${plural(c.unconfirmed, 'game')} was cut off and the library does not show it: look ${c.unconfirmed === 1 ? 'it' : 'them'} up afresh`}>Check again</Button>
          )}
          {c.failed > 0 && (
            <Button size="sm" variant="ghost" icon={<RotateCcw />} tip={`Retry failed — look the ${plural(c.failed, 'failed game')} up again`} disabled={inFlight || manualBusy} onClick={retry}>Retry failed</Button>
          )}
        </footer>
      )}

      <ConfirmDialog
        open={confirm === 'undo'} destructive={false}
        title={`Undo this run of ${plural(c.undoable, 'game')}?`}
        message="Fields go back to what they were before the save (anything you changed since is kept) and its copies are deleted."
        confirmLabel="Undo"
        onConfirm={() => undo.mutate({ runId: queue.runId, gameIds: queue.savedIds, chunk: UNDO_CHUNK }, {
          // Exactly the games the server reverted leave the run's saved count.
          onSuccess: r => useScrapeQueueStore.getState().update(q => (q && q.runId === queue.runId ? afterUndo(q, r.reverted_ids ?? []) : q)),
        })}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'close'} destructive={false}
        title="End this Fix all run?"
        message={`${c.left > 0 ? `${plural(c.left, 'game')} ${c.left === 1 ? 'is' : 'are'} not finished` : 'Every game was looked up'}${c.waiting > 0 ? `, and ${plural(c.waiting, 'pick')} ${c.waiting === 1 ? 'waits' : 'wait'} for you` : ''}.${c.undoable > 0 ? ` What was saved stays — its Undo is under ${UNDO_AT}.` : ''}`}
        confirmLabel="End run"
        onConfirm={close}
        onClose={() => setConfirm(null)}
      />
    </section>
  )
}

function Figure({ label, n, tone }: { label: string; n: number; tone: Parameters<typeof ToneDot>[0]['tone'] }) {
  return (
    <div className="flex flex-col">
      <dt className="order-last text-meta text-fg-muted">{label}</dt>
      <dd className={cx('flex items-center gap-1.5 text-title font-bold tabular-nums', n > 0 ? 'text-fg' : 'text-fg-faint')}><ToneDot tone={tone} />{nf(n)}</dd>
    </div>
  )
}

/** What the day has left, or the function's own count when that stopped the run. */
function Allowance({ queue }: { queue: ScrapeQueue }) {
  if (queue.reason === 'allowance') return queue.message ? <p className="text-meta text-fg-muted">{queue.message}</p> : null
  return queue.remainingToday != null ? <p className="text-meta text-fg-muted tabular-nums">{nf(queue.remainingToday)} ScreenScraper requests left today</p> : null
}
