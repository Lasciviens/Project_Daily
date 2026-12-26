// ─────────────────────────────────────────────────────────────────────────────
//  The item screen's Time group (owner's points 1–4):
//    Date        a switch (off = no date: Inbox) — not for a repeat or its day
//    All-day     a switch (on = no time: an all-day event on a calendar, else a
//                plain day)
//    Starts      [Tue 10.11.2026] [17:30]   — a month / a wheel opens below
//    Ends        [Tue 10.11.2026] [18:30]   — its own day: the next day too
//    the day's timeline (drag the item, drag its ends)
//    Time Zone   only when the item's clock isn't the phone's (183)
//    Repeat      Never / Weekly · Mon, Wed — today's choices with the day
//                bubbles, and the next dates
//    End Repeat  Never / On a day / After N times (193, EndRepeatRows)
//    After done  Repeat's last choice (256, AfterDoneRows): N days, weeks or
//                months after it was last done — a one-off with no length
//  Stored as before: a day, a start and a length (itemScreenRules).
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from 'react'
import { RecurrenceField } from './fields'
import { AllDayBand, DayTimeline } from './DayTimeline'
import { EndRepeatRows } from './EndRepeatRows'
import { AfterDoneClosedRow, AfterDoneRows } from './AfterDoneRows'
import { FieldMark } from './FieldMark'
import { DatePill, LINE, NoteRow, Pill, Row, SelectRow, ToggleRow } from './ItemRows'
import { cx, Truncate } from '../../ui'
import { chipClass } from './fieldStyles'
import { sectionForItem } from '../../../features/items/sheetRules'
import { addDaysIso, weekdayOfIso } from '../../../features/daily/recurrence'
import { itemTimeZone, SERVER_EVENT_TIME_ZONE } from '../../../features/calendar/calendarEventRules'
import { phoneTimeZone, sameClock, zoneCity } from '../../utils/timeZone'
import type { GoogleTarget } from '../../../features/items/itemTypes'
import {
  displayDate, isScheduleFieldHidden, pickRecurrence, recurrenceProblem, repeatAnchorOf, repeatPreview, withStartForRepeatChange,
  RECURRENCE_OPTIONS, RECURRING_EDIT_OPTIONS, type RepeatAnchor,
} from './planModal.config'
import { afterWords, withAfterDone, withAllDaySwitch, withCalendarField, withDate, withEnd, withSpanEnd, withSpanStart, type PlanForm } from './planForm'
import { AFTER_DONE_FIRST } from '../../../features/todo/afterDoneDay'
import type { FieldChoice } from '../FieldSelect'
import { afterDoneOffer, END_PROBLEM_TEXT, endOf, endOnWheel, minutesOf, timeOfMinutes, type FieldGoes, type ScreenField } from './itemScreenRules'
import type { TaskSection } from '../../../features/todo/types'
import type { PlanModalConfig, RecurrenceMode } from './planModal.types'

/** An editor opened in the list under its row (a choice from a list is a SelectRow's own list, not a panel). */
/** The kinds whose days (or Custom's rule) are set under the Repeat row; the others say it all in the row. */
const REPEAT_EDITED: ReadonlySet<RecurrenceMode> = new Set(['weekly', 'monthly', 'custom'])

/** Repeat's choices, with the one that is no repeat on set days (256). */
type RepeatChoice = RecurrenceMode | 'after'

export type PanelKey = 'link' | 'waiting' | 'parent'

const SECTION_LABEL = { inbox: 'Inbox', today: 'Today', backlog: 'Backlog' } as const

/**
 * The zone row (183): shown when the item's times are on another clock than the phone's ("Oslo time" on an item made
 * at home, opened in Istanbul) or while the phone is away from the home clock, so a time typed abroad can still be put
 * on Oslo's. It offers the item's own zone, this phone's and the home zone (one per clock); the times stay as typed.
 */
function zoneChoices(zone: string | null, savedZone: string | null | undefined) {
  const phone = phoneTimeZone()
  if (!phone) return null
  const current = itemTimeZone(zone)
  const saved = savedZone === undefined ? null : itemTimeZone(savedZone)
  const abroad = !sameClock(phone, SERVER_EVENT_TIME_ZONE)
  if (!abroad && sameClock(current, phone) && (!saved || sameClock(saved, phone))) return null
  const choices: string[] = []
  for (const z of [saved, phone, SERVER_EVENT_TIME_ZONE]) {
    if (z && !choices.some(c => sameClock(c, z))) choices.push(z)
  }
  return { phone, current, choices }
}

