import type { ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { Button, PageHeader, SegmentedControl, cx, type SegmentedOption } from '../../../../shared/ui'
import type { Tone } from '../../../../shared/ui/Tone'
import { useTestGameStore } from '../testGameStore'
import { tabOf, type TgSection, type TgTab } from '../tgPlaces'
import { useTgAddGame } from '../components/tgAddGame'

/** The screen's name for a screen reader, which also takes the focus after a jump from Stats. */
const NAME: Record<TgSection, string> = {
  library: 'Library', queue: 'Play queue', fix: 'Fix', stats: 'Stats', unscraped: 'Not scraped', duplicates: 'Duplicates', review: 'Needs review',
  scrape: 'Scrape one game', igdb: 'IGDB', steam: 'Steam', playstation: 'PlayStation',
}

/** A tab's number. Its room (`room`: about as many digits) is there from the first frame, so no tab moves when it lands. */
function Count({ value, room, tone }: { value: string | null; room: string; tone?: Tone }) {
  return (
    <span data-tone={tone} aria-hidden={value == null || undefined}
      className={cx('count-badge !h-5 !min-w-5 !px-1.5 !text-micro', tone && 'tone-badge !border-transparent', value == null && 'invisible')}>
      {value ?? room}
    </span>
  )
}

/**
 * The page's header, as Media's: the four tabs, and what adds or opens the rest. On a phone the tabs and ⋯ share one
 * card and Add game is the menu's first line; on a wide screen Add game stands at the end.
 */
export function GamesHeader({ phone, queued, toFix, more }: {
  phone: boolean
  /** null while the library loads. */
  queued: number | null
  toFix: number | null
  more: ReactNode
}) {
  const section = useTestGameStore(s => s.section)
  const setSection = useTestGameStore(s => s.setSection)
  const run = useTestGameStore(s => s.scrapeRun)
  const openRun = useTestGameStore(s => s.openScrapeRun)
  const openAdd = useTgAddGame(s => s.setOpen)
  const n = (x: number | null) => (x == null ? null : x.toLocaleString('en-GB'))

  // A Fix all run shows on Fix wherever the owner is on the page; the tab then opens the run's own card.
  const tabs: SegmentedOption<TgTab>[] = [
    { value: 'library', label: 'Library' },
    { value: 'queue', label: <>Queue{queued !== 0 && <Count value={n(queued)} room="00" />}</> },
    {
      value: 'fix', tip: run ? `Fix · ${run.label}` : undefined,
      label: <>Fix{run ? <Count value={run.text} room="00" tone={run.paused ? 'neutral' : 'info'} /> : toFix !== 0 && <Count value={n(toFix)} room="000" tone="warn" />}</>,
    },
    { value: 'stats', label: 'Stats' },
  ]
  const pick = (tab: TgTab) => {
    if (tab === 'fix' && run && section !== 'unscraped') openRun()
    else if (tab !== section) setSection(tab)
  }
  return (
    <PageHeader
      title={<span data-games-heading tabIndex={-1}>{`Games — ${NAME[section]}`}</span>}
      actions={phone ? undefined : <>{more}<Button variant="primary" size="sm" icon={<Plus />} tip="Add game — by hand" onClick={() => openAdd(true)}>Add game</Button></>}
    >
      <div className={phone ? 'card flex items-center gap-1 p-1.5' : undefined}>
        <div className="min-w-0 flex-1">
          <SegmentedControl<TgTab | ''> label="Games" value={tabOf(section) ?? ''} options={tabs} onChange={t => { if (t) pick(t) }} fullWidth={phone} fit={phone} />
        </div>
        {phone && more}
      </div>
    </PageHeader>
  )
}
