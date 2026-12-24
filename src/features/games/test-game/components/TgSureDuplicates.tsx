import { useEffect, useMemo, useState } from 'react'
import { GitMerge } from 'lucide-react'
import { Truncate } from '../../../../shared/ui/Truncate'
import { useMergeAllGames, useMergeCopies, useMergeJournal, type MergePair } from '../../hooks/useMergeGames'
import type { MergeCopy } from '../../api/gameMerge'
import { platformInfo, type TgGame } from '../testGameModel'
import { runSummary } from '../tgMergeUndo'
import { useDupChoices } from '../tgDupChoices'
import { OWN_LOSS_KINDS, hasOdinFile, planGroup, type GroupPlan, type SureGroup } from '../tgSureDuplicates'
import { TgConfirmDialog } from './TgConfirmDialog'
import { TgCover } from './TgCover'
import { sureMeta } from './tgMergeFormat'
import { TgMergeReason } from './TgMergeReason'

const SMALL_BTN = 'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold [@media(hover:hover)]:hover:bg-[var(--tg-hover)] [@media(pointer:coarse)]:min-h-[44px]'

function Copy({ game, copy, kept, canFlip, onOpen, onKeep }: {
  game: TgGame; copy: MergeCopy | undefined; kept: boolean; canFlip: boolean; onOpen: () => void; onKeep: () => void
}) {
  // The full row once it is read; the list row until then (the list leaves the long texts out, not these facts).
  const shown = copy ? ({ ...game, ...copy } as TgGame) : game
  return (
    <li className="flex items-center gap-1 pr-2">
      <button type="button" onClick={onOpen} className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 px-3 py-1.5 text-left [@media(hover:hover)]:hover:bg-[var(--tg-hover)]">
        <span className="block h-11 w-8 shrink-0 overflow-hidden rounded"><TgCover game={game} mode="contain" /></span>
        <span className="min-w-0 flex-1">
          <Truncate className="text-[14px] font-medium text-[var(--tg-text)]">{game.title}</Truncate>
          <Truncate className="text-[12.5px] text-[var(--tg-muted)]">{sureMeta(shown, !!copy && hasOdinFile(copy))}</Truncate>
        </span>
      </button>
      {kept
        ? <span className="shrink-0 rounded-full bg-[var(--tg-accent)] px-2.5 py-1 text-[12px] font-semibold text-[var(--tg-on-accent)]">Kept</span>
        : canFlip && (
          <button type="button" onClick={onKeep} title={`Keep "${game.title}" instead`} aria-label={`Keep "${game.title}" instead`} className={`${SMALL_BTN} border border-[var(--tg-border)] text-[var(--tg-text-2)]`}>
            Keep
          </button>
        )}
    </li>
  )
}