export function TimeSection({
  form, patch, today, nextTime, config, occurrenceDate, savedKind, savedRepeat, savedZone, exceptDates,
  target, goes, own, endIssue, savedSection, taskId, plain = false, closed = false,
}: {
  form: PlanForm
  patch: (p: Partial<PlanForm>) => void
  today: string
  nextTime: string
  config?: PlanModalConfig
  occurrenceDate?: string | null
  savedKind?: 'one-off' | 'repeat'
  savedRepeat?: { start: string; anchor: RepeatAnchor | null }
  savedZone?: string | null
  exceptDates?: readonly string[]
  target: GoogleTarget
  goes: (f: ScreenField) => FieldGoes
  own: { blockId?: string | null; scheduleBlockId?: string | null }
  /** Why the End Repeat can't be saved (planForm.repeatEndIssue), or null. */
  endIssue: string | null
  /** An edit's task section: an undated task keeps it (Inbox or Backlog — the save's own rule). */
  savedSection?: TaskSection | null
  /** An edit of a task: its id (when it was last done). */
  taskId?: string | null
  /** It may come back after done (256): an item of its own (itemScreenRules.afterDoneOffer). */
  plain?: boolean
  /** An edit of a done or cancelled one: its after-done rule is shown, not changed (its tick has acted). */
  closed?: boolean
}) {
  const day = !!occurrenceDate && form.scope === 'day'
  const repeating = form.recurrence !== 'none' && !day
  const pickingDates = repeating && form.recurrence === 'custom' && form.customKind === 'dates'
  // A saved repeat shows its start only for a choice that counts from it (Monthly, every N).
  const showDate = !pickingDates && (savedKind !== 'repeat' || day || repeatAnchorOf(form) !== null)
  const canRepeat = !day && savedKind !== 'one-off' && !isScheduleFieldHidden('recurrence', config)
  const { after } = form
  const offer = isScheduleFieldHidden('recurrence', config) ? null : afterDoneOffer(form, { plain: plain && !closed, savedRepeat: savedKind === 'repeat', day })
  // An iPhone event keeps its day (IT024: its slot never goes while the item stays).
  const allowNoDate = !repeating && !day && !form.spans
  const date = form.date ?? today
  const dated = !!form.date || repeating
  // The day goes where the item goes (a Google Task too); its time of day only to a calendar.
  const timeMark = <FieldMark goes={goes('time')} />
  const clockMark = <FieldMark goes={goes('clock')} />
  const filedUnder = SECTION_LABEL[sectionForItem({ date: form.date }, today, savedSection)]

  const length = form.duration
  const end = form.badEnd ?? (form.time && length ? endOf(date, form.time, length) : null)
  const crosses = !!end && end.date !== date
  const preview = repeating ? repeatPreview(form, date, today, exceptDates, form.repeatEnd) : null
  const timelineDay = repeating ? preview?.next[0] ?? null : form.date
  const zone = form.time ? zoneChoices(form.timeZone, savedZone) : null

  // A switch turned back gives back what it took: an edit saves at once, so a stray tap must lose nothing.
  const [heldDay, setHeldDay] = useState<Pick<PlanForm, 'date' | 'time' | 'duration' | 'googlePick'> | null>(null)
  const [heldTime, setHeldTime] = useState<Pick<PlanForm, 'duration' | 'alerts' | 'calendarTouched'> & { time: string } | null>(null)

  // Starts and Ends follow every pick at once: the timeline under them shows where it lands.
  const pickStart = (v: { date: string; time: string }) =>
    patch({ ...(v.date !== date ? { ...withDate(v.date), ...withSpanStart(form, v.date) } : {}), ...(form.time && v.time !== form.time ? { time: v.time } : {}), badEnd: null })
  const ends = {
    value: { date: end?.date ?? date, time: end?.time ?? '' }, min: date, max: addDaysIso(date, form.spans ? 366 : 1),
    onChange: (v: { date: string; time: string }) => patch(withEnd(
      { date, time: form.time, spans: form.spans }, v.time === end?.time ? v : endOnWheel(showDate ? v.date : date, form.time ?? v.time, v.time, showDate),
    )),
  }

  // "Never" for no repeat, as Apple says it; a saved repeat can't turn into a one-off here.
  const repeatChoices = (savedKind === 'repeat' ? RECURRING_EDIT_OPTIONS : RECURRENCE_OPTIONS).map(o => (o.value === 'none' ? { ...o, label: 'Never' } : o))
  const onRepeat = (p: Partial<PlanForm>) =>
    patch(savedRepeat && savedKind === 'repeat' ? withStartForRepeatChange(form, p, savedRepeat, today) : p)
  // A saved one-off never turns into a repeat on set days here; it may come back after done.
  const kinds: FieldChoice<RepeatChoice>[] = [
    ...(canRepeat || repeating ? repeatChoices : repeatChoices.filter(o => o.value === 'none')),
    ...(offer || after ? [{ value: 'after' as const, label: 'After done', hint: offer === 'length' ? 'For an item with no length' : 'Comes back after you last did it', disabled: offer === 'length' }] : []),
  ]
  const pickKind = (kind: RepeatChoice) => {
    if (kind === 'after') patch(withAfterDone(after ?? { every: String(AFTER_DONE_FIRST.every), unit: AFTER_DONE_FIRST.unit }))
    else onRepeat({ ...pickRecurrence(form, kind, weekdayOfIso(date)), ...(after ? { after: null } : {}) })
  }
  // An undated one shows it only when it has one: a day comes with its first tick.
  const repeatShows = !day && (!!after || (dated && (canRepeat || repeating || offer === 'yes')))

  return (
    <>
      {allowNoDate && (
        <ToggleRow label="Date" mark={timeMark} on={!!form.date} note={filedUnder}
          onChange={on => {
            if (on) { patch(heldDay ?? { date: today }); return }
            setHeldDay({ date: form.date, time: form.time, duration: form.duration, googlePick: form.googlePick })
            // No day: no calendar either (Google Calendar needs a day) — the default takes over.
            patch({ ...withDate(null), badEnd: null, ...(target === 'calendar' || target === 'both' ? { googlePick: null } : {}) })
          }} />
      )}
      {dated && (
        <>
          <ToggleRow label="All-day" mark={clockMark} on={!form.time}
            onChange={on => {
                if (on && form.time) setHeldTime({ time: form.time, duration: form.duration, alerts: form.alerts, calendarTouched: form.calendarTouched })
              patch(!on && heldTime ? { ...heldTime, ...(after ? { duration: null } : {}), badEnd: null } : withAllDaySwitch(form, on, target, nextTime))
            }} />

          <Row label="Starts" mark={form.time ? clockMark : timeMark}>
            <span className="flex shrink-0 gap-1.5">
              {showDate && (
                <DatePill wide live label={`Starts on ${displayDate(date)} — change the day`} parts={form.time ? 'both' : 'date'} value={{ date, time: form.time ?? '' }} onChange={pickStart}
                  extra={allowNoDate ? () => <p className="text-meta text-fg-muted">Goes to {filedUnder}</p> : undefined}>
                  {v => displayDate(v.date)}
                </DatePill>
              )}
              {form.time && (
                <DatePill live label={`Starts at ${form.time} — change the time`} parts={showDate ? 'both' : 'time'} first="time" value={{ date, time: form.time }} onChange={pickStart}>{v => v.time}</DatePill>
              )}
            </span>
          </Row>
          {!form.time && form.spans && showDate && (
            // An all-day iPhone event over several days (220, D9): its last day (the start day = one day).
            <Row label="Ends" mark={timeMark}>
              <span className="flex shrink-0 gap-1.5">
                <DatePill wide live label={`Ends on ${displayDate(form.endDate ?? date)} — change the last day`} value={{ date: form.endDate ?? date, time: '' }}
                  min={date} max={addDaysIso(date, 366)} onChange={v => patch(withSpanEnd(form, v.date))}>
                  {v => displayDate(v.date)}
                </DatePill>
              </span>
            </Row>
          )}
          {form.time && (!after || !!length) && (
            <Row label="Ends" mark={clockMark}>
              <span className="flex shrink-0 items-center gap-1.5">
                {end ? (
                  <>
                    {showDate ? (
                      <DatePill wide live label={`Ends on ${displayDate(end.date)} — change the day`} parts="both" {...ends} bad={!!form.badEnd && form.badEnd.date !== date}>
                        {v => displayDate(v.date)}
                      </DatePill>
                    ) : crosses && <span className="text-meta text-fg-muted">next day</span>}
                    {/* No day shown (a saved weekly repeat): an end at or before the start is the next day. */}
                    <DatePill live label={`Ends at ${end.time} — change the time`} parts={showDate ? 'both' : 'time'} first="time" {...ends} bad={!!form.badEnd}
                      extra={close => (
                        <button type="button" onClick={() => { patch({ duration: null, badEnd: null }); close() }} className={chipClass('remove')} title="No end — doesn't block time">No end</button>
                      )}>
                      {v => v.time}
                    </DatePill>
                  </>
                ) : (
                  <Pill label="No end: it doesn't block time — add an end" onClick={() => patch({ duration: 60 })}>None</Pill>
                )}
              </span>
            </Row>
          )}
          {form.badEnd && <NoteRow tone="danger">{END_PROBLEM_TEXT[form.badEnd.problem]} — nothing is saved until it's fixed.</NoteRow>}
          {timelineDay && (
            <div className="relative before:absolute before:left-3.5 before:right-0 before:top-0 before:h-px before:bg-line">
              {form.time ? (
                <DayTimeline
                  day={timelineDay} start={minutesOf(form.time)} length={length}
                  own={own} locked={!!form.badEnd} point={!!after && !length} dayNote={repeating ? `Next ${displayDate(timelineDay)}` : undefined}
                  onChange={(start, len) => patch({ time: timeOfMinutes(start), duration: len, badEnd: null })}
                />
              ) : (
                <AllDayBand day={timelineDay} own={own} dayNote={repeating ? `Next ${displayDate(timelineDay)}` : undefined} />
              )}
            </div>
          )}

          {zone && (
            <SelectRow label="Time Zone" mark={clockMark} value={zone.choices.find(c => sameClock(c, zone.current)) ?? zone.current}
              options={[...zone.choices, ...(zone.choices.some(c => sameClock(c, zone.current)) ? [] : [zone.current])].map(c => ({
                value: c, label: `${zoneCity(c)} time`, hint: c === zone.phone ? 'This phone' : undefined,
              }))}
              onChange={timeZone => patch({ timeZone })} />
          )}
        </>
      )}
      {closed && after && <AfterDoneClosedRow after={after} taskId={taskId} />}
      {repeatShows && !closed && (
        <>
          {/* Its kind in the shared field list (owner, 28.11.2026: "apply that to all dropdowns in task screen"); the days,
              Custom and the next dates under it only for a kind that has them (Weekly, Monthly, Custom). */}
          <SelectRow<RepeatChoice> label="Repeat" mark={<FieldMark goes={goes(after ? 'own' : 'repeat')} />}
            value={after ? 'after' : repeating ? form.recurrence : 'none'} options={kinds} onChange={pickKind}
            shown={<Truncate className="min-w-0">{after ? afterWords(after) : !repeating ? 'Never' : preview?.summary ?? recurrenceProblem(form) ?? 'Repeats'}</Truncate>}
            tone={repeating && !preview ? 'warn' : undefined} />
          {after && <AfterDoneRows after={after} today={today} taskId={taskId} onChange={v => patch({ after: v })} />}
          {repeating && REPEAT_EDITED.has(form.recurrence) && (
            <div role="group" aria-label="Repeat: its days" className={cx(LINE, 'px-3.5 pb-3 pt-2')}>
              <RecurrenceField
                value={form} onChange={onRepeat} start={date} exceptDates={exceptDates} alwaysPreview end={form.repeatEnd} lists kind={false}
                showPreview={!form.repeatEnd}
                options={repeatChoices}
              />
            </div>
          )}
          {repeating && (
            <EndRepeatRows
              form={form} end={form.repeatEnd} start={date} today={today} exceptDates={exceptDates} problem={endIssue}
              onChange={repeatEnd => patch(withCalendarField(form, 'repeatEnd', repeatEnd))}
              mark={<FieldMark goes={goes('repeatEnd')} />}
            />
          )}
        </>
      )}
    </>
  )
}
