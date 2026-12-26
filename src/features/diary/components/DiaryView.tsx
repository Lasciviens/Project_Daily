import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react'
import { History, NotebookPen, RefreshCw } from 'lucide-react'
import { FailedRead } from '../../../shared/components/FailedRead'
import { Button, Card, CardHeader, EmptyLine, KeepRoom, PageBoard, Skeleton } from '../../../shared/ui'
import { formatDateTime } from '../../../shared/utils/dateFormat'
import { DIARY_BOARD, type DiarySection } from '../../daily/dailyBoards'
import { useDiaryEntry, useSaveDiaryEntry } from '../hooks/useDiary'
import { readDiaryDraft, writeDiaryDraft } from '../diaryDrafts'
import { diaryMark } from '../diaryTimeline'
import { highlightLines } from '../usualRoom'
import { useDiaryDay } from '../hooks/useDiaryDay'
import { useDiaryReadAhead } from '../hooks/useDiaryReadAhead'
import { useUsualRoom } from '../hooks/useUsualRoom'
import { useGrow } from '../../../shared/hooks/useGrow'
import { HappenedList } from './HappenedList'
import { DiaryChecksCard } from './DiaryChecksCard'
import { DayStoryCard } from './DayStoryCard'

// Personal → Diary (owner, 29.10.2026): the day in the owner's own words, and
// what the app knows happened that day — slept, ate, trained, watched, read,
// played, worked, spent, done, planned (owner, 12.12.2026: "more things that you can
// pull from the rest of the app"). The words are the only thing stored (diary_entries,
// 170); the rest is read from each feature, so it never disagrees with them.

export function DiaryView({ day }: { day: string }) {
  const sections: Record<DiarySection, ReactNode> = {
    // Check your day (owner, 11.12.2026: "if something is missing are seems faulty it should ask me questions with
    // easy, short, quick answers or if wanted detailed ones."): nothing when nothing needs asking.
    checks: <DiaryChecksCard day={day} />,
    entry: <DiaryEntryCard day={day} />,
    // Your day's story (Phase 3): the nightly batch's telling of a past day; nothing on today.
    story: <DayStoryCard day={day} />,
    timeline: <DiaryTimelineCard day={day} />,
  }
  return <PageBoard sections={sections} layout={DIARY_BOARD} stackGap="gap-5 sm:gap-6" />
}

/** Typing pauses this long before the words save by themselves. */
const AUTOSAVE_MS = 2000

