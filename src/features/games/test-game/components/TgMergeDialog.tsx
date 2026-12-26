import { useMemo, useState } from 'react'
import { AlertTriangle, Ban, Info } from 'lucide-react'
import { ModalShell } from '../../../../shared/modals/ModalShell'
import { ConfirmDialog } from '../../../../shared/components/ConfirmDialog'
import { FailedRead } from '../../../../shared/components/FailedRead'
import { Button, FormFooter, Skeleton, SkeletonText, Truncate, cx } from '../../../../shared/ui'
import type { Tone } from '../../../../shared/ui/Tone'
import { useSetPlayStatus } from '../../hooks/useGames'
import { useMergeCopies, useMergeGames } from '../../hooks/useMergeGames'
import { playSeconds, type TgGame } from '../testGameModel'
import { planMerge, type MergeNote } from '../tgMergeModel'
import { pickKeeper, planGroup } from '../tgSureDuplicates'
import { GameThumb } from './GameThumb'
import { LIBRARY_LABEL, compareRows, dupMeta, mergedGame, type MergeCopy } from './tgMergeFormat'
import { TgMergeReason } from './TgMergeReason'

interface Props {
  /** The duplicate group being compared; null closes the popup. */
  games: TgGame[] | null
  onClose: () => void
}

/**
 * Starting choice. Retro copies: the owner's rule (tgSureDuplicates.pickKeeper — the Odin's file, else more data),
 * the same copy the Duplicates list keeps. A Steam or PlayStation copy can't be merged anyway: retro first, then the
 * most play time.
 */
function defaultPair(games: MergeCopy[]): [string, string] {
  const ranked = [...games].sort((a, b) =>
    Number(b.library === 'retro') - Number(a.library === 'retro') || (playSeconds(b) ?? 0) - (playSeconds(a) ?? 0))
  const retro = games.filter(g => g.library === 'retro')
  if (retro.length < 2) return [ranked[0].id, ranked[1].id]
  const keep = pickKeeper(retro).keepId
  // The first copy that may go into it: two the Odin sent never do.
  const others = ranked.filter(g => g.id !== keep), kept = games.find(g => g.id === keep)!
  return [keep, (others.find(g => !planMerge(kept, g).blocked) ?? others[0]).id]
}

const NOTE_ICON = { block: Ban, warn: AlertTriangle, info: Info }
const NOTE_TONE: Record<MergeNote['level'], Tone> = { block: 'danger', warn: 'warn', info: 'neutral' }

function Choice({ game, role, onKeep, onMerge, canMergeIn }: {
  game: TgGame; role: 'keep' | 'drop' | null; onKeep: () => void; onMerge: () => void; canMergeIn: boolean
}) {
  return (
    <div className={cx('flex items-center gap-3 rounded-row border p-2.5', role === 'keep' ? 'border-accent-500 bg-accent-50' : 'border-line')}>
      <GameThumb game={game} fit="contain" className="h-20 w-[60px]" />
      <span className="min-w-0 flex-1">
        <Truncate lines={2} className="text-body font-semibold text-fg">{game.title}</Truncate>
        <Truncate lines={2} className="text-meta text-fg-muted">{dupMeta(game)}</Truncate>
      </span>
      <span className="flex shrink-0 flex-col gap-1 sm:flex-row">
        <button type="button" data-tone="accent" aria-pressed={role === 'keep'} onClick={onKeep} className="stage-option justify-center">Keep</button>
        {canMergeIn && <button type="button" data-tone="accent" aria-pressed={role === 'drop'} onClick={onMerge} className="stage-option justify-center whitespace-nowrap">Merge in</button>}
      </span>
    </div>
  )
}

/**
 * Compare & merge: the duplicate copies side by side, the owner picks the one
 * to keep, and the popup shows the result BEFORE anything is written (the
 * same rules the database applies — tgMergeModel / migration 131). Steam and
 * PlayStation copies can't be merged (their sync would add the copy back);
 * the popup offers hiding instead.
 */
