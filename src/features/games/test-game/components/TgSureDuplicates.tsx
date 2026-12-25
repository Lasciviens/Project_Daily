import { useEffect, useMemo, useState } from 'react'
import { GitMerge } from 'lucide-react'
import { Button, TonePill, Truncate, cx } from '../../../../shared/ui'
import type { MergeCopy } from '../../api/gameMerge'
import { platformInfo, type TgGame } from '../testGameModel'
import { useDupChoices } from '../tgDupChoices'
import { hasOdinFile, type GroupPlan, type SureGroup } from '../tgSureDuplicates'
import { useSureMerge } from '../useSureMerge'
import { GameThumb } from './GameThumb'
import { MergeAllQuestion, MergeAllState } from './MergeAll'
import { sureMeta } from './tgMergeFormat'
import { TgMergeReason } from './TgMergeReason'

function Copy({ game, copy, kept, stays, canFlip, onOpen, onKeep }: {
  game: TgGame; copy: MergeCopy | undefined; kept: boolean; stays: boolean; canFlip: boolean; onOpen: () => void; onKeep: () => void
}) {
  // The full row once it is read; the list row until then (the list leaves the long texts out, not these facts).
  const shown = copy ? ({ ...game, ...copy } as TgGame) : game
  return (
    <li className="flex items-center gap-1 pr-2">
      <button type="button" onClick={onOpen} className="row row-interactive min-w-0 flex-1 py-1.5 text-left">
        <GameThumb game={game} fit="contain" className="h-16 w-12" />
        <span className="min-w-0 flex-1">
          <Truncate className="text-body font-medium text-fg">{game.title}</Truncate>
          <Truncate lines={2} className="text-meta text-fg-muted">{sureMeta(shown, !!copy && hasOdinFile(copy))}</Truncate>
        </span>
      </button>
      {kept
        ? <TonePill tone="success" className="mx-1.5 shrink-0">Kept</TonePill>
        : <>
            {stays && <TonePill tone="neutral" className="mx-1.5 shrink-0">Stays</TonePill>}
            {canFlip && <Button size="sm" className="shrink-0" onClick={onKeep} title={`Keep "${game.title}" instead`} aria-label={`Keep "${game.title}" instead`}>Keep</Button>}
          </>}
    </li>
  )
}

function Row({ group, copies, plan, out, onOpenDetail, onKeep, onToggle, onMerge, busy }: {
  group: SureGroup<TgGame>; copies: Map<string, MergeCopy>; plan: GroupPlan | null; out: boolean
  onOpenDetail: (id: string) => void; onKeep: (id: string) => void; onToggle: () => void; onMerge: () => void; busy: boolean
}) {
  const losses = plan?.steps.flatMap(s => s.losses) ?? []
  const title = group.games[0].title
  return (
    <li className={cx('card flex flex-col', out && 'opacity-60')}>
      <div className="flex items-center gap-2 border-b border-line py-1 pl-3 pr-1">
        <Truncate className="min-w-0 flex-1 text-meta font-semibold text-fg-muted">{`${platformInfo(group.games[0].platformKey).name} · ${group.games.length} copies`}</Truncate>
        <Button
          size="sm" variant="ghost" onClick={onToggle} disabled={busy}
          title={out ? 'Put back this game into Merge all' : 'Take out this game of Merge all'} aria-label={out ? `Put back "${title}" into Merge all` : `Take out "${title}" of Merge all`}
        >
          {out ? 'Put back' : 'Take out'}
        </Button>
      </div>
      <ul className="py-1">
        {group.games.map(g => (
          <Copy
            key={g.id} game={g} copy={copies.get(g.id)} kept={plan?.keepId === g.id} stays={!!plan?.stays.includes(g.id)} canFlip={!!plan && !out && !busy}
            onOpen={() => onOpenDetail(g.id)} onKeep={() => onKeep(g.id)}
          />
        ))}
      </ul>
      <div className="mt-auto flex items-center gap-2 border-t border-line py-1.5 pl-3 pr-1.5">
        <TgMergeReason reason={plan?.reason ?? null} losses={losses} className="min-w-0 flex-1" />
        {!out && !!plan?.steps.length && (
          <Button size="sm" variant="ghost" icon={<GitMerge />} className="shrink-0" disabled={busy} onClick={onMerge} title="Merge only this game" aria-label={`Merge only "${title}"`}>Merge</Button>
        )}
      </div>
    </li>
  )
}

