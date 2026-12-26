import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getISOWeek } from 'date-fns'
import { formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { ChevronRight } from 'lucide-react'
import { Card, KeepRoom, PageHeroArt, SectionLabel, ShowAll, Skeleton, ToneDot, Truncate, cx, useHeroArt } from '../../../shared/ui'
import { rememberLayout, rememberedLayout } from '../../../shared/hooks/useLayoutMemory'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useEntityModal } from '../../../shared/modals/useEntityModal'
import { useDailyBrief, type BriefFailure } from '../hooks/useDailyBrief'
import { BRIEF_SECTION_ORDER, BRIEF_SECTION_TITLE, alwaysShown, type BriefLine, type BriefSectionId } from '../briefRules'
import { HomeHeroArt } from './HomeHeroArt'
import { TIGHT } from '../../../shared/look'

/** Tasks · Schedule · Training · Weather on a phone; the rest behind All. */
const PHONE_SECTIONS = 4

function Line({ line, lead }: { line: BriefLine; lead?: boolean }) {
  const modal = useEntityModal()
  const text = (
    <Truncate lines={2} className={cx('min-w-0', line.tone && line.tone !== 'neutral' ? 'tone-text' : lead ? 'text-fg' : 'text-fg-2')}>
      {line.text}
    </Truncate>
  )
  const body = <span data-tone={line.tone} className="min-w-0">{text}</span>
  const cls = cx('flex min-w-0 items-start gap-1', lead ? 'text-ui font-semibold' : 'text-body')
  // Tight (look a / b): 28px a line, the text over the row's width and every › in one column at the card's edge.
  const linkCls = cx(cls, 'group -mx-1 rounded-control px-1 text-left hover:bg-surface-hover', TIGHT ? cx('!items-center', !lead && 'py-1') : '[@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:items-center')
  const chevron = <ChevronRight aria-hidden className={cx('h-3.5 w-3.5 shrink-0 text-fg-faint group-hover:text-accent-600', TIGHT ? '-mr-0.5 ml-auto' : 'mt-0.5')} />
  const media = line.media
  if (media) {
    return (
      <button type="button" onClick={() => modal.open({ kind: 'media', tmdbId: media.tmdbId, mediaType: media.mediaType })} className={cx(linkCls, TIGHT ? 'w-[calc(100%+0.5rem)]' : 'w-full')}>
        {body}{chevron}
      </button>
    )
  }
  if (!line.href) return <p className={cx(cls, TIGHT && !lead && 'py-1')}>{body}</p>
  return <Link to={line.href} className={linkCls}>{body}{chevron}</Link>
}

/** A line's box: 20px, or a 44px row on touch (the brief's lines are links). */
const LINE_BOX = TIGHT ? 'flex min-h-7 items-center' : 'flex min-h-5 items-center [@media(pointer:coarse)]:min-h-[44px]'
/** A section's label column beside its lines once the card is 24rem wide. */
const SECTION_GRID = TIGHT ? 'grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] gap-x-2' : 'grid min-w-0 grid-cols-1 gap-0.5 @[24rem]:grid-cols-[6.5rem_minmax(0,1fr)] @[24rem]:gap-3'
const shownKey = (id: BriefSectionId) => `brief:${id}:shown`

/** A section still loading: its label and a line, in the loaded section's grid; KeepRoom gives it its last height. */
function SectionSkeleton() {
  return (
    <>
      <dt aria-hidden className={cx('flex items-center', TIGHT ? 'h-7' : 'h-4 @[24rem]:mt-0.5')}><Skeleton className="h-2.5 w-16" /></dt>
      <dd aria-hidden className={LINE_BOX}><Skeleton className="h-3.5 w-2/3" /></dd>
    </>
  )
}

/** A section whose read failed: what failed and Try again, on the section's one line. */
function FailedLine({ failure }: { failure: BriefFailure }) {
  return (
    <FailedRead what="this part of the brief" title={failure.text} onRetry={failure.retry} retrying={failure.retrying} className="!py-0" />
  )
}

/**
 * Whether a section still loading will most likely show: as it did when this device last had its data; with
 * nothing remembered, when every outcome shows it at this hour (`alwaysShown`: tasks, food, the schedule until
 * 22:00) — training, weather, watch and money show only with some data, so a first visit keeps them no room.
 */
function expected(id: BriefSectionId, always: ReadonlySet<BriefSectionId>): boolean {
  const last = rememberedLayout(shownKey(id))
  return typeof last === 'boolean' ? last : always.has(id)
}

/**
 * The rule-based morning brief (no AI): greeting and date, the one headline
 * that matters most right now, then compact labelled sections. Phones show
 * the headline plus the first few sections, the rest behind "All".
 * A media line opens that title's popup; other lines link to their page.
 * Home has no header controls, so its header art (THEME.md §6.5) sits
 * behind the top of this card, the page's first, placed beside the greeting.
 */
