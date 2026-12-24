import { useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ListChecks, Pause, Play, RotateCcw, Undo2, X } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useUndoScrapeRun } from '../../../scraper/useScrape'
import { TgConfirmDialog } from '../TgConfirmDialog'
import { TgCover } from '../TgCover'
import { TgBasisBadges, TgChip, TgFlagChips, TgScrapeCard, TgSsMedia } from './TgScrapeParts'
import { Truncate } from '../../../../../shared/ui/Truncate'
import { queueActions } from './useScrapeQueue'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import {
  MISS_LABEL, PICKS_SHOWN, UNDO_CHUNK, afterUndo, isHeld, pickCoverRef, queueCounters, queueScope, stepLine, stopLine,
  type BatchFilter, type QueuePick,
} from './tgScrapeQueueModel'

const FILTER_LABEL: Record<BatchFilter, string> = { todo: 'Not scraped', old: 'Old matches', no_cover: 'No cover', no_desc: 'No description', all: 'All' }
const ROWS_SHOWN = 50
// The track of Data health's meters (tgAnalyticsFormat's TGA_TINT), so the bar is the page's own.
const TRACK = 'bg-[color-mix(in_srgb,var(--tg-accent)_30%,var(--tg-panel))] shadow-[shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--tg-accent)_45%,transparent)]'
const SMALL = 'tg-btn tg-btn-secondary shrink-0 !px-3 !text-[12.5px]'
const LINK = 'inline-flex min-h-[44px] items-center gap-1.5 text-[12.5px] font-semibold text-[var(--tg-accent)] disabled:opacity-50'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * "Fix all" (owner, 23.12.2026): one button that works through the chosen
 * filter and system by itself. A match by the game's exact file is saved with
 * "What to save"; a name match waits under Needs your pick for one tap; a
 * game ScreenScraper does not know is listed with the reason. This card only
 * shows the run and takes the owner's taps: the run itself belongs to the
 * Games page (TgScrapeQueueRunner), and every rule is tgScrapeQueueModel.ts's.
 */