/**
 * The sure duplicates — the same game twice on one platform — in one list (owner, 23.12.2026: "List, then one
 * button"). Each row says which copy is kept and why (tgSureDuplicates: the owner's rule of 24.12.2026) and what the
 * merge would drop; the owner can keep the other copy or take the row out, then one Merge all — or a row's own Merge, for that game alone. Nothing is written
 * to the library before that button's question is answered; Keep and Take out are remembered on this device until
 * the group is merged or is no longer a duplicate (tgDupChoices).
 */
export function TgSureDuplicates({ groups, onOpenDetail }: { groups: SureGroup<TgGame>[]; onOpenDetail: (id: string) => void }) {
  const merge = useSureMerge(groups, true)
  const { byId, plans, choices, pairs, busy, copies, done } = merge
  const choose = useDupChoices(s => s.choose)
  const keepOnly = useDupChoices(s => s.keepOnly)
  // What the question is about: every group, or the one row whose Merge was pressed.
  const [row, setRow] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const ask = (key: string | null) => { setRow(key); setConfirm(true) }
  // A choice lives as long as its group: merged, or no longer a duplicate, and it is forgotten. (The list is only
  // drawn from a loaded library, so an empty list here means there are none.)
  const groupKeys = useMemo(() => groups.map(g => g.key), [groups])
  useEffect(() => { keepOnly(groupKeys) }, [keepOnly, groupKeys])

  const n = pairs.length
  const often = groups.some(g => g.games.length > 2) ? 'more than once' : 'twice'
  const says = n > 0 ? `Merge all ${n} duplicate${n === 1 ? '' : 's'} into the copies marked Kept` : 'Merge all duplicates into the copies marked Kept'

  if (groups.length === 0 && !done) return null
  return (
    <section aria-label="Sure duplicates" className="flex flex-col gap-3">
      <div className="card flex flex-col gap-3 p-3 sm:p-4">
        {groups.length > 0 && (
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-body text-fg-2">
              {`${groups.length} game${groups.length === 1 ? ' is' : 's are'} in your library ${often} on one platform. Each merge keeps the copy marked Kept.`}
            </p>
            {/* No button with nothing to merge (every row taken out, or a run just merged the rest). */}
            {(n > 0 || copies.isPending || busy) && (
              <Button variant="primary" icon={<GitMerge />} className="shrink-0" disabled={n === 0 || busy || copies.isPending} onClick={() => ask(null)} title={says} aria-label={says}>
                Merge all{n > 0 && ` · ${n}`}
              </Button>
            )}
          </div>
        )}
        <MergeAllState merge={merge} />
      </div>
      {groups.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 @[48rem]/page:grid-cols-2 @[90rem]/page:grid-cols-3">
          {groups.map(g => (
            <Row
              key={g.key} group={g} copies={byId} plan={plans.get(g.key) ?? null} out={!!choices[g.key]?.out} busy={busy} onOpenDetail={onOpenDetail}
              onKeep={id => choose(g.key, { keep: id })}
              onToggle={() => choose(g.key, { out: !choices[g.key]?.out })} onMerge={() => ask(g.key)}
            />
          ))}
        </ul>
      )}
      <MergeAllQuestion merge={row ? merge.one(row) : merge} game={row ? groups.find(g => g.key === row)?.games[0].title : undefined} open={confirm} onClose={() => setConfirm(false)} />
    </section>
  )
}
