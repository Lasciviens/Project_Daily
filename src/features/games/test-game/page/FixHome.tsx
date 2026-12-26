import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { Button, Skeleton, ToneDot, TonePill, Truncate, cx } from '../../../../shared/ui'
import { GameThumb } from '../components/GameThumb'
import { MergeAllQuestion, MergeAllState } from '../components/MergeAll'
import { FixAllRun } from '../components/scrape/FixAllRun'
import { MissesUnread } from '../components/scrape/MissesUnread'
import { ReplaceNote } from '../components/scrape/ReplaceNote'
import { EVERY_UNSCRAPED, useFixAll } from '../components/scrape/useFixAll'
import { needsReviewList, type TgGame } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import { fewNames, isScraped, type FixCounts } from '../tgFixCounts'
import { useDupChoices } from '../tgDupChoices'
import type { SureGroup } from '../tgSureDuplicates'
import { useFixCounts, useFixLeft } from '../useFixCounts'
import { useSureMerge } from '../useSureMerge'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { LibraryFailed } from './GamesStates'
import { useScreenScroll } from '../../../../shared/list/useScreenScroll'

/** The Fix tab (the owner's pick, docs/design/games-look/C-phone-fix.png): what the library still needs, one card per kind with its one button, and under them the Fix all that runs. */
export function FixHome({ lib }: { lib: TestGameLibrary }) {
  const root = useRef<HTMLElement>(null)
  useScreenScroll(root, 'fix')
  const retro = useMemo(() => lib.countedGames.filter(g => g.library === 'retro'), [lib.countedGames])
  const fix = useFixCounts(lib.countedGames)
  if (lib.isError) return <section ref={root} className="card"><LibraryFailed lib={lib} /></section>
  const counts = lib.isLoading ? null : fix.counts
  return (
    <section ref={root} aria-label="Fix" className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 @[44rem]/page:grid-cols-2 @[58rem]/page:grid-cols-3">
        {counts ? (
          <>
            <NotScraped games={retro} counts={counts} />
            <Duplicates groups={fix.sure} count={counts.duplicates} />
            <NeedsReview games={lib.countedGames} count={counts.review} />
          </>
        ) : [0, 1, 2].map(i => <Skeleton key={i} className="h-[92px] !rounded-card" />)}
      </div>
      {/* Held sideways a phone shows one card's height: the run stands first there, with Pause in reach. */}
      <div className="empty:hidden [@media(max-height:499px)]:order-first"><FixAllRun games={retro} /></div>
    </section>
  )
}

/** Draws nothing: it keeps the Fix tab's number while the page is open. */
export function FixCounter({ games }: { games: TgGame[] }) {
  useFixLeft(games)
  return null
}

/** The three buttons are one width, as in the picture. */
const WIDTH = 'min-w-[6.25rem]'

/** One kind of work: its name and what is left open its list, the button does the whole job. Nothing left: one calm line. */
function FixCard({ title, count, open, tip, action, className, children }: {
  title: string; count: number; open: () => void; tip: string; action?: ReactNode; className?: string; children?: ReactNode
}) {
  const done = count === 0
  return (
    <section aria-label={title} className={cx('card relative flex flex-col gap-2.5 px-3 sm:px-4', done && !children ? 'justify-center py-1.5' : 'py-3', className)}>
      <div className="flex min-h-[36px] items-center gap-2">
        {/* The whole card opens the list (after:inset-0); its button stands above that. */}
        <button type="button" onClick={open} title={tip} aria-label={`${title} — ${done ? 'all done' : `${count} left`}, open the list`}
          className="flex min-h-[36px] min-w-0 flex-1 items-center gap-2 text-left after:absolute after:inset-0 after:rounded-card hover:after:bg-fg/[0.03]">
          <Truncate as="h2" className="min-w-0 text-lead font-semibold text-fg">{title}</Truncate>
          {done
            ? <span className="flex shrink-0 items-center gap-1 text-meta font-medium text-success"><Check aria-hidden className="h-4 w-4" />All done</span>
            : <TonePill tone="warn" className="shrink-0 tabular-nums">{count.toLocaleString('en-GB')}</TonePill>}
          <ChevronRight aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint', done && 'ml-auto')} />
        </button>
        {action && <span className="relative z-[1] shrink-0">{action}</span>}
      </div>
      {children}
    </section>
  )
}