export function TgScrapeQueue({ games, loading, filter, system, known, handled, manualBusy, onOpenGame }: {
  games: TgGame[]
  loading: boolean
  filter: BatchFilter
  system: string
  /** Games whose last lookup found nothing (the journal). */
  known: ReadonlySet<string>
  /** Games saved by hand in this session. */
  handled: ReadonlySet<string>
  /** A lookup or save started by hand is running: one line of calls at a time. */
  manualBusy: boolean
  onOpenGame: (id: string) => void
}) {
  const queue = useScrapeQueueStore(s => s.queue)
  const rejected = useScrapeQueueStore(s => s.rejected)
  const { start, pause, resume, close, accept, reject, retry, recheck } = queueActions
  const undo = useUndoScrapeRun()
  const [confirm, setConfirm] = useState<'undo' | 'close' | null>(null)
  const [missesOpen, setMissesOpen] = useState(false)
  const [failedOpen, setFailedOpen] = useState(true)
  const byId = useMemo(() => new Map(games.map(g => [g.id, g])), [games])
  const scope = useMemo(
    () => queueScope(games, { filter, system, known, rejected: new Set(rejected), handled }),
    [games, filter, system, known, rejected, handled],
  )

  if (!queue) {
    const n = scope.ids.length
    const skipped = scope.skipped.length
    return (
      <TgScrapeCard title="Fix all">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button
            type="button" onClick={() => start(scope.ids, filter, system)} disabled={loading || manualBusy || !n}
            title={n ? `Fix all — work through ${plural(n, 'game')} (${FILTER_LABEL[filter]}) by itself, 10 at a time: a match by the game’s own file is saved, a name match waits for your tap` : 'Nothing to fix in this list'}
            className="tg-btn tg-btn-primary"
          >
            <ListChecks className="h-4 w-4" aria-hidden />
            Fix all{n ? ` · ${n}` : ''}
          </button>
          <p className="min-w-0 flex-1 text-[12px] leading-snug tg-muted">
            {FILTER_LABEL[filter]} · {system ? platformInfo(system).name : 'All systems'}
          </p>
        </div>
        {skipped > 0 && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] leading-snug tg-muted">
            <span>{plural(skipped, 'game')} left out: no match last time, or you answered “None of these”.</span>
            <button
              type="button" onClick={() => start(scope.skipped, filter, system)} disabled={loading || manualBusy}
              title={`Retry — run Fix all on the ${plural(skipped, 'game')} left out`} className={LINK}
            >
              <RotateCcw className="h-4 w-4" aria-hidden /> Retry · {skipped}
            </button>
          </p>
        )}
      </TgScrapeCard>
    )
  }

  const c = queueCounters(queue)
  const running = queue.status === 'running'
  const inFlight = !!queue.step
  const working = stepLine(queue)
  const why = stopLine(queue)
  const waiting = queue.picks.filter(p => !p.accepted)
  const shown = queue.picks.slice(0, PICKS_SHOWN)
  const title = (id: string) => byId.get(id)?.title ?? 'A game no longer in the library'
  const ask = (what: 'undo' | 'close') => setConfirm(what)
  const stat = (label: string, n: number, tone = '') => (
    <span className="whitespace-nowrap"><span className="tg-muted">{label}</span> <b className={`font-semibold tabular-nums ${tone}`}>{n}</b></span>
  )

  return (
    <>
      <TgScrapeCard
        title="Fix all"
        aside={(
          <span className="flex items-center gap-2">
            {running && (
              <button type="button" onClick={pause} title="Pause — finish the call in flight, then wait" className={SMALL}>
                <Pause className="h-4 w-4" aria-hidden /> Pause
              </button>
            )}
            {!running && queue.status !== 'done' && c.left > 0 && (
              <button type="button" onClick={resume} disabled={inFlight || manualBusy} title="Resume — go on from the same place" className="tg-btn tg-btn-primary shrink-0 !px-3 !text-[12.5px]">
                <Play className="h-4 w-4" aria-hidden /> Resume
              </button>
            )}
            {!running && (
              <button
                type="button" disabled={inFlight} title="Close — end this run (what was saved stays)" className={SMALL}
                onClick={() => (c.left > 0 || c.waiting > 0 ? ask('close') : close())}
              >
                <X className="h-4 w-4" aria-hidden /> Close
              </button>
            )}
          </span>
        )}
      >
        {/* The same bar as Data health's meters, drawn here: importing that component would tie this lazy page to Analytics' code. */}
        <div role="progressbar" aria-label="Fix all progress" aria-valuemin={0} aria-valuemax={c.total} aria-valuenow={c.done} className={`relative h-2 w-full overflow-hidden rounded-full ${TRACK}`}>
          {c.done > 0 && <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--tg-accent)]" style={{ width: `max(3px, ${Math.min(100, (c.done / Math.max(1, c.total)) * 100)}%)` }} />}
        </div>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[13px]">
          <b className="font-semibold tabular-nums">{c.done} / {c.total}</b>
          <span className="text-[12px] tg-muted">{FILTER_LABEL[queue.filter]}{queue.system ? ` · ${platformInfo(queue.system).name}` : ''}</span>
        </p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px]">
          {stat('Saved', c.saved, 'text-[var(--tg-green)]')}
          {stat('To pick', c.waiting)}
          {stat('No match', c.noMatch)}
          {stat('Failed', c.failed, c.failed ? 'text-[var(--tg-red)]' : '')}
          {c.skipped > 0 && stat('Skipped', c.skipped)}
          {c.unconfirmed > 0 && stat('Not confirmed', c.unconfirmed)}
        </p>
        <p role="status" aria-live="polite" className={`mt-2 text-[12.5px] leading-snug ${!working && (queue.reason === 'error' || queue.reason === 'refused' || queue.reason === 'allowance' || queue.reason === 'storage') ? 'font-semibold text-[var(--tg-red)]' : 'tg-muted'}`}>
          {working ?? why}
          {working && !running ? ' Then it pauses.' : ''}
          {!working && queue.reason === 'allowance' && queue.message
            ? <span className="block font-normal tg-muted">{queue.message}</span>
            : queue.remainingToday != null && queue.reason !== 'allowance'
              ? <span className="block font-normal tg-muted">{queue.remainingToday} ScreenScraper requests left today</span>
              : null}
        </p>
        {(c.undoable > 0 || c.failed > 0 || c.unconfirmed > 0) && (
          <div className="mt-1 flex flex-wrap gap-x-4">
            {c.undoable > 0 && (
              <button type="button" onClick={() => ask('undo')} disabled={undo.isPending || inFlight || running} title={`Undo run — put back the ${plural(c.undoable, 'game')} this run saved`} className={LINK}>
                <Undo2 className="h-4 w-4" aria-hidden /> Undo run ({c.undoable})
              </button>
            )}
            {c.unconfirmed > 0 && (
              <button type="button" onClick={recheck} disabled={inFlight || manualBusy} title={`Check again — the save of ${plural(c.unconfirmed, 'game')} was cut off and the library does not show it: look ${c.unconfirmed === 1 ? 'it' : 'them'} up afresh`} className={LINK}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Check again · {c.unconfirmed}
              </button>
            )}
            {c.failed > 0 && (
              <button type="button" onClick={retry} disabled={inFlight || manualBusy} title={`Retry failed — look the ${plural(c.failed, 'failed game')} up again`} className={LINK}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Retry failed · {c.failed}
              </button>
            )}
          </div>
        )}
      </TgScrapeCard>

      {queue.picks.length > 0 && (
        <section aria-label="Needs your pick" className="flex flex-col gap-2">
          <h2 className="tg-section-label px-1">Needs your pick · {waiting.length}</h2>
          <ul className="flex flex-col gap-2">
            {shown.map(p => (
              <PickRow
                key={p.game_id} pick={p} game={byId.get(p.game_id) ?? null} disabled={manualBusy} held={isHeld(queue)}
                onAccept={() => accept(p.game_id)} onReject={() => reject(p.game_id)} onOthers={() => onOpenGame(p.game_id)}
              />
            ))}
          </ul>
          {queue.picks.length > shown.length && <p className="px-1 text-[12px] tg-muted">Showing {shown.length} of {queue.picks.length} — the next ones follow as you answer.</p>}
        </section>
      )}

      {queue.failed.length > 0 && (
        <Fold title={`Failed · ${queue.failed.length}`} open={failedOpen} onToggle={() => setFailedOpen(o => !o)}>
          {queue.failed.slice(0, ROWS_SHOWN).map(f => (
            <Row key={f.id} title={title(f.id)} note={`${f.step === 'find' ? 'Lookup' : 'Save'}: ${f.reason}${f.unknown ? ' — not sent again by itself' : ''}`} tone="bad" onOpen={byId.has(f.id) ? () => onOpenGame(f.id) : undefined} />
          ))}
          {queue.failed.length > ROWS_SHOWN && <More n={queue.failed.length - ROWS_SHOWN} />}
        </Fold>
      )}

      {queue.misses.length > 0 && (
        <Fold title={`No match · ${queue.misses.length}`} open={missesOpen} onToggle={() => setMissesOpen(o => !o)}>
          {queue.misses.slice(0, ROWS_SHOWN).map(m => (
            <Row key={m.id} title={title(m.id)} note={m.why === 'unmatchable' && m.reason ? `${MISS_LABEL[m.why]}: ${m.reason}` : MISS_LABEL[m.why]} onOpen={byId.has(m.id) ? () => onOpenGame(m.id) : undefined} />
          ))}
          {queue.misses.length > ROWS_SHOWN && <More n={queue.misses.length - ROWS_SHOWN} />}
        </Fold>
      )}

      <TgConfirmDialog
        open={confirm === 'undo'}
        title={`Undo this run of ${plural(c.undoable, 'game')}?`}
        message="Fields go back to what they were before the save (anything you changed since is kept) and its copies are deleted."
        confirmLabel="Undo"
        onConfirm={() => undo.mutate({ runId: queue.runId, gameIds: queue.savedIds, chunk: UNDO_CHUNK }, {
          // Exactly the games the server reverted leave the run's saved count.
          onSuccess: r => useScrapeQueueStore.getState().update(q => (q && q.runId === queue.runId ? afterUndo(q, r.reverted_ids ?? []) : q)),
        })}
        onClose={() => setConfirm(null)}
      />
      <TgConfirmDialog
        open={confirm === 'close'}
        title="End this Fix all run?"
        message={`${c.left > 0 ? `${plural(c.left, 'game')} ${c.left === 1 ? 'is' : 'are'} not finished` : 'Every game was looked up'}${c.waiting > 0 ? `, and ${plural(c.waiting, 'pick')} ${c.waiting === 1 ? 'waits' : 'wait'} for you` : ''}. What was saved stays — its Undo is under ⋯ → Scrape one → Recent saves.`}
        confirmLabel="End run"
        onConfirm={close}
        onClose={() => setConfirm(null)}
      />
    </>
  )
}