export function TgMergeDialog({ games: listed, onClose }: Props) {
  // The copies are read whole, by id: the library's list rows leave the long texts out, and the preview below shows
  // them. Each list row keeps what the page derived (its platform, hidden) and takes every stored column from its copy.
  const ids = useMemo(() => (listed && listed.length >= 2 ? listed.map(g => g.id) : []), [listed])
  const copies = useMergeCopies(ids, ids.length > 0)
  const games = useMemo(() => {
    if (!listed || !copies.data) return null
    const whole = new Map(copies.data.map(c => [c.id, c]))
    return listed.every(g => whole.has(g.id)) ? listed.map(g => ({ ...g, ...whole.get(g.id) }) as MergeCopy) : null
  }, [listed, copies.data])
  const asked = listed != null && listed.length >= 2
  const open = games != null && games.length >= 2
  const groupKey = games?.map(g => g.id).join('|') ?? ''
  const [pair, setPair] = useState<{ key: string; keep: string; drop: string } | null>(null)
  const current = pair && pair.key === groupKey && games?.some(g => g.id === pair.keep) && games.some(g => g.id === pair.drop)
    ? pair
    : open ? (() => { const [keep, drop] = defaultPair(games); return { key: groupKey, keep, drop } })() : null
  const keep = games?.find(g => g.id === current?.keep) ?? null
  const drop = games?.find(g => g.id === current?.drop) ?? null
  const [confirm, setConfirm] = useState(false)
  const merge = useMergeGames()
  const hide = useSetPlayStatus()

  const plan = useMemo(() => (keep && drop ? planMerge(keep, drop) : null), [keep, drop])
  const rows = useMemo(() => (keep && drop && plan ? compareRows(keep, drop, mergedGame(keep, drop, plan.merged)) : []), [keep, drop, plan])
  // Why this copy is kept and what the merge drops, in the Duplicates list's own words (one model for both).
  const why = useMemo(() => (keep && drop && plan && !plan.blocked ? planGroup([keep, drop], keep.id) : null), [keep, drop, plan])

  function pickKeep(id: string) {
    if (!current) return
    const nextDrop = id === current.drop ? current.keep : current.drop
    setPair({ key: groupKey, keep: id, drop: nextDrop })
  }
  function pickDrop(id: string) {
    if (current && id !== current.keep) setPair({ key: groupKey, keep: current.keep, drop: id })
  }

  const busy = merge.isPending || hide.isPending
  const footer = plan && keep && drop && (
    <FormFooter onCancel={onClose} busy={busy}>
      {plan.offerHide && drop.play_status !== 'hidden' && (
        <Button title={`Hide the ${LIBRARY_LABEL[drop.library] ?? drop.library} copy`} disabled={busy} onClick={() => hide.mutate({ id: drop.id, status: 'hidden' }, { onSuccess: onClose })}>Hide copy</Button>
      )}
      <Button variant="primary" disabled={!!plan.blocked || busy} loading={merge.isPending} onClick={() => setConfirm(true)}>Merge</Button>
    </FormFooter>
  )

  return (
    <ModalShell
      open={asked}
      onClose={onClose}
      title="Compare & merge"
      subtitle={keep?.title}
      size="xl"
      mobile="fullscreen"
      dismissible={!busy}
      footer={footer || undefined}
      panelClassName="sm:!max-w-[min(64rem,calc(100vw-2rem))]"
    >
      {asked && !open && (copies.isError
        ? <FailedRead what="the copies" onRetry={() => { void copies.refetch() }} retrying={copies.isFetching} />
        : (
          <div role="status" aria-label="Reading the copies" className="flex flex-col gap-2">
            {[0, 1].map(i => <Skeleton key={i} rounded="rounded-row" className="h-[6.5rem] w-full" />)}
            <SkeletonText lines={6} className="mt-2" />
          </div>
        ))}
      {plan && keep && drop && (
        <div className="@container flex flex-col gap-4">
          <section aria-label="Which copy to keep" className="flex flex-col gap-2">
            <p className="text-body text-fg-2">
              Pick the copy to keep. The other one is merged into it and removed; its title never replaces the kept one.
            </p>
            <div className="grid grid-cols-1 gap-2 @[44rem]:grid-cols-2">
              {games!.map(g => (
                <Choice
                  key={g.id} game={g}
                  role={g.id === keep.id ? 'keep' : g.id === drop.id ? 'drop' : null}
                  canMergeIn={games!.length > 2 && g.id !== keep.id}
                  onKeep={() => pickKeep(g.id)} onMerge={() => pickDrop(g.id)}
                />
              ))}
            </div>
          </section>

          {why && <TgMergeReason reason={why.reason} losses={why.steps[0]?.losses ?? []} className="rounded-row border border-line bg-surface-2 px-3 py-2" />}

          {plan.notes.length > 0 && (
            <ul aria-label="Checks" className="flex flex-col gap-1.5">
              {plan.notes.map(n => {
                const Icon = NOTE_ICON[n.level]
                return (
                  <li key={n.text} data-tone={NOTE_TONE[n.level]} className="tone-soft flex gap-2 rounded-row px-3 py-2 text-body text-fg">
                    <Icon aria-hidden className="tone-text mt-0.5 h-4 w-4 shrink-0" />
                    <span>{n.text}</span>
                  </li>
                )
              })}
            </ul>
          )}

          <section aria-label="Result" className="flex flex-col">
            <div className="hidden grid-cols-[8.5rem_repeat(3,minmax(0,1fr))] gap-x-3 border-b border-line pb-1.5 text-micro font-semibold uppercase tracking-wide text-fg-muted @[40rem]:grid">
              <span>Field</span><span>Kept</span><span>Merged in</span><span>Result</span>
            </div>
            <dl>
              {rows.map(r => (
                <div key={r.label} className="grid grid-cols-3 gap-x-3 border-b border-line py-1.5 text-body @[40rem]:grid-cols-[8.5rem_repeat(3,minmax(0,1fr))]">
                  <dt className="col-span-3 text-meta font-semibold text-fg-muted @[40rem]:col-span-1 @[40rem]:text-body @[40rem]:font-normal">{r.label}</dt>
                  <dd className="min-w-0 break-words text-fg-2"><span className="text-fg-muted @[40rem]:hidden">Kept: </span>{r.keep}</dd>
                  <dd className="min-w-0 break-words text-fg-2"><span className="text-fg-muted @[40rem]:hidden">In: </span>{r.drop}</dd>
                  <dd className={cx('min-w-0 break-words', r.changed ? 'font-semibold text-success' : 'text-fg')}>
                    <span className="font-normal text-fg-muted @[40rem]:hidden">→ </span>{r.result}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-meta text-fg-muted">Changed values are highlighted. Nothing is written until you press Merge.</p>
          </section>
        </div>
      )}
      <ConfirmDialog
        open={confirm} destructive={false}
        title="Merge these games?"
        message={keep && drop ? `“${drop.title}” (${dupMeta(drop)}) is merged into “${keep.title}” and removed. Undo brings it back: for 30 days, while the kept game stays as the merge left it.` : undefined}
        confirmLabel="Merge"
        onClose={() => setConfirm(false)}
        onConfirm={() => { if (keep && drop) merge.mutate({ keepId: keep.id, dropId: drop.id, dropTitle: drop.title }, { onSuccess: onClose }) }}
      />
    </ModalShell>
  )
}