function DiaryEntryCard({ day }: { day: string }) {
  const entry = useDiaryEntry(day)
  const { mutate, isPending } = useSaveDiaryEntry()
  const saved = entry.data?.body ?? ''
  // What is typed belongs to its day; the device copy brings it back after a reload.
  const [typed, setTyped] = useState<Record<string, string>>({})
  const draft = typed[day] ?? readDiaryDraft(day)
  const text = draft ?? saved
  const grow = useGrow(text)
  const dirty = draft != null && draft !== saved
  // A failed save waits for the next change or Retry instead of trying again by itself.
  const [failed, setFailed] = useState<{ day: string; text: string } | null>(null)
  const stuck = dirty && failed?.day === day && failed.text === draft
  const canSave = entry.isSuccess && dirty && !isPending && !stuck

  const saveNow = useCallback((body: string) => {
    setFailed(null)
    mutate({ day, body }, {
      onSuccess: () => setTyped(t => {
        if (t[day] !== body) return t
        const rest = { ...t }
        delete rest[day]
        return rest
      }),
      onError: () => setFailed({ day, text: body }),
    })
  }, [day, mutate])

  useEffect(() => {
    if (!canSave || draft == null) return
    const timer = setTimeout(() => saveNow(draft), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [canSave, draft, saveNow])

  const subtitle = entry.isLoading || entry.isError ? undefined
    : isPending ? 'Saving…'
    : stuck ? 'Not saved'
    : dirty ? 'Not saved yet'
    : saved && entry.data?.updated_at ? `Saved ${formatDateTime(entry.data.updated_at)}`
    : 'Not written yet'

  return (
    <Card>
      <CardHeader icon={<NotebookPen />} title="Your day" subtitle={subtitle}
        action={stuck && draft != null ? <Button size="sm" icon={<RefreshCw />} tip="Try again — save your words again" onClick={() => saveNow(draft)}>Try again</Button> : undefined} />
      {entry.isError && <FailedRead what="this day's words" onRetry={() => { void entry.refetch() }} retrying={entry.isFetching} className="mb-2" />}
      {/* Three lines that grow as you type (a phone's Diary was long); a laptop keeps its 9rem box. */}
      <textarea
        ref={grow}
        rows={3}
        aria-label="Your day"
        className="input w-full resize-none overflow-hidden lg:min-h-[9rem]"
        value={text}
        // Never over words that didn't load: a save would replace them.
        disabled={!entry.isSuccess}
        maxLength={20000}
        placeholder="How was your day? Where were you, and with whom? Tap the microphone on the keyboard to speak."
        onChange={e => {
          const v = e.target.value
          setTyped(t => ({ ...t, [day]: v }))
          writeDiaryDraft(day, v)
        }}
        onBlur={() => { if (canSave && draft != null) saveNow(draft) }}
      />
    </Card>
  )
}

function DiaryTimelineCard({ day }: { day: string }) {
  const { rows, highlights, summary, sources, waiting, answered } = useDiaryDay(day)
  // The list shows once the day's own reads have answered — never held by the comparisons' reads (the weeks before):
  // their "than usual" lines and highlights fill in when they land, in the room this device remembers they took
  // (useUsualRoom), so no row moves (owner, 22.12.2026: "Diary still takes long time to load."; the lead's fix A, which
  // the owner picked). Where the room was guessed wrong the rows glide (HappenedList's `late`); each day's list is its
  // own (`key`), so a glide never runs from another day's places.
  const loading = sources.some(x => x.loading)
  const failed = sources.filter(x => x.failed).map(x => x.name)
  // The whole day is in: its rows and every comparison — each one really answered (offline a read is paused: neither
  // loading nor failed, its lines just missing; a day like that is never learned as the day's room or height).
  const landed = !loading && waiting.length === 0 && answered
  const room = useUsualRoom(day, rows, highlights, waiting, landed && !failed.length)
  useDiaryReadAhead(day, landed)

  return (
    // On a phone Your day and the story sit under the list (review, 14.12.2026): while the day's reads come it keeps
    // the room the list took last time (any day's on a first visit to this day; else about a day's worth, 33rem — the
    // day's blocks and part headings made a full day taller than v1's 30rem: lead's decision, 14.12.2026), so they
    // don't move when it lands. Its height is learned only once the comparisons are in too.
    <KeepRoom ids={[`diary-timeline:${day}`, 'diary-timeline']} loading={loading} first={33} remember={landed && !failed.length}>
    <Card>
      {/* The subtitle is the day's numbers no row says (💧 water, 💸 the day's spending), each part kept whole; a day with
          none says how many things it holds. */}
      <CardHeader icon={<History />} title="What happened"
        subtitle={loading ? undefined : summary.length
          ? <span className="tabular-nums">{summary.map((part, i) => <Fragment key={part}>{i > 0 && ' · '}<span className="whitespace-nowrap">{part}</span></Fragment>)}</span>
          : `${rows.length} ${rows.length === 1 ? 'thing' : 'things'}`} />
      {loading ? (
        <div className="flex flex-col gap-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-6 w-full" />)}</div>
      ) : (
        <>
          {rows.length === 0 ? (
            <EmptyLine>{failed.length ? 'Nothing else recorded for this day.' : 'Nothing recorded for this day.'}</EmptyLine>
          ) : (
            <HappenedList highlights={highlightLines(highlights, room.highlights)} rows={rows.map(r => {
              const mark = diaryMark(r)
              return { key: r.key, when: r.when, mark: mark.emoji, markLabel: mark.label, title: r.title, titleLines: r.lines ?? 1, detail: r.detail, open: r.open,
                part: r.part, span: r.span, compare: r.compare, note: r.note, sub: r.sub, aiNamed: r.aiNamed, compareRoom: room.rows.has(r.key) }
            })} late={waiting.length > 0} key={day} />
          )}
          {failed.length > 0 && <FailedRead what={failed.join(', ')} className="mt-1" />}
        </>
      )}
    </Card>
    </KeepRoom>
  )
}
