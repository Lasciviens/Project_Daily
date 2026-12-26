// ─────────────────────────────────────────────────────────────────────────────
//  The item screen's timeline (owner's point 1): the whole day, 00:00–24:00,
//  one pixel a minute. The day's other things sit on top (two lanes where they
//  overlap each other), this item below them: drag it to move it, drag its
//  ends to change its times — touch and mouse, five-minute steps, the arrow
//  keys too (Shift + arrows change the end). Move along the day by swiping or
//  dragging empty space, with a mouse wheel, or with the day strip under it,
//  a scrollbar that shows the day. The pills above follow every move. An
//  all-day item gets AllDayBand instead: one compact band of the day.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { cx, Truncate } from '../../ui'
import { useMotion } from '../../hooks/useMotion'
import { formatDurationMinutes } from '../../utils/formatDuration'
import { buildDaySchedule } from '../../../features/daily/daySchedule'
import { addDaysIso } from '../../../features/daily/recurrence'
import { useScheduleBlocks, useSpanBlocks, useTimeBlocks } from '../../../features/daily/hooks/useSchedule'
import { useHiddenImport } from '../../../features/calendar/imports/useImportMarks'
import { displayDate } from './planModal.config'
import { useTodayStr } from '../../hooks/useToday'
import {
  DAY_MINUTES, dragTimes, endOf, nudgeTimes, overlapsOf, spanLanes, timeOfMinutes, timelineCentre,
  type DaySpan, type DragMode,
} from './itemScreenRules'

/** Pixels per minute: a day is 1440 px, so five minutes is a finger's width. */
const PPM = 1
/** Room before 00:00 and after 24:00, so the first and last hour labels (centred on their lines) fit whole. */
const INSET = 20
const HOURS = Array.from({ length: 25 }, (_, h) => h)
const pad = (n: number) => String(n).padStart(2, '0')

/** The strip's thumb follows the scroll without a re-render: the strip is the day's 1440 minutes, as its ticks are —
 *  the room before 00:00 and after 24:00 is left out, so the thumb sits over the hours the timeline shows. */
function placeThumb(el: HTMLDivElement | null, s: HTMLDivElement | null, t: HTMLSpanElement | null) {
  if (!el || !s || !t) return
  const day = DAY_MINUTES * PPM
  const f = s.clientWidth / day
  const from = Math.min(Math.max(0, el.scrollLeft - INSET), day)
  const to = Math.min(Math.max(0, el.scrollLeft + el.clientWidth - INSET), day)
  const width = Math.max(16, (to - from) * f)
  t.style.left = `${Math.min(from * f, s.clientWidth - width)}px`
  t.style.width = `${width}px`
  s.setAttribute('aria-valuenow', String(Math.round((el.scrollLeft / Math.max(1, el.scrollWidth - el.clientWidth)) * 100)))
}

/** What else is on the day, without this item (its slot, its repeat's day). */
function useDaySpans(day: string, own: { blockId?: string | null; scheduleBlockId?: string | null }) {
  const blocks = useTimeBlocks(day)
  const prevBlocks = useTimeBlocks(addDaysIso(day, -1))
  const templates = useScheduleBlocks()
  // iPhone events over several days that started before the day and cover it (220, D9): a read that only adds rows.
  const longer = useSpanBlocks(day)
  // D8: an unticked iPhone calendar's items aren't among the day's other things (the view only, as the Day plan).
  const hidden = useHiddenImport()
  const answered = blocks.isSuccess && templates.isSuccess
  const spans = useMemo<DaySpan[]>(() => {
    if (!blocks.data || !templates.data) return []
    const items = buildDaySchedule({
      date: day, blocks: blocks.data, prevBlocks: prevBlocks.data ?? [], templates: templates.data, spans: longer.data ?? [],
    })
    return items
      .filter(i => i.startHour >= 0)
      .filter(i => !hidden({
        taskId: i.taskId, blockId: i.kind === 'block' ? i.canonicalId : null,
        scheduleBlockId: i.kind === 'recurring' ? i.canonicalId : i.block?.schedule_block_id ?? null,
      }))
      .filter(i => i.canonicalId !== own.blockId && i.canonicalId !== own.scheduleBlockId
        && !(own.scheduleBlockId && i.block?.schedule_block_id === own.scheduleBlockId))
      .map(i => ({ id: i.id, title: i.title, start: Math.round(i.startHour * 60), end: Math.max(Math.round(i.endHour * 60), Math.round(i.startHour * 60) + 10) }))
  }, [day, blocks.data, prevBlocks.data, templates.data, longer.data, hidden, own.blockId, own.scheduleBlockId])
  return { spans, answered }
}

