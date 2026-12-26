import { MetaLine, Truncate, cx } from '../../../shared/ui'
import { formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { inDays, upperFirst } from '../../../shared/utils/dayWords'
import { DATE_EMOJI, yearsWords } from '../dateRules'
import type { ImportantDate } from '../types'

/** From this many days on, the countdown stands out. */
const SOON_DAYS = 7

/** One important date: its emoji, its name, the age or years it turns and its next day, and how long until then. */
export function DateRow({ date, day, left, onOpen }: { date: ImportantDate; day: string; left: number; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="row row-interactive w-full min-w-0 gap-3 py-2 text-left">
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-surface-2 text-lead">{DATE_EMOJI[date.kind]}</span>
      <span className="min-w-0 flex-1">
        <Truncate className="text-body font-medium text-fg">{date.name}</Truncate>
        <MetaLine as="span" className="text-meta tabular-nums text-fg-muted" items={[yearsWords(date, day), formatWeekdayDate(day)]} />
      </span>
      <span data-tone={left <= SOON_DAYS ? 'highlight' : undefined} className={cx('shrink-0 text-body font-semibold tabular-nums', left <= SOON_DAYS ? 'tone-text' : 'text-fg-2')}>
        {upperFirst(inDays(left))}
      </span>
    </button>
  )
}