/** It runs exactly what it counts: every game not scraped, on every system — never a filter left over from the list. */
function NotScraped({ games, counts }: { games: TgGame[]; counts: FixCounts }) {
  const setSection = useTestGameStore(s => s.setSection)
  const fix = useFixAll(games, false, EVERY_UNSCRAPED), { queue, scope, line, ready, start } = fix
  const count = counts.unscraped, missed = counts.notFound
  const names = useMemo(() => {
    const todo = new Set(scope.ids)
    return fewNames(games.filter(g => !isScraped(g) && todo.has(g.id)).map(g => g.title).sort((a, b) => a.localeCompare(b)))
  }, [games, scope])
  const open = () => setSection('unscraped')
  const n = scope.ids.length
  return (
    <FixCard
      title="Not scraped" count={count} open={open} tip="Not scraped — the list, which games, and by hand"
      action={queue ? <Button size="sm" className={WIDTH} tip="Open the list" onClick={open}>Open</Button>
        : n > 0 ? <Button size="sm" className={WIDTH} variant="primary" disabled={!ready} tip={`Fix all — ${line}: a match by the game’s own file is saved, a name match waits for your tap`} onClick={start}>Fix all</Button> : undefined}
    >
      {(count > 0 || missed > 0) && (
        <div className="min-w-0">
          {names.length > 0 && <Truncate as="p" className="text-body text-fg-muted">{`${names.join(', ')}${count > names.length ? ` and ${(count - names.length).toLocaleString('en-GB')} more` : ''}`}</Truncate>}
          {!queue && n > 0 && <p className="text-meta text-fg-muted">Looks up {n.toLocaleString('en-GB')} game{n === 1 ? '' : 's'} · exact matches are saved</p>}
          <p className="text-meta text-fg-muted empty:hidden">
            {missed > 0 && `${missed.toLocaleString('en-GB')} not found last time`}
            {!queue && n > 0 && <ReplaceNote before={missed > 0 ? ' · ' : ''} />}
          </p>
          {!queue && <MissesUnread fix={fix} />}
        </div>
      )}
    </FixCard>
  )
}

function Duplicates({ groups, count }: { groups: SureGroup<TgGame>[]; count: number }) {
  const setSection = useTestGameStore(s => s.setSection)
  const choices = useDupChoices(s => s.choices)
  // The copies are read whole once Merge all is pressed: the question names what the merges would drop.
  const [asked, setAsked] = useState(false)
  const merge = useSureMerge(groups, asked)
  const open = () => setSection('duplicates')
  const mine = groups.filter(g => !choices[g.key]?.out)
  const reading = asked && merge.copies.isPending
  // A run that went well is said by its toast (with its Undo); here only one that did not.
  const failed = !!merge.done && !merge.done.ok
  return (
    <>
      <FixCard
        title="Duplicates" count={count} open={open} tip="Duplicates — which copy is kept, and the merges you can undo"
        action={count > 0 ? <Button size="sm" className={WIDTH} loading={reading || merge.busy} tip={`Merge all — ${count} cop${count === 1 ? 'y' : 'ies'}; asks first, and Undo brings each one back`} onClick={() => setAsked(true)}>Merge all</Button> : undefined}
      >
        {(count > 0 || merge.busy || failed || merge.copies.isError) && (
          <>
            <Peek items={mine} noun="pairs" narrow={3} wide={5} item={g => (
              <span key={g.key} className="flex gap-0.5 rounded-row border border-line bg-surface-2 p-1">
                {g.games.slice(0, 2).map(x => <GameThumb key={x.id} game={x} className="h-12 w-9" />)}
              </span>
            )} />
            <MergeAllState merge={merge} failedOnly />
          </>
        )}
      </FixCard>
      <MergeAllQuestion merge={merge} open={asked && merge.pairs.length > 0 && !merge.busy} onClose={() => setAsked(false)} />
    </>
  )
}

function NeedsReview({ games, count }: { games: TgGame[]; count: number }) {
  const setSection = useTestGameStore(s => s.setSection)
  const items = useMemo(() => needsReviewList(games), [games])
  const open = () => setSection('review')
  return (
    <FixCard
      title="Needs review" count={count} open={open} tip="Needs review — no cover, genres, year or platform" className="@[44rem]/page:col-span-2 @[58rem]/page:col-span-1"
      action={count > 0 ? <Button size="sm" className={WIDTH} tip="Review — the games that miss something, one by one" onClick={open}>Review</Button> : undefined}
    >
      {count > 0 && <Peek items={items} narrow={5} wide={8} item={x => (
        <span key={x.game.id} className="relative">
          <GameThumb game={x.game} className="h-14 w-[42px]" />
          <ToneDot tone="warn" className="absolute -right-1 -top-1 !h-2.5 !w-2.5 ring-2 ring-surface" />
        </span>
      )} />}
    </FixCard>
  )
}

/** The first few of a list as pictures and how many more there are; a wide card shows more of them. */
function Peek<T>({ items, item, narrow, wide, noun }: { items: T[]; item: (x: T) => ReactNode; narrow: number; wide: number; noun?: string }) {
  const more = (shown: number) => items.length > shown && <span className="self-center whitespace-nowrap text-meta text-fg-muted">+{(items.length - shown).toLocaleString('en-GB')}{noun && ` ${noun}`}</span>
  return (
    <div aria-hidden className="@container">
      <div className="flex gap-2.5 @[30rem]:hidden">{items.slice(0, narrow).map(item)}{more(narrow)}</div>
      <div className="hidden gap-2.5 @[30rem]:flex">{items.slice(0, wide).map(item)}{more(wide)}</div>
    </div>
  )
}
