import { Suspense, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Pencil } from 'lucide-react'
import { Button, Card, KeepRoom, Skeleton, TonePill, Truncate, cx, type Tone } from '../../../../shared/ui'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { InfoBubble } from '../../../../shared/components/InfoBubble'
import { useTodayStr } from '../../../../shared/hooks/useToday'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { lazyPart } from '../../../../shared/utils/lazyPage'
import { useBlockReview, useReviewStage, type BlockReviewView } from '../../hooks/useBlockReview'
import { useCloseCheck, useCloseReview } from '../../hooks/useReviewActions'
import { FIRST_REVIEW_WEEKS, OUTCOME_WORDS, closedReview, type ReviewOutcome, type ReviewRow, type ReviewStage, type ReviewWord, type StoredReview } from '../../plan/blockReview'
import { changeWords, hevyChangeOf, type ReviewChange } from '../../plan/reviewChange'
import { useProgressDataContext } from '../../progress/progressDataContext'
import { FailedRead } from '../../../../shared/components/FailedRead'

const RoutineEditor = lazyPart('routine-editor', () => import('../RoutineModals').then(m => m.EditRoutineModal))

// The review every 8 weeks (owner, 26.12.2026: "Do rest as well", with the picture of it). First on Results when it is
// due or when a change tried four weeks ago has its answer; else one quiet line at the end of the page. The rules are
// plan/blockReview.ts. Only a tap writes: "Do it", "Not now" and "OK" close a review.

const WORD: Record<ReviewWord, { label: string; tone: Tone }> = {
  keep: { label: 'Keep', tone: 'success' },
  // Never a warning colour: a lift that is not moving is information (S14).
  change: { label: 'Change', tone: 'info' },
  drop: { label: 'Drop?', tone: 'neutral' },
  early: { label: 'Too early', tone: 'neutral' },
}
const OUTCOME_TONE: Record<ReviewOutcome, Tone> = { helped: 'success', no_difference: 'neutral', worse: 'neutral', not_done: 'neutral' }

function Row({ r }: { r: ReviewRow }) {
  return (
    <li className="flex items-center gap-2.5 border-t border-line py-2">
      <span className="min-w-0 flex-1">
        <Truncate className="block text-body font-medium text-fg">{r.title}</Truncate>
        <span className="block text-meta tabular-nums text-fg-muted">{r.why}</span>
      </span>
      <TonePill tone={WORD[r.word].tone} className="shrink-0">{WORD[r.word].label}</TonePill>
    </li>
  )
}

/** This many before the fold, so the suggestion stays in sight. */
const SHOWN = 5

/** Change and Drop? first; the rest stands behind one tap. */
function Rows({ rows }: { rows: readonly ReviewRow[] }) {
  const [open, setOpen] = useState(false)
  const of = (w: ReviewWord) => rows.filter(r => r.word === w)
  const act = [...of('change'), ...of('drop')], shown = act.slice(0, SHOWN)
  const folded = [...act.slice(SHOWN), ...rows.filter(r => !act.includes(r))]
  const kinds = (['change', 'drop', 'keep', 'early'] as const).map(w => ({ n: folded.filter(r => r.word === w).length, label: WORD[w].label.toLowerCase() })).filter(k => k.n > 0)
  const what = kinds.map(k => `${k.n} ${k.label}`).join(', ')
  return (
    <>
      <ul className="mt-2 empty:hidden">{shown.map(r => <Row key={r.key} r={r} />)}</ul>
      {folded.length > 0 && (
        <div className={cx('border-t border-line pt-1.5', shown.length === 0 && 'mt-2')}>
          <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className="btn-ghost btn-sm -ml-3.5 gap-1.5 text-meta" title={`${what}: show each one and why`}>
            <ChevronDown aria-hidden className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
            {shown.length === 0 ? what : `${folded.length} more: ${kinds.length === 1 ? kinds[0].label : what}`}
          </button>
          {open && <ul className="mt-1">{folded.map(r => <Row key={r.key} r={r} />)}</ul>}
        </div>
      )}
    </>
  )
}

