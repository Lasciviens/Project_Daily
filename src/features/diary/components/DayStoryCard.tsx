import { useState } from 'react'
import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react'
import { Button, Card, CardHeader, KeepRoom, Skeleton, Truncate, cx } from '../../../shared/ui'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useAiJobSettings, useAiSettings } from '../../ai/claude/hooks/useClaude'
import { useDayStory, useDayStoryCosts } from '../hooks/useDayStory'
import { useWriteDayStory } from '../hooks/useWriteDayStory'
import {
  DAY_STORY_JOB, dayStoryButton, dayStoryNote, dayStorySubtitle, dayStoryView, earlierLabel, storySentText, storyText, storyWritable,
  type DayStory,
} from '../dayStoryRules'

// The Diary's "Your day's story" (Phase 3; owner, 12.12.2026: "Every night as batch. But give it some detail."): the day
// told in the third person by the nightly batch, from the facts code worked out and the owner's own words. It is the
// only place the story shows; the notice `day_story_ready` opens this Diary on its day. ✨ marks it as AI-written and
// the line under the title says what it cost. The story is the model's text: drawn as plain React text, never HTML or a
// link. Opening the screen never writes: Write, Rewrite, Try again and Write anyway are buttons (one action,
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
        : shown ? <StoryBody day={day} today={today} story={story} /> : null}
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

function StoryBody({ day, today, story }: { day: string; today: string; story: DayStory | null }) {
  const view = dayStoryView(day, today, story)
  const cost = useDayStoryCosts(view === 'ready' && story?.call_id ? [story.call_id] : [])
  const settings = useAiSettings()
  const jobs = useAiJobSettings()
  const write = useWriteDayStory()
  const [open, setOpen] = useState<'' | 'sent' | 'earlier'>('')

  const row = story?.call_id ? cost.data?.[story.call_id] : undefined
  const costUsd = row && row.outcome === 'ok' ? row.cost_usd : null
  const text = storyText(story?.content)
  const earlier = storyText(story?.previous_content)
  const sent = story ? storySentText(story.facts) : ''
  const note = dayStoryNote(view, story)
  const button = storyWritable(day, today) ? dayStoryButton(view) : null
  // Off while all AI or the job is switched off (the function would refuse it too); while it is written there is no button.
  const off = settings.data?.ai_enabled === false || (jobs.data ?? []).some(j => j.job === DAY_STORY_JOB && j.enabled === false)
  const action = button && (
    <Button size="sm" icon={view === 'ready' || view === 'failed' ? <RefreshCw /> : undefined} loading={write.isPending} disabled={off}
      tip={off ? `${button.label} — AI is switched off in Developer → AI → Settings` : button.tip} onClick={() => write.mutate({ day, anyway: view === 'skipped' })}>
      {button.label}
    </Button>
  )
  const inHeader = view !== 'ready'
  const toggle = (which: 'sent' | 'earlier') => setOpen(o => (o === which ? '' : which))

  return (
    <Card>
      <CardHeader icon={<Sparkles />} title="Your day’s story" subtitle={dayStorySubtitle(view, story, costUsd)}
        className={text || note || sent || earlier ? undefined : 'mb-0'} action={inHeader ? action : undefined} />
      {note && <p role={view === 'failed' ? 'alert' : undefined} className="text-body text-fg-muted">{note}</p>}
      {text && (
        // The model's words as plain text: paragraphs one blank line apart, its first six lines, then More.
        <Truncate as="p" lines={6} className={cx('whitespace-pre-line text-body leading-relaxed text-fg', note && 'mt-2')}>{text}</Truncate>
      )}
      {(sent || earlier || (!inHeader && action)) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {sent && <Toggle label="Text sent" tip="Text sent — exactly what the model read, worked out by code" open={open === 'sent'} onClick={() => toggle('sent')} />}
          {earlier && <Toggle label="Earlier version" tip="Earlier version — the text a rewrite replaced" open={open === 'earlier'} onClick={() => toggle('earlier')} />}
          {!inHeader && action && <span className="ml-auto">{action}</span>}
        </div>
      )}
      {open === 'sent' && sent && <Shown text={sent} mono />}
      {open === 'earlier' && earlier && story && (
        <div className="mt-2">
          <p className="mb-1 text-meta text-fg-muted">{earlierLabel(story)}</p>
          <Shown text={earlier} />
        </div>
      )}
    </Card>
  )
}

function Toggle({ label, tip, open, onClick }: { label: string; tip: string; open: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-expanded={open} title={tip} aria-label={tip} onClick={onClick}
      className="inline-flex items-center gap-1 text-meta font-medium text-fg-2 [@media(hover:hover)]:hover:text-fg">
      {label}
      <ChevronDown aria-hidden className={cx('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
    </button>
  )
}

/** A stored text shown as it is: plain text in a quiet box that scrolls when long. */
function Shown({ text, mono = false }: { text: string; mono?: boolean }) {
  return (
    <p className={cx('scroll-y mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-row bg-surface-2 p-3 text-meta text-fg-2', mono && 'font-mono')}>
      {text}
    </p>
  )
}
