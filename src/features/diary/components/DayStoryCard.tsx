import { useState, type ReactNode } from 'react'
import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react'
import { Button, Card, CardHeader, KeepRoom, Skeleton, cx } from '../../../shared/ui'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useAiJobSettings, useAiSettings } from '../../ai/claude/hooks/useClaude'
import { useDayStory, useDayStoryCosts } from '../hooks/useDayStory'
import { useWriteDayStory } from '../hooks/useWriteDayStory'
import {
  DAY_STORY_JOB, dayNotes, dayStoryButton, dayStoryNote, dayStorySubtitle, dayStoryView, earlierLabel, isNotes, shiftDay, storyAnyway, storyCallIds, storyCostUsd, storyParagraphs,
  storyWritable, type DayStory,
} from '../dayStoryRules'

// The Diary's Notes (Diary v2; owner, 14.12.2026: "What I was expecting from ai made Your day’s story was actually a
// improved way of What happened.. Not a story" — "And than just a few notes about my day; criticizing, congrating etc..
// It has to be natural."): 2-4 short notes the nightly batch wrote from the facts code worked out. The same night names
// the meals (Food and the Diary's meal rows) and places the owner's own words on the day's rows (the rows show them).
// The notice `day_story_ready` opens this Diary on its day. ✨ marks it as AI-written and the line under the title says
// what it cost. The notes are the model's text: drawn as plain React text, never HTML or a link. A story written before
// Diary v2 is kept and shown as it was. "Text sent" is the Developer's (Batches), not the Diary's. Opening the screen
// never writes: Write, Rewrite, Try again and Write anyway are buttons (one action, useWriteDayStory). A rewrite keeps
// the earlier text under "Earlier version", so it needs no Undo.

export function DayStoryCard({ day }: { day: string }) {
  const today = todayStr()
  // Today is not over and a future day has nothing to tell: no card, and no read.
  const past = day < today
  const read = useDayStory(day, past)
  const story = read.data?.story ?? null
  const view = dayStoryView(day, today, story)
  // Before migration 226 the table is missing: the card shows nothing (no Write to a job that is not there).
  const shown = past && !read.isError && read.data?.table === true && view !== 'hidden'

  return (
    <KeepRoom ids={[`diary-story:${day}`, 'diary-story']} loading={past && read.isLoading} first="none" remember={!read.isError}
      skeleton={<Card><Skeleton className="h-7 w-44" /><Skeleton className="mt-3 h-16 w-full" /></Card>}>
      {past && read.isError ? <StoryReadFailed onRetry={() => { void read.refetch() }} retrying={read.isFetching} />
        : shown ? <DayStoryBody day={day} today={today} story={story} /> : null}
    </KeepRoom>
  )
}

function StoryReadFailed({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <Card>
      <CardHeader icon={<Sparkles />} title="Day notes" subtitle="Couldn’t load the day notes" className="mb-0"
        action={<Button size="sm" loading={retrying} onClick={onRetry} tip="Try again — load the day’s notes again">Try again</Button>} />
    </Card>
  )
}

/**
 * The notes' one view, for every way in (the owner's rule "Same job, one component"): the Diary's card (`mode="card"`:
 * the ✨ header with when they were written and their cost) and an opened row of Developer → AI → Learn → Batches
 * (`mode="row"`: no header, the row says the day, status and cost; `extra` is the row's own Text sent). The body is the
 * same: the reason of a failed or skipped day, the notes (or a story written before Diary v2, whole), Earlier version,
 * and the one button.
 */