function PickRow({ pick, game, disabled, held, onAccept, onReject, onOthers }: {
  pick: QueuePick; game: TgGame | null; disabled: boolean
  /** ScreenScraper refuses: an accepted pick is saved on Resume. */
  held: boolean
  onAccept: () => void; onReject: () => void; onOthers: () => void
}) {
  const { candidate, entry } = pickCoverRef(pick)
  const name = game?.title ?? 'this game'
  const what = [pick.title, pick.system_name, pick.year].filter(Boolean).join(', ')
  return (
    <li className="tg-panel flex flex-wrap items-center justify-end gap-x-3 gap-y-2 p-2">
      <span className="flex min-w-[15rem] flex-1 items-center gap-3">
        <span className="relative h-[52px] w-[38px] shrink-0">{game && <TgCover game={game} mode="natural" align="center" />}</span>
        <span className="min-w-0 flex-1">
          <Truncate className="text-[13px] font-semibold">{name}</Truncate>
          <span className="mt-0.5 flex min-w-0 items-start gap-2">
            <TgSsMedia candidate={candidate} entry={entry} width={120} alt={`${pick.title} cover`} className="mt-0.5 h-[34px] w-[25px] shrink-0 overflow-hidden rounded" />
            <span className="min-w-0">
              <Truncate lines={2} className="text-[12px] leading-snug">{`→ ${pick.title}`}</Truncate>
              <span className="mt-0.5 flex flex-wrap gap-1">
                {pick.system_name && <TgChip tone={pick.system != null && pick.candidate_system === pick.system ? 'good' : 'neutral'}>{pick.system_name}</TgChip>}
                {pick.year ? <TgChip>{String(pick.year)}</TgChip> : null}
                <TgBasisBadges basis={pick.matched_by} /><TgFlagChips flags={pick.replaces ? [...pick.flags, 'replaces its match'] : pick.flags} />
              </span>
            </span>
          </span>
        </span>
      </span>
      {pick.accepted ? (
        <span className="px-2 text-[12px] font-semibold tg-muted">{held ? 'Accepted — saved on Resume' : 'Saving…'}</span>
      ) : (
        <span className="flex shrink-0 gap-1.5">
          <button type="button" onClick={onAccept} disabled={disabled} title={`Accept — save ${what} to ${name}${pick.replaces ? ', in place of the entry it is matched to now' : ''}`} aria-label={`Accept: save ${what} to ${name}`} className={SMALL}>
            <Check className="h-4 w-4 text-[var(--tg-green)]" aria-hidden /> Accept
          </button>
          <button type="button" onClick={onOthers} disabled={!game} title={`Others — see the other ScreenScraper results for ${name} (pauses the run)`} aria-label={`Others: see the other ScreenScraper results for ${name}`} className={SMALL}>
            Others
          </button>
          <button type="button" onClick={onReject} title={`None of these — leave ${name} as it is and don’t ask again`} aria-label={`None of these for ${name}`} className={SMALL}>
            <X className="h-4 w-4" aria-hidden /> None
          </button>
        </span>
      )}
    </li>
  )
}

function Fold({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="tg-panel">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 text-left">
        <span className="tg-section-label">{title}</span>
        <ChevronDown className={`h-4 w-4 tg-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && <ul className="flex flex-col divide-y divide-[var(--tg-border)] border-t border-[var(--tg-border)]">{children}</ul>}
    </section>
  )
}

function Row({ title, note, tone, onOpen }: { title: string; note: string; tone?: 'bad'; onOpen?: () => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <div className="min-w-0 flex-1">
        <Truncate as="p" className="text-[13px] font-medium">{title}</Truncate>
        <Truncate as="p" lines={2} className={`text-[11.5px] leading-snug ${tone === 'bad' ? 'text-[var(--tg-red)]' : 'tg-muted'}`}>{note}</Truncate>
      </div>
      {onOpen && <button type="button" onClick={onOpen} title={`Open ${title} — scrape it by hand`} className={SMALL}>Open</button>}
    </li>
  )
}

const More = ({ n }: { n: number }) => <li className="px-4 py-2 text-[12px] tg-muted">…and {n} more.</li>
