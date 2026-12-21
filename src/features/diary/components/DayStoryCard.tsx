import { useState, type ReactNode } from 'react'
import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react'
import { Button, Card, CardHeader, KeepRoom, Skeleton, cx } from '../../../shared/ui'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useAiJobSettings, useAiSettings } from '../../ai/claude/hooks/useClaude'
import { useDayStory, useDayStoryCosts } from '../hooks/useDayStory'
import { useWriteDayStory } from '../hooks/useWriteDayStory'
import {
  DAY_STORY_JOB, dayStoryButton, dayStoryNote, dayStorySubtitle, dayStoryView, earlierLabel, shiftDay, storyAnyway, storyCallIds, storyCostUsd, storyParagraphs, storyWritable,
  type DayStory,
} from '../dayStoryRules'

// The Diary's "Your day's story" (Phase 3; owner, 12.12.2026: "Every night as batch. But give it some detail."): the day
// told in the third person by the nightly batch, from the facts code worked out and the owner's own words. It is the
// only place the story shows; the notice `day_story_ready` opens this Diary on its day. ✨ marks it as AI-written and
// the line under the title says what it cost. The story is the model's text: drawn whole as plain React text, never HTML
// or a link. "Text sent" is the Developer's (Batches), not the Diary's. Opening the screen never writes: Write, Rewrite, Try again and Write anyway are buttons (one action,
// useWriteDayStory). A rewrite keeps the earlier text under "Earlier version", so it needs no Undo.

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
      <CardHeader icon={<Sparkles />} title="Your day’s story" subtitle="Couldn’t load the story" className="mb-0"
        action={<Button size="sm" loading={retrying} onClick={onRetry} tip="Try again — load the day’s story again">Try again</Button>} />
    </Card>
  )
}

/**
 * The story's one view, for every way in (the owner's rule "Same job, one component"): the Diary's card (`mode="card"`:
 * the ✨ header with when it was written and its cost) and an opened row of Developer → AI → Learn → Batches
 * (`mode="row"`: no header, the row says the day, status and cost; `extra` is the row's own Text sent). The body is the
 * same: the reason of a failed or skipped story, the whole story (it is short by design: at most 360 words), Earlier
 * version, and the one button.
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
  const paragraphs = storyParagraphs(story?.content)
  const earlier = storyParagraphs(story?.previous_content)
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
          <StoryText paragraphs={earlier} className="text-fg-2" />
        </div>
      )}
      {extra}
    </>
  )
  if (mode === 'row') return body
  return (
    <Card>
      <CardHeader icon={<Sparkles />} title="Your day’s story" subtitle={dayStorySubtitle(view, story, costUsd, day === shiftDay(today, -1))}
        className={paragraphs.length || note || footer ? undefined : 'mb-0'} action={inHeader ? action : undefined} />
      {body}
    </Card>
  )
}

/** The model's words as plain React text (never HTML or a link): the whole story, paragraphs a small gap apart, not a line. */
function StoryText({ paragraphs, className }: { paragraphs: readonly string[]; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-1.5 text-body leading-relaxed', className)}>
      {paragraphs.map((p, i) => <p key={i} className="break-words">{p}</p>)}
    </div>
  )
}