function Summary({ view }: { view: BlockReviewView }) {
  const { window, tally, fair } = view
  return (
    <Card>
      <p className="section-label flex items-center gap-1.5">Last {window.weeks} weeks
        {/* Says what plan/blockReview.ts does: change them together. */}
        <InfoBubble label="How the review reads it">
          The full weeks before this one, counted as Consistency counts them; a session you skipped, or that was not done
          within its week, is named beside them. <b>Keep</b>: it went up, or holds while its next step is clear.{' '}
          <b>Change</b>: no better, or lower, over 4+ sessions and 3+ weeks. <b>Drop?</b>: left out in half or more of its
          routine&apos;s last 6 sessions. <b>Too early</b>: no clear change yet. Up and down are read as on Main lifts.
        </InfoBubble>
      </p>
      <h2 className="text-title font-semibold tabular-nums text-fg">{tally.done} of {tally.planned} sessions{tally.skipped > 0 && <span className="ml-2 text-meta font-normal text-fg-muted">{tally.skipped} skipped</span>}</h2>
      <p className="text-meta tabular-nums text-fg-muted">
        <span className="whitespace-nowrap">{formatDate(window.from)} – {formatDate(window.to)}{fair && ' ·'}</span>
        {fair && <> <span className="whitespace-nowrap">enough to judge the plan</span></>}
      </p>
      {fair && <Rows rows={view.rows} />}
      {fair && view.muscles && <p className="mt-1.5 border-t border-line pt-2 text-meta text-fg-muted">{view.muscles}</p>}
    </Card>
  )
}

function Decision({ label, title, text, accent = false, children }: { label?: string; title: string; text: string; accent?: boolean; children: ReactNode }) {
  return (
    <Card className={cx('flex flex-col gap-1', accent && 'border-accent-200 bg-accent-50')}>
      {label && <p className="section-label">{label}</p>}
      <p className="text-lead font-semibold text-fg">{title}</p>
      <p className="text-meta text-fg-2">{text}</p>
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </Card>
  )
}

/** What to do with it: one change, or none. */
function Answer({ view }: { view: BlockReviewView }) {
  const today = useTodayStr()
  const close = useCloseReview()
  const { activeRoutines } = useProgressDataContext()
  /** The exercise the routine's editor was opened for, to take it out. */
  const [dropping, setDropping] = useState<ReviewChange | null>(null)
  const [editing, setEditing] = useState(false)
  const store = (decision: StoredReview['decision'], change: ReviewChange | null, lookAgain = false) =>
    close.mutate(closedReview({ today, window: view.window, tally: view.tally, decision, change, lookAgain }))
  const ok = (run: () => void) => <Button onClick={run} loading={close.isPending} tip="OK: close this review">OK</Button>

  if (!view.fair) return <Decision title="Too few sessions to judge the plan" text="Keep it as it is, and look again in 8 weeks.">{ok(() => store('none', null))}</Decision>

  const inRoutine = (c: ReviewChange) => activeRoutines.some(r => r.id === c.routine_id && r.exercises?.some(e => e.exercise_template_id === c.exercise_template_id))
  if (dropping && !inRoutine(dropping)) {
    return <Decision title={`${dropping.exercise} is out of ${dropping.routine}`} text="Nothing else to change.">{ok(() => store('accepted', dropping))}</Decision>
  }
  const s = view.suggestion
  if (!s) {
    return view.carryOn
      ? <Decision title="Nothing to change yet" text="Carry on and look again in 4 weeks.">{ok(() => store('none', null, true))}</Decision>
      : <Decision title="No changes" text="The plan works.">{ok(() => store('none', null))}</Decision>
  }
  const notNow = <Button disabled={close.isPending} onClick={() => store('declined', s.change)} tip="Not now: change nothing and close this review">Not now</Button>
  return (
    <>
      <Decision accent label="One thing to change" title={s.title} text={s.reason}>
        {s.change.kind === 'drop'
          ? <Button variant="primary" icon={<Pencil />} onClick={() => { setDropping(s.change); setEditing(true) }} tip={`Edit routine: open “${s.change.routine}” to take ${s.change.exercise} out`}>Edit routine</Button>
          : <Button variant="primary" icon={<Check />} loading={close.isPending} onClick={() => store('accepted', s.change)}
              tip={hevyChangeOf(s.change) ? `Do it: change “${s.change.routine}” in Hevy` : 'Do it: note it here; nothing changes in Hevy'}>Do it</Button>}
        {notNow}
      </Decision>
      {dropping && editing && (
        <Suspense fallback={null}><RoutineEditor routine={activeRoutines.find(r => r.id === dropping.routine_id) ?? null} onClose={() => setEditing(false)} /></Suspense>
      )}
    </>
  )
}

const ROOM = <Skeleton rounded="rounded-card" className="h-80" />

/** The review: what the weeks say, then what to do. Side by side once the page is wide enough. `room`: the name its
 *  height is remembered under (KeepRoom). */
