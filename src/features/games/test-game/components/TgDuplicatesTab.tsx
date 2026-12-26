import { useMemo, useState } from 'react'
import { CircleCheck, GitCompare } from 'lucide-react'
import type { TgGame } from '../testGameModel'
import { findDuplicates, type DupGroup } from '../tgDuplicates'
import { allFromOdin } from '../tgOdinFile'
import { countOdinTwins, findSureDuplicates } from '../tgSureDuplicates'
import { Button, EmptyState, TonePill, Truncate } from '../../../../shared/ui'
import { GameThumb } from './GameThumb'
import { dupMeta } from './tgMergeFormat'
import { TgMergeDialog } from './TgMergeDialog'
import { TgRecentMerges } from './TgRecentMerges'
import { TgSureDuplicates } from './TgSureDuplicates'

function Group({ group, onOpenDetail, onMerge }: { group: DupGroup<TgGame>; onOpenDetail: (id: string) => void; onMerge: () => void }) {
  return (
    <li className="card">
      <div className="flex items-center gap-2 border-b border-line py-1 pl-3 pr-1">
        <TonePill tone="neutral" className="shrink-0">{group.reason === 'title' ? 'Same title' : 'Same cover'}</TonePill>
        <Truncate className="min-w-0 flex-1 text-meta text-fg-muted">{group.samePlatform ? 'Same platform' : 'Different platforms'}</Truncate>
        <Button size="sm" variant="ghost" icon={<GitCompare />} tip="Compare the copies and merge two of them" onClick={onMerge}>Compare</Button>
      </div>
      <ul className="py-1">
        {group.games.map(g => (
          <li key={g.id}>
            <button type="button" onClick={() => onOpenDetail(g.id)} className="row row-interactive w-full py-1.5 text-left">
              <GameThumb game={g} fit="contain" className="h-16 w-12" />
              <span className="min-w-0 flex-1">
                <Truncate className="text-body font-medium text-fg">{g.title}</Truncate>
                <Truncate lines={2} className="text-meta text-fg-muted">{dupMeta(g)}</Truncate>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </li>
  )
}

/**
 * Fix → Duplicates. On top the sure duplicates (the same game twice on one platform) with one Merge all; then
 * the merges that can still be undone; then every other group that shares a title or a cover, one pair at a time —
 * "Compare" opens a side-by-side preview. Only the owner's Merge writes anything.
 */
export function TgDuplicatesTab({ games, onOpenDetail }: { games: TgGame[]; onOpenDetail: (id: string) => void }) {
  const sure = useMemo(() => findSureDuplicates(games), [games])
  const { groups, stay } = useMemo(() => {
    // A group that is exactly one sure group is already in the list above; one the Odin sent whole has nothing to merge.
    const listed = new Set(sure.map(g => g.games.map(x => x.id).sort().join('|')))
    const all = findDuplicates(games)
    return { groups: all.filter(g => !allFromOdin(g.games) && !listed.has(g.games.map(x => x.id).sort().join('|'))), stay: all.some(g => allFromOdin(g.games)) }
  }, [games, sure])
  const twins = useMemo(() => countOdinTwins(games), [games])
  const none = sure.length === 0 && groups.length === 0
  const said = twins === 0 ? null : twins === 1 ? 'Your Odin sent 1 game more than once. Its copies stay.' : `Your Odin sent ${twins} games more than once. Their copies stay.`
  const [mergeKey, setMergeKey] = useState<string | null>(null)
  const keyOf = (g: DupGroup<TgGame>) => `${g.reason}:${g.key}`
  const open = mergeKey ? groups.find(g => keyOf(g) === mergeKey) ?? null : null

  return (
    <div className="flex flex-col gap-4">
      <TgSureDuplicates groups={sure} onOpenDetail={onOpenDetail} />
      <TgRecentMerges games={games} />
      {groups.length > 0 && (
        <section aria-label="Other possible duplicates" className="flex flex-col gap-2">
          <h2 className="section-label flex items-center gap-2 px-1">Maybe the same<span className="count-badge">{groups.length}</span></h2>
          <p className="max-w-[60rem] px-1 text-meta text-fg-muted">
            Same platform first. A game you own on two platforms shows up too — compare before merging. Tap a game to open it.
          </p>
          <ul className="grid grid-cols-1 gap-3 @[48rem]/page:grid-cols-2 @[90rem]/page:grid-cols-3">
            {groups.map(g => <Group key={keyOf(g)} group={g} onOpenDetail={onOpenDetail} onMerge={() => setMergeKey(keyOf(g))} />)}
          </ul>
        </section>
      )}
      {none && (
        <EmptyState bordered icon={<CircleCheck />} title="Nothing to merge" description={said ?? (stay ? 'The copies your Odin sent stay.' : 'No two games share a title or a cover.')} />
      )}
      {!none && said && <p className="px-1 text-meta text-fg-muted">{said}</p>}
      <TgMergeDialog games={open?.games ?? null} onClose={() => setMergeKey(null)} />
    </div>
  )
}