export function DayStoryBody({ day, today, story, mode = 'card', extra }: { day: string; today: string; story: DayStory | null; mode?: 'card' | 'row'; extra?: ReactNode }) {
  const view = dayStoryView(day, today, story)
  // A retried story cost both tries: the line says the sum (review, 14.12.2026).
  const cost = useDayStoryCosts(mode === 'card' && view === 'ready' ? storyCallIds(story) : [])
  const settings = useAiSettings()
  const jobs = useAiJobSettings()
  const write = useWriteDayStory()
  const [earlierOpen, setEarlierOpen] = useState(false)

  const costUsd = storyCostUsd(story, cost.data)
  const notes = isNotes(story)
  const paragraphs = notes ? [] : storyParagraphs(story?.content)
  const lines = notes ? dayNotes(story?.content) : []
  // The text a rewrite replaced: notes (one a line) or a story written before Diary v2 (paragraphs).
  const earlierIsNotes = typeof story?.previous_content === 'string' && !/\n\s*\n/.test(story.previous_content) && story.previous_content.includes('\n')
  const earlier = earlierIsNotes ? dayNotes(story?.previous_content) : storyParagraphs(story?.previous_content)
  const note = dayStoryNote(view, story) ?? (mode === 'row' && view === 'queued' ? 'Waiting for Anthropic to answer. It is checked every 15 minutes.' : null)
  const button = storyWritable(day, today) ? dayStoryButton(view) : null
  // Off while all AI or the job is switched off (the function would refuse it too); while it is written there is no button.
  const off = settings.data?.ai_enabled === false || (jobs.data ?? []).some(j => j.job === DAY_STORY_JOB && j.enabled === false)
  const action = button && (
    <Button size="sm" icon={view === 'ready' || view === 'failed' ? <RefreshCw /> : undefined} loading={write.isPending} disabled={off}
      tip={off ? `${button.label} — AI is switched off in Developer → AI → Settings` : button.tip} onClick={() => write.mutate({ day, anyway: storyAnyway(view, story) })}>
      {button.label}
    </Button>
  )
  // On the card a short state keeps its button in the header; under a story (and in a row) it goes in the footer.
  const inHeader = mode === 'card' && view !== 'ready'
  const footer = earlier.length > 0 || (!inHeader && !!action)
  const body = (
    <>
      {note && <p role={view === 'failed' ? 'alert' : undefined} className="text-body text-fg-muted">{note}</p>}
      {lines.length > 0 && <NoteList lines={lines} className={cx('text-fg', note && 'mt-2')} />}
      {paragraphs.length > 0 && <StoryText paragraphs={paragraphs} className={cx('text-fg', note && 'mt-2')} />}
      {footer && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {earlier.length > 0 && (
            <button type="button" aria-expanded={earlierOpen} title="Earlier version — the text a rewrite replaced" aria-label="Earlier version — the text a rewrite replaced"
              onClick={() => setEarlierOpen(o => !o)} className="inline-flex items-center gap-1 text-meta font-medium text-fg-2 [@media(hover:hover)]:hover:text-fg">
              Earlier version
              <ChevronDown aria-hidden className={cx('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', earlierOpen && 'rotate-180')} />
            </button>
          )}
          {!inHeader && action && <span className="ml-auto">{action}</span>}
        </div>
      )}
      {earlierOpen && earlier.length > 0 && story && (
        <div className={cx('mt-2 rounded-row p-3', mode === 'row' ? 'border border-line' : 'bg-surface-2')}>
          <p className="mb-1 text-meta text-fg-muted">{earlierLabel(story)}</p>
          {earlierIsNotes ? <NoteList lines={earlier} className="text-fg-2" /> : <StoryText paragraphs={earlier} className="text-fg-2" />}
        </div>
      )}
      {extra}
    </>
  )
  if (mode === 'row') return body
  return (
    <Card>
      <CardHeader icon={<Sparkles />} title="Day notes" subtitle={dayStorySubtitle(view, story, costUsd, day === shiftDay(today, -1))}
        className={paragraphs.length || lines.length || note || footer ? undefined : 'mb-0'} action={inHeader ? action : undefined} />
      {body}
    </Card>
  )
}

/** The notes as plain React text (never HTML or a link): one short line each, a small mark before it. */
function NoteList({ lines, className }: { lines: readonly string[]; className?: string }) {
  return (
    <ul className={cx('flex flex-col gap-1 text-body leading-snug', className)}>
      {lines.map((l, i) => (
        <li key={i} className="flex gap-2 break-words"><span aria-hidden className="mt-[0.55em] h-1 w-1 shrink-0 rounded-full bg-fg-faint" />{l}</li>
      ))}
    </ul>
  )
}

/** A story written before Diary v2, as plain React text (never HTML or a link): paragraphs a small gap apart. */
function StoryText({ paragraphs, className }: { paragraphs: readonly string[]; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-1.5 text-body leading-relaxed', className)}>
      {paragraphs.map((p, i) => <p key={i} className="break-words">{p}</p>)}
    </div>
  )
}