export function DailyBrief() {
  const { brief, hour, headlineLoading, pending, failed, unsure, late } = useDailyBrief()
  const isPhone = useBreakpoint() === 'phone'
  const [expanded, setExpanded] = useState(false)
  const byId = new Map(brief.sections.map(s => [s.id, s]))
  const always = alwaysShown(hour)
  // Every section in its place as its own data lands (a failed read: its line); one still loading keeps its place
  // when it will most likely show.
  const slots = BRIEF_SECTION_ORDER.filter(id => failed.has(id) || (pending.has(id) ? expected(id, always) : byId.has(id)))
  // A phone shows the first four, the rest behind All. On a first visit a section that only some data shows
  // keeps no room, so when Training and Weather land they can still fold Food away (outside data fills in where it
  // is); after that the memory gives them their places from the start. Keeping Food folded until they had answered
  // measured worse (a light account's first visit 0.009 → 0.055) and changed nothing at night.
  const visible = isPhone && !TIGHT && !expanded ? slots.slice(0, PHONE_SECTIONS) : slots
  const hidden = slots.length - visible.length
  const { layerRef: artLayerRef, contentRef: artContentRef, place: artPlace, behind: artBehind } = useHeroArt<HTMLElement>()
  // Which sections showed, for the next visit's room (every section, also the ones folded away on a phone). A
  // section still loading or whose read failed teaches nothing.
  const shown = BRIEF_SECTION_ORDER.map(id => (pending.has(id) || failed.has(id) || unsure.has(id) ? '-' : byId.has(id) ? '1' : '0')).join('')
  useEffect(() => {
    BRIEF_SECTION_ORDER.forEach((id, i) => { if (shown[i] !== '-') rememberLayout(shownKey(id), shown[i] === '1') })
  }, [shown])

  return (
    <Card className="relative isolate">
      <PageHeroArt layerRef={artLayerRef} place={artPlace} behind={artBehind}><HomeHeroArt /></PageHeroArt>
      <div className="relative z-10">
        {/* The greeting and the date need no data: drawn at once, also while the rest loads. */}
        <header ref={artContentRef} className={TIGHT ? 'mb-2.5' : 'mb-3'}>
          <h1 id="daily-brief-title" className="text-title font-bold tracking-tight text-fg sm:text-head">{brief.greeting}</h1>
          <p className="text-meta tabular-nums text-fg-muted">{formatWeekdayDate(new Date(), 'long')} · Week {getISOWeek(new Date())}</p>
        </header>
        <div className={cx('flex gap-2 rounded-row bg-surface-2 px-3', TIGHT ? 'mb-1.5 items-center py-2' : 'mb-4 items-start py-2.5')}>
          {headlineLoading
            ? <Skeleton rounded="rounded-full" className={cx('h-2 w-2 shrink-0', !TIGHT && 'mt-1.5')} />
            : <ToneDot tone={brief.headline.tone ?? 'accent'} className={cx('shrink-0', !TIGHT && 'mt-1.5')} />}
          <KeepRoom
            ids="brief:headline" loading={headlineLoading} remember={failed.size === 0 && unsure.size === 0} className="min-w-0 flex-1"
            skeleton={<span aria-hidden className={LINE_BOX}><Skeleton className="h-3.5 w-3/4" /></span>}
          >
            <Line line={brief.headline} lead />
          </KeepRoom>
        </div>

        {slots.length > 0 && (
          // One column of sections; two side by side once the card is wide
          // (a wide Home main track), so the right half isn't left empty.
          <div className="@container">
            <dl className={cx('grid grid-cols-1 gap-x-8 @[46rem]:grid-cols-2', TIGHT ? 'gap-y-0.5' : 'gap-y-3')}>
              {visible.map(id => {
                const section = byId.get(id)
                const failure = failed.get(id)
                // A section whose text may still grow (`late`: the weather line while the radar's rain line is on its
                // way) is shown at once, in the room it took last time — once it has one: until then its height is
                // learned as soon as its own reads land, as for every section.
                const holds = late.has(id) && typeof rememberedLayout(`brief:${id}`) === 'number'
                return (
                  <KeepRoom
                    key={id} ids={`brief:${id}`} loading={pending.has(id) || holds} remember={!failure && !unsure.has(id)} className={SECTION_GRID}
                    skeleton={pending.has(id) ? <SectionSkeleton /> : undefined}
                  >
                    {(section || failure) && (
                      <>
                        <dt>{TIGHT
                          ? <h3 className="whitespace-nowrap py-1 text-meta leading-5 text-fg-muted">{section?.title ?? BRIEF_SECTION_TITLE[id]}</h3>
                          : <SectionLabel className="@[24rem]:pt-0.5">{section?.title ?? BRIEF_SECTION_TITLE[id]}</SectionLabel>}</dt>
                        <dd className={cx('min-w-0', !TIGHT && 'space-y-0.5')}>
                          {failure ? <FailedLine failure={failure} /> : section?.lines.map((line, i) => <Line key={i} line={line} />)}
                        </dd>
                      </>
                    )}
                  </KeepRoom>
                )
              })}
            </dl>
          </div>
        )}

        {isPhone && !TIGHT && (hidden > 0 || expanded) && (
          <ShowAll open={expanded} onToggle={() => setExpanded(v => !v)} total={slots.length} what="parts of the brief" className="-ml-3 mt-2" />
        )}
      </div>
    </Card>
  )
}