export function DayTimeline({ day, start, length, onChange, own, dayNote, locked = false, point = false }: {
  /** The day shown (a repeat's next day). */
  day: string
  /** Minutes from midnight. */
  start: number
  length: number | null
  onChange: (start: number, length: number | null) => void
  /** The item's own rows, left out of "the day's other things". */
  own: { blockId?: string | null; scheduleBlockId?: string | null }
  /** Said before the right-hand note ("Next Thu 12.11.2026"). */
  dayNote?: string
  /** The times can't move here (an end held struck through). */
  locked?: boolean
  /** A point in time that takes no length (one that comes back after done, 256): no grip for its end. */
  point?: boolean
}) {
  const motion = useMotion()
  const scroller = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ mode: DragMode; x0: number; sc0: number; s0: number; l0: number | null } | null>(null)
  const centred = useRef<string | null>(null)
  const { spans, answered } = useDaySpans(day, own)
  const { lanes, two } = useMemo(() => spanLanes(spans), [spans])
  const hits = overlapsOf(spans, start, length)
  const end = start + (length ?? 0)
  const crosses = end > DAY_MINUTES
  const today = useTodayStr()
  const nowMin = (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() })()

  const syncThumb = () => placeThumb(scroller.current, strip.current, thumb.current)

  // Opens on the item (centred); a time changed elsewhere (the pills, the wheel) brings the bar into view.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (centred.current !== day) {
      centred.current = day
      el.scrollLeft = Math.max(0, INSET + timelineCentre(start, length) * PPM - el.clientWidth / 2)
    } else if (!drag.current) {
      const l = INSET + start * PPM, r = INSET + Math.min(end, DAY_MINUTES) * PPM
      if (l < el.scrollLeft + 8 || r > el.scrollLeft + el.clientWidth - 8) {
        el.scrollTo({ left: Math.max(0, (l + r) / 2 - el.clientWidth / 2), behavior: motion ? 'smooth' : 'auto' })
      }
    }
    placeThumb(el, strip.current, thumb.current)
  }, [day, start, length, end, motion])

  // A mouse wheel moves along the day; at either end it lets the screen scroll on. The thumb follows a resize.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const max = el.scrollWidth - el.clientWidth
      if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1)) return
      el.scrollLeft += e.deltaY
      e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    const ro = new ResizeObserver(() => placeThumb(el, strip.current, thumb.current))
    ro.observe(el)
    // An hour label shows only whole (owner, 27.11.2026: "9:00" missing its first digit, "15:0" at the edges): one the
    // scroller's edge would cut is hidden until it is all in view.
    const io = new IntersectionObserver(entries => {
      for (const e of entries) (e.target as HTMLElement).dataset.cut = e.intersectionRatio < 0.99 ? '1' : ''
    }, { root: el, threshold: [0, 0.99, 1] })
    el.querySelectorAll('[data-hour]').forEach(n => io.observe(n))
    return () => { el.removeEventListener('wheel', onWheel); ro.disconnect(); io.disconnect() }
  }, [])

  function startDrag(e: PointerEvent<HTMLElement>, mode: DragMode) {
    if ((e.pointerType === 'mouse' && e.button !== 0) || locked) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, x0: e.clientX, sc0: scroller.current?.scrollLeft ?? 0, s0: start, l0: length }
  }
  function moveDrag(e: PointerEvent<HTMLElement>) {
    const d = drag.current, el = scroller.current
    if (!d || !el) return
    const box = el.getBoundingClientRect()
    if (e.clientX < box.left + 28) el.scrollLeft -= 10
    else if (e.clientX > box.right - 28) el.scrollLeft += 10
    const next = dragTimes(d.mode, d.s0, d.l0, (e.clientX - d.x0 + el.scrollLeft - d.sc0) / PPM)
    if (next.start !== start || next.length !== length) onChange(next.start, next.length)
  }
  const endDrag = () => { drag.current = null }

  function onBarKey(e: KeyboardEvent<HTMLDivElement>) {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || locked || (point && e.shiftKey)) return
    e.preventDefault()
    const next = nudgeTimes(start, length, e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey)
    onChange(next.start, next.length)
  }

  // A mouse drags empty space to move along the day (a finger scrolls it natively).
  function panStart(e: PointerEvent<HTMLDivElement>) {
    const el = scroller.current
    if (!el || e.pointerType !== 'mouse' || e.button !== 0) return
    const x0 = e.clientX, s0 = el.scrollLeft
    el.setPointerCapture(e.pointerId)
    const move = (ev: globalThis.PointerEvent) => { el.scrollLeft = s0 - (ev.clientX - x0) }
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  // The strip: a tap or a drag puts that part of the day in the middle.
  function stripStart(e: PointerEvent<HTMLDivElement>) {
    const el = scroller.current, s = strip.current
    if (!el || !s) return
    e.preventDefault()
    const go = (x: number) => {
      const r = s.getBoundingClientRect()
      el.scrollLeft = INSET + ((x - r.left) / r.width) * DAY_MINUTES * PPM - el.clientWidth / 2
    }
    go(e.clientX)
    s.setPointerCapture(e.pointerId)
    const move = (ev: globalThis.PointerEvent) => go(ev.clientX)
    const up = () => { s.removeEventListener('pointermove', move); s.removeEventListener('pointerup', up); s.removeEventListener('pointercancel', up) }
    s.addEventListener('pointermove', move)
    s.addEventListener('pointerup', up)
    s.addEventListener('pointercancel', up)
  }
  function onStripKey(e: KeyboardEvent<HTMLDivElement>) {
    const el = scroller.current
    if (!el || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    e.preventDefault()
    el.scrollBy({ left: (e.key === 'ArrowLeft' ? -60 : 60) * PPM, behavior: motion ? 'smooth' : 'auto' })
  }

  const width = Math.max(Math.min(end, DAY_MINUTES) - start, 0) * PPM
  const narrow = width < 46
  const endText = length ? (crosses ? `${displayDate(endOf(day, timeOfMinutes(start), length).date)} ${timeOfMinutes(end)}` : timeOfMinutes(end)) : ''
  const left = !length ? `At ${timeOfMinutes(start)} · doesn't block time`
    : crosses ? `${timeOfMinutes(start)} → ${endText}`
    : `${timeOfMinutes(start)}–${timeOfMinutes(end)} · ${formatDurationMinutes(length)}`
  const others = spans.length
  const right = !answered ? ''
    : hits.length ? `Overlaps ${hits[0].title}${hits.length > 1 ? ` +${hits.length - 1}` : ''}`
    : others ? 'Nothing else then' : 'Nothing else that day'
  // The scrolled day is all px (one pixel a minute, its text px): the Display scale moves none of it against the rest.
  const gripCls = 'absolute inset-y-0 w-[14px] cursor-ew-resize touch-none after:absolute after:inset-y-[6px] after:left-[6px] after:w-[2px] after:rounded-full'

  return (
    <div className="py-2">
      <div ref={scroller} onScroll={syncThumb} onPointerDown={panStart}
        className="cursor-grab overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="relative h-[82px] select-none" style={{ width: DAY_MINUTES * PPM + 2 * INSET }}>
          {/* The day itself, after the room for 00:00's label: every position below is minutes from its left edge. */}
          <div className="absolute inset-y-0" style={{ left: INSET, width: DAY_MINUTES * PPM }}>
          {/* The hour grid: each label centred over its line, the line under the labels' row (a ruler's ticks). */}
          {HOURS.map(h => (
            <span key={h} aria-hidden>
              <span data-hour="" className="peer absolute top-0 -translate-x-1/2 whitespace-nowrap text-micro tabular-nums text-fg-faint data-[cut='1']:invisible"
                style={{ left: h * 60 * PPM }}>{pad(h)}:00</span>
              {/* Hidden with its label: a tick with no hour over it reads as a stray line. */}
              <i className="absolute bottom-0 top-[16px] w-px bg-line peer-data-[cut='1']:invisible" style={{ left: h * 60 * PPM }} />
            </span>
          ))}
          {spans.map(s => {
            const lane = lanes.get(s.id) ?? 0
            const hit = hits.some(h => h.id === s.id)
            return (
              <div key={s.id} title={`${s.title} ${timeOfMinutes(s.start)}–${timeOfMinutes(s.end)}`}
                className={cx('absolute flex items-center overflow-hidden rounded-md border-l-2 border-line-strong bg-surface-2 px-[6px] text-meta text-fg-2',
                  two ? 'h-[17px]' : 'h-[36px]', hit && 'ring-1 ring-inset ring-warn')}
                style={{ left: s.start * PPM, width: Math.max(s.end - s.start, 6) * PPM, top: two ? 16 + lane * 19 : 16 }}>
                <Truncate className="min-w-0">{s.title}</Truncate>
              </div>
            )
          })}
          {/* Now: over the day's other things, under the item's own bar (drawn after it), so the bar's times stay readable. */}
          {day === today && <i aria-hidden className="pointer-events-none absolute bottom-0 top-[16px] w-[2px] -translate-x-1/2 rounded-full bg-danger" style={{ left: nowMin * PPM }} />}
          {(
            <div role="slider" tabIndex={0} aria-label={`This item on the day: drag it, or use the arrows${point ? '' : '; Shift and the arrows change its end'}`}
              aria-valuemin={0} aria-valuemax={DAY_MINUTES - 5} aria-valuenow={start}
              aria-valuetext={length ? `${timeOfMinutes(start)} to ${endText}` : `At ${timeOfMinutes(start)}`}
              onKeyDown={onBarKey} onPointerDown={e => startDrag(e, 'move')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
              className={cx('absolute top-[55px] h-[25px] touch-none rounded-md bg-accent-500 text-center text-meta font-semibold leading-[25px] text-on-accent shadow-float',
                locked ? 'cursor-default opacity-60' : 'cursor-grab active:cursor-grabbing', narrow ? 'px-0' : 'px-[12px]')}
              style={{ left: start * PPM, width: Math.max(width, 6) }}>
              {!locked && (
                <span aria-hidden onPointerDown={e => startDrag(e, 'start')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
                  className={cx(gripCls, narrow ? '-left-[14px] after:bg-accent-500' : 'left-0 after:bg-on-accent/75')} />
              )}
              {/* The times only where they fit whole ("18:00–19:30" in 12px semibold and the grips' 12px each side): at
                  86px a 1 h 30 m bar cut them to "18:00–19:3". */}
              {width >= 100 && <span className="pointer-events-none block overflow-hidden whitespace-nowrap">{timeOfMinutes(start)}–{timeOfMinutes(end)}</span>}
              {!locked && !crosses && !point && (
                <span aria-hidden onPointerDown={e => startDrag(e, 'end')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
                  className={cx(gripCls, narrow ? '-right-[14px] after:bg-accent-500' : 'right-0 after:bg-on-accent/75')} />
              )}
            </div>
          )}
          </div>
        </div>
      </div>
      <div ref={strip} role="scrollbar" tabIndex={0} aria-label="The day: drag to move along it" aria-orientation="horizontal"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} onPointerDown={stripStart} onKeyDown={onStripKey}
        className="relative mx-3.5 mt-2 h-3 cursor-pointer touch-none rounded-full bg-surface-2">
        {spans.map(s => (
          <i key={s.id} aria-hidden className="absolute top-1 h-1 rounded-full bg-line-strong"
            style={{ left: `${(s.start / DAY_MINUTES) * 100}%`, width: `${Math.max(((s.end - s.start) / DAY_MINUTES) * 100, 0.6)}%` }} />
        ))}
        {(
          <i aria-hidden className="absolute top-0.5 h-2 rounded-full bg-accent-500"
            style={{ left: `${(start / DAY_MINUTES) * 100}%`, width: `${Math.max(((Math.min(end, DAY_MINUTES) - start) / DAY_MINUTES) * 100, 0.6)}%` }} />
        )}
        <span ref={thumb} aria-hidden className="absolute -inset-y-0.5 rounded-full border-[1.5px] border-accent-500 bg-accent-500/10" />
      </div>
      <div className="mx-3.5 mt-1.5 flex h-4 justify-between gap-2.5 text-meta tabular-nums text-fg-muted">
        <span className="shrink-0 whitespace-nowrap">{left}</span>
        <span data-tone={hits.length ? 'warn' : undefined} className={cx('min-w-0 text-right', hits.length > 0 && 'tone-text')}>
          <Truncate>{[dayNote, right].filter(Boolean).join(' · ')}</Truncate>
        </span>
      </div>
    </div>
  )
}

/**
 * An all-day item's day (no time to drag): one compact band — the day's other things as ticks along it — and the line
 * under it, instead of the hour-by-hour timeline (the cleanup list, 11.11.2026: it was too big for an all-day item).
 */
export function AllDayBand({ day, own, dayNote }: {
  day: string
  own: { blockId?: string | null; scheduleBlockId?: string | null }
  dayNote?: string
}) {
  const { spans, answered } = useDaySpans(day, own)
  const others = spans.length
  const right = !answered ? '' : others ? `${others} other ${others === 1 ? 'thing' : 'things'} that day` : 'Nothing else that day'
  return (
    <div className="py-2">
      <div aria-hidden className="relative mx-3.5 h-3 rounded-full bg-accent-50">
        {spans.map(s => (
          <i key={s.id} className="absolute top-1 h-1 rounded-full bg-line-strong"
            style={{ left: `${(s.start / DAY_MINUTES) * 100}%`, width: `${Math.max(((s.end - s.start) / DAY_MINUTES) * 100, 0.6)}%` }} />
        ))}
      </div>
      <div className="mx-3.5 mt-1.5 flex h-4 justify-between gap-2.5 text-meta tabular-nums text-fg-muted">
        <span className="shrink-0 whitespace-nowrap">All day</span>
        <span className="min-w-0 text-right"><Truncate>{[dayNote, right].filter(Boolean).join(' · ')}</Truncate></span>
      </div>
    </div>
  )
}