function BlockReviewCard({ last, room }: { last: StoredReview | null; room: string }) {
  const { view, isLoading, isError } = useBlockReview(last)
  return (
    <ErrorBoundary label="Review" action="training_block_review">
      <KeepRoom ids={room} loading={isLoading && !isError} remember={!isError} skeleton={ROOM} className="@container">
        {isError ? <Card><FailedRead what="your planned sessions and workouts" /></Card> : view && (
          <div className="grid max-w-[69rem] grid-cols-1 items-start gap-3 @[48rem]:gap-4 @[48rem]:grid-cols-[minmax(0,1fr)_24rem]">
            <Summary view={view} />
            <Answer view={view} />
          </div>
        )}
      </KeepRoom>
    </ErrorBoundary>
  )
}

/** Four weeks after "Do it": what it did. */
function CheckCard({ stage }: { stage: Extract<ReviewStage, { kind: 'check' }> }) {
  const close = useCloseCheck()
  const { review, change, check } = stage
  const words = changeWords(change)
  return (
    <Card className="flex max-w-[44rem] flex-col gap-1">
      <p className="section-label">Tried since {formatDate(review.day)}</p>
      <div className="flex items-center gap-2.5">
        <p className="min-w-0 flex-1 text-lead font-semibold text-fg">{words.charAt(0).toUpperCase() + words.slice(1)}</p>
        <TonePill tone={OUTCOME_TONE[check.outcome]} className="shrink-0">{OUTCOME_WORDS[check.outcome]}</TonePill>
      </div>
      {check.outcome === 'not_done' && <p className="text-meta text-fg-2">No week since had half its sets or fewer, so there is nothing to compare.</p>}
      {check.words && <p className="text-meta tabular-nums text-fg-2">{change.kind === 'easy' ? `${change.exercise}: ` : ''}{check.words}</p>}
      <div className="mt-2"><Button loading={close.isPending} onClick={() => close.mutate({ id: review.id, outcome: check.outcome })} tip="OK: close it and keep the result">OK</Button></div>
    </Card>
  )
}

/** First on Results: the review when it is due, or the answer of the last change. Nothing on any other day. */
export function BlockReviewTop() {
  const { stage, last, isLoading, isError } = useReviewStage()
  if (stage?.kind === 'due') return <BlockReviewCard last={last} room="training:review" />
  return (
    <KeepRoom ids="training:review" loading={isLoading} remember={!isError} first="none" skeleton={ROOM}>
      {stage?.kind === 'check' && <CheckCard stage={stage} />}
    </KeepRoom>
  )
}

/** The quiet line, in its sentences: a phone breaks it between them. */
function lineOf(stage: ReviewStage): string[] {
  if (stage.kind === 'soon') return [`First review after ${FIRST_REVIEW_WEEKS} weeks with sessions.`, `${stage.weeks} so far.`]
  if (stage.kind === 'wait') return [`Next review ${formatDate(stage.next)}`]
  if (stage.kind !== 'trying') return []
  return [
    `Trying since ${formatDate(stage.review.day)}: ${changeWords(stage.change)}.`,
    stage.sessions == null ? `Check on ${formatDate(stage.checkOn)}.` : `Too early to tell: ${stage.sessions} ${stage.sessions === 1 ? 'session' : 'sessions'} since.`,
  ]
}

/** The end of Results on every other day: one quiet line, and the review itself when it is asked for early. */
export function BlockReviewLine() {
  const { stage, last, isLoading, isError } = useReviewStage()
  // Closing the review makes a new one the last: it folds by itself.
  const [openAfter, setOpenAfter] = useState<string | null>(null)
  const open = last != null && openAfter === last.id
  const line = stage ? lineOf(stage) : []
  return (
    <KeepRoom ids="training:reviewLine" loading={isLoading} remember={!isError} first="none" className="flex flex-col gap-3">
      {line.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-1 text-meta tabular-nums text-fg-muted">
          {line.map(x => <span key={x}>{x}</span>)}
          {stage?.kind === 'wait' && last && (
            <button type="button" aria-expanded={open} onClick={() => setOpenAfter(open ? null : last.id)} className="btn-ghost btn-sm text-meta" title={open ? 'Hide the review' : 'See now: the review, before its day'}>
              {open ? 'Hide' : 'See now'}
            </button>
          )}
        </p>
      )}
      {open && stage?.kind === 'wait' && <BlockReviewCard last={last} room="training:review:now" />}
    </KeepRoom>
  )
}