function Row({ group, copies, plan, out, onOpenDetail, onKeep, onToggle, busy }: {
  group: SureGroup<TgGame>; copies: Map<string, MergeCopy>; plan: GroupPlan | null; out: boolean
  onOpenDetail: (id: string) => void; onKeep: (id: string) => void; onToggle: () => void; busy: boolean
}) {
  const losses = plan?.steps.flatMap(s => s.losses) ?? []
  const name = platformInfo(group.games[0].platformKey).name
  return (
    <li className={`rounded-xl border border-[var(--tg-border)] bg-[var(--tg-panel)] ${out ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2 border-b border-[var(--tg-border)] py-1 pl-3 pr-1">
        <Truncate className="min-w-0 flex-1 text-[12.5px] font-semibold tg-muted">{`${name} · ${group.games.length} copies`}</Truncate>
        <button
          type="button" onClick={onToggle} disabled={busy}
          title={out ? 'Put this game back into Merge all' : 'Take this game out of Merge all'}
          aria-label={out ? `Put "${group.games[0].title}" back into Merge all` : `Take "${group.games[0].title}" out of Merge all`}
          className={`${SMALL_BTN} text-[var(--tg-accent)] disabled:opacity-50`}
        >
          {out ? 'Put back' : 'Take out'}
        </button>
      </div>
      <ul>
        {group.games.map(g => (
          <Copy
            key={g.id} game={g} copy={copies.get(g.id)} kept={plan?.keepId === g.id} canFlip={!!plan && !out && !busy}
            onOpen={() => onOpenDetail(g.id)} onKeep={() => onKeep(g.id)}
          />
        ))}
      </ul>
      <TgMergeReason reason={plan?.reason ?? null} losses={losses} className="border-t border-[var(--tg-border)] px-3 py-2" />
    </li>
  )
}

/**
 * The sure duplicates — the same game twice on one platform — in one list (owner, 23.12.2026: "List, then one
 * button"). Each row says which copy is kept and why (tgSureDuplicates: the owner's rule of 24.12.2026) and what the
 * merge would drop; the owner can keep the other copy or take the row out, then one Merge all. Nothing is written
 * to the library before that button's question is answered; Keep and Take out are remembered on this device until
 * the group is merged or is no longer a duplicate (tgDupChoices).
 */
export function TgSureDuplicates({ groups, onOpenDetail }: { groups: SureGroup<TgGame>[]; onOpenDetail: (id: string) => void }) {
  const ids = useMemo(() => groups.flatMap(g => g.games.map(x => x.id)), [groups])
  const copies = useMergeCopies(ids)
  const run = useMergeAllGames()
  const choices = useDupChoices(s => s.choices)
  const choose = useDupChoices(s => s.choose)
  const keepOnly = useDupChoices(s => s.keepOnly)
  const [confirm, setConfirm] = useState(false)
  // A choice lives as long as its group: merged, or no longer a duplicate, and it is forgotten. (The list is only
  // drawn from a loaded library, so an empty list here means there are none.)
  const groupKeys = useMemo(() => groups.map(g => g.key), [groups])
  useEffect(() => { keepOnly(groupKeys) }, [keepOnly, groupKeys])

  const byId = useMemo(() => new Map((copies.data ?? []).map(c => [c.id, c])), [copies.data])
  const plans = useMemo(() => new Map(groups.map(g => {
    const whole = g.games.map(x => byId.get(x.id)).filter((c): c is MergeCopy => !!c)
    return [g.key, whole.length === g.games.length ? planGroup(whole, choices[g.key]?.keep) : null] as const
  })), [groups, byId, choices])

  const steps = groups.filter(g => !choices[g.key]?.out).flatMap(g => plans.get(g.key)?.steps ?? [])
  const pairs: MergePair[] = steps.map(s => ({ keepId: s.keepId, dropId: s.dropId, title: s.dropTitle }))
  const dropping = steps.filter(s => s.losses.some(l => l.own)).length
  const busy = run.busy
  const n = pairs.length
  const often = groups.some(g => g.games.length > 2) ? 'more than once' : 'twice'
  // The run's result stays until one of its merges is undone: then the journal (read again after the run) no longer
  // has it, and "5 merged" would no longer be true.
  const journal = useMergeJournal()
  const finished = !busy ? run.last : null
  const undoneSince = !!finished && !!journal.data && journal.dataUpdatedAt > finished.finishedAt
    && finished.outcomes.some(o => o.journalId && !journal.data.some(r => r.id === o.journalId))
  const done = finished && !undoneSince ? runSummary(finished.outcomes) : null

  if (groups.length === 0 && !done) return null
  return (
    <section aria-label="Sure duplicates" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {groups.length > 0 && (
          <p className="min-w-[14rem] flex-1 text-[13.5px] leading-snug text-[var(--tg-text-2)]">
            {`${groups.length} game${groups.length === 1 ? ' is' : 's are'} in your library ${often} on one platform. Each merge keeps the copy marked Kept.`}
          </p>
        )}
        {/* No button with nothing to merge (every row taken out, or a run just merged the rest). */}
        {groups.length > 0 && (n > 0 || copies.isPending || busy) && (
          <button
            type="button" disabled={n === 0 || busy || copies.isPending} onClick={() => setConfirm(true)}
            title={n > 0 ? `Merge all ${n} duplicate${n === 1 ? '' : 's'} into the copies marked Kept` : 'Merge all duplicates into the copies marked Kept'}
            aria-label={n > 0 ? `Merge all ${n} duplicate${n === 1 ? '' : 's'} into the copies marked Kept` : 'Merge all duplicates into the copies marked Kept'}
            className="tg-btn tg-btn-primary shrink-0 disabled:opacity-50"
          >
            <GitMerge aria-hidden className="h-4 w-4" /> {n > 0 ? `Merge all (${n})` : 'Merge all'}
          </button>
        )}
      </div>
      {copies.isError && (
        <p role="alert" className="text-[13px] text-[var(--tg-text)]">
          The copies could not be read, so nothing can be merged yet.{' '}
          <button type="button" onClick={() => void copies.refetch()} className="font-semibold text-[var(--tg-accent)] underline">Try again</button>
        </p>
      )}
      {busy && run.progress && (
        <div role="status" className="flex flex-col gap-1 text-[13px] text-[var(--tg-text)]">
          <span>{`Merging ${Math.min(run.progress.done + 1, run.progress.total)} of ${run.progress.total}…`}</span>
          <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-[var(--tg-panel-2)]">
            <span className="block h-full rounded-full bg-[var(--tg-accent)]" style={{ width: `${(run.progress.done / Math.max(run.progress.total, 1)) * 100}%` }} />
          </span>
        </div>
      )}
      {done && (
        <p role="status" className={`rounded-lg border-l-[3px] border-y border-r bg-[var(--tg-panel-2)] px-3 py-2 text-[13px] leading-snug text-[var(--tg-text)] ${done.ok ? 'border-[var(--tg-green)]' : 'border-[var(--tg-star)]'}`}>
          {done.text}
        </p>
      )}
      {groups.length > 0 && (
        <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2">
          {groups.map(g => (
            <Row
              key={g.key} group={g} copies={byId} plan={plans.get(g.key) ?? null} out={!!choices[g.key]?.out} busy={busy} onOpenDetail={onOpenDetail}
              onKeep={id => choose(g.key, { keep: id })}
              onToggle={() => choose(g.key, { out: !choices[g.key]?.out })}
            />
          ))}
        </ul>
      )}
      <TgConfirmDialog
        open={confirm}
        title={`Merge ${n} duplicate${n === 1 ? '' : 's'}?`}
        message={[
          `${n === 1 ? '1 copy is' : `${n} copies are`} merged into the copy marked Kept and removed.`,
          dropping > 0 ? `${dropping} of them drop${dropping === 1 ? 's' : ''} ${OWN_LOSS_KINDS} of the removed copy (marked in the list).` : null,
          'Undo brings each one back: for 30 days, while the kept game stays as the merge left it.',
        ].filter(Boolean).join('\n')}
        confirmLabel="Merge all"
        onClose={() => setConfirm(false)}
        onConfirm={() => run.start(pairs)}
      />
    </section>
  )
}
