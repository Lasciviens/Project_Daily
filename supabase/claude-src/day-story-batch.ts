// ─────────────────────────────────────────────────────────────────────────────
//  The `claude` function · the day story's batch (phase 3, migration 226)
//
//  The weekly report's two steps (batch.ts), for one day:
//    makeDayStory     — the morning timer (pg_cron `lascis-ai-day-story`, 20 past the hour from 02 to 08 UTC; code acts
//                       from 04 to 10 Oslo) writes YESTERDAY once the phone has synced the day (a health row posted after
//                       midnight; from 09:00 with what is there). The day's facts are code (day-facts.ts); a day with
//                       too little recorded is skipped with no call and no cost; else ONE request at the batch price,
//                       reserved against the budget before it is sent, and the story row (`queued`) holding the batch id.
//                       The app's Write / Write again (`{ action: 'story_make', day, anyway? }`) writes a day from
//                       yesterday back 30 days, at most 5 a day; `anyway` writes a thin day too ("Write anyway").
//    checkDayStories  — rides the 15-minute `report_check`: when the batch ended, read the one result line (found by the
//                       exact `custom_id` = the ledger row's id), delete the batch at Anthropic right away, check the text
//                       (`readDayStory`), save it, correct the ledger row to the real cost at the batch price. The owner's
//                       scheduled story is then announced once (a notice from the story's id only, 07:00-22:00).
//
//  A failure never loops: a scheduled day is tried once (its row stops the next run, a failed one included), a check only
//  repeats asking while Anthropic has not finished, and past 26 hours the story is given up. One exception: a scheduled
//  story whose answer failed our check is sent ONCE more (`facts.retried`, a new reservation behind every wall; owner-critic,
//  13.12.2026), never a second time and never for a refusal or a cut-off. A failure writes no notice
//  (a nightly failure push would nag): the card says why and offers Try again. The model's text is data: it is checked,
//  never repaired, and nothing it says is an id, an address or a target. The batch id comes only from the story row.
// ─────────────────────────────────────────────────────────────────────────────

import type { CallRow } from './ledger.ts'
import type { ModelAnswer, StoryCheckReply, StoryMakeReply } from './types.ts'
import { costOf, worstCostOf } from './prices.ts'
import {
  callerDailyCap, cutChars, errorPlace, hideSecrets, LIMITS, ownValue, rateCapProblem, reservationBudgetProblem, settingsFor, trimForLog, trimText, TEXT_LOG_MAX_BYTES,
} from './guard.ts'
import { readGate, readSettingRows, reserveCall, writeCall } from './ledger.ts'
import { scrubErrorText } from './job-dev-drafts.ts'
import { buildRequest, gateScopeOf, type RunContext } from './run.ts'
import { answerProblem, BATCH_GIVE_UP_MS, BATCH_NO_ID_MS, BATCH_REQUEST_MS, BATCH_STATUS_MS, CLAIM_MS, FAILURE_MAX, ledgerRow, letGoOfBatch, MAY_BE_BILLED } from './batch.ts'
import { patchCall } from './report-store.ts'
import { realDay } from './chat-tools.ts'
import { osloDay, osloMidnight, pushWindowOpen } from './week-facts.ts'
import { dayFactsText, enoughForStory, mealsOnlyDay, mealsOnlyText, shortDay, STORY_LIMITS, storyDayAllowed, storyWindow } from './day-facts.ts'
import { daySynced, readDayFacts } from './day-data.ts'
import { DAY_STORY_JOB, readDayAnswer, storyRetryNote } from './job-day-story.ts'
import {
  claimStory, claimStoryPush, countAppMakes, dropUnsentStory, findStory, insertStory, patchStory, pendingStoryPushes, putAiMealNames, queuedStories, releaseStaleStoryClaims, remakeStory,
  type StoryRow,
} from './day-story-store.ts'

/** What a skipped day says on its card. */
export const TOO_LITTLE = 'Too little recorded for notes.'
/** What a story row's `failure` says when the batch could not be queued or its id not kept: the browser reads `failure`, so
 *  it is only ever one of our own sentences (guardian, 13.12.2026), never Anthropic's or the network's words; the ledger
 *  row (never browser-written, scrubbed) keeps the detail. */
export const STORY_NOT_QUEUED = 'The batch could not be queued at Anthropic, so the notes were not written. Try again later.'
export const STORY_ID_LOST = 'The batch\'s id could not be saved, so it was cancelled at Anthropic.'

/** The last guard on every `failure` written: secrets hidden, secret-shaped text scrubbed, cut to the column's limit. */
function storyFailure(ctx: RunContext, message: string): string {
  return cutChars(scrubErrorText(hideSecrets(message, ctx.secrets), FAILURE_MAX), FAILURE_MAX)
}

/** The day's reads; when every one failed, nothing is queued. */
const DAY_SECTIONS = ['sleep', 'body', 'food', 'work', 'workouts', 'tasks', 'free_time', 'words']

// ── Step 1: make ────────────────────────────────────────────────────────────

export async function makeDayStory(ctx: RunContext, body: Record<string, unknown>): Promise<StoryMakeReply> {
  const job = DAY_STORY_JOB
  const scheduled = ctx.caller === 'schedule'
  if (!job.callers.includes(ctx.caller)) return { ok: false, queued: false, reason: 'bad_input', message: `"${job.title}" can't be started from here.`, day: null }
  const now = ctx.now()
  // Which day: the timer's is always yesterday in Oslo, worked out here (a schedule request never names one); the app's
  // is a real day from yesterday back 30 days (today is not over).
  let day: string
  let lastTry = true
  if (scheduled) {
    const window = storyWindow(now)
    if (!window) return { ok: true, queued: false, skipped: 'not_the_time', day: null }
    day = window.day
    lastTry = window.lastTry
  } else {
    const asked = realDay(ownValue(body, 'day'))
    if (!asked || !storyDayAllowed(asked, now)) {
      return { ok: false, queued: false, reason: 'bad_input', message: `Notes can be written for a day from yesterday back to ${STORY_LIMITS.daysBack} days ago.`, day: asked }
    }
    day = asked
  }
  const anyway = !scheduled && ownValue(body, 'anyway') === true
  const madeBy: 'schedule' | 'app' = scheduled ? 'schedule' : 'app'

  // A day's row: the second timer run (or the second tick of the hour) finds it and stops; a failed scheduled day is not
  // retried by the timer (no loop). The button may write any day again that is not being written.
  const existing = await findStory(ctx.adminDb, ctx.userId, day)
  if (existing === undefined) return { ok: false, queued: false, reason: 'error', message: 'The day\'s notes could not be read, so nothing was queued. Try again in a moment.', day }
  if (existing?.status === 'queued') return { ok: true, queued: false, skipped: 'already_queued', story_id: existing.id, day }
  if (existing && scheduled) return { ok: true, queued: false, skipped: 'already_made', story_id: existing.id, day }

  // "Once the day's data has synced": the timer waits for a health row posted after midnight, until its last tries.
  const synced = await daySynced(ctx.adminDb, ctx.userId, day)
  if (scheduled && !synced && !lastTry) return { ok: true, queued: false, skipped: 'waiting_for_sync', day }

  // The app's wall: at most 5 a day, counted from the ledger's day_story rows by caller app since Oslo midnight.
  if (!scheduled) {
    const made = await countAppMakes(ctx.userDb, ctx.userId, osloMidnight(osloDay(now)).toISOString())
    if (made === null) return { ok: false, queued: false, reason: 'error', message: 'The AI usage could not be read, so nothing was queued. Try again in a moment.', day }
    if (made >= STORY_LIMITS.appMakesPerDay) return { ok: false, queued: false, reason: 'busy', message: `At most ${STORY_LIMITS.appMakesPerDay} writes a day can be made from the app. Try again tomorrow.`, day }
  }

  // The ledger row of a make that stops before anything is queued (no tokens, the reason). The timer's try that ended on
  // a switch or a missing key is recorded on the day's row, so the next run of the morning knows it ended here; a brief
  // database error (`error`) writes no row, so the next tick in the window tries the day again (review, 14.12.2026).
  // Never a notice.
  const stop = async (reason: 'off' | 'not_configured' | 'error' | 'budget', message: string, model: string): Promise<StoryMakeReply> => {
    const row = ledgerRow(ctx, model, job)
    row.outcome = reason
    row.error = cutChars(message, FAILURE_MAX)
    const problem = await writeCall(ctx.adminDb, row)
    if (problem) ctx.report(`a call was not written to the ledger: ${problem}`)
    let storyId: string | undefined
    if (scheduled && !existing && reason !== 'error') {
      storyId = ctx.newId()
      const added = await insertStory(ctx.adminDb, { id: storyId, user_id: ctx.userId, day, made_by: 'schedule', status: 'failed', facts: {}, failure: storyFailure(ctx, message), ready_at: ctx.now().toISOString() })
      if (added !== 'ok') { ctx.report('the failed day could not be recorded'); storyId = undefined }
    }
    return { ok: false, queued: false, reason, message, ...(storyId ? { story_id: storyId } : {}), day }
  }

  const gate = await readGate(ctx.userDb, job.name, gateScopeOf(ctx))
  if (!gate) {
    ctx.report('the usage could not be read, so nothing was queued')
    return { ok: false, queued: false, reason: 'error', message: 'The AI usage could not be read, so nothing was queued. Try again in a moment.', day }
  }
  const tooMany = rateCapProblem(gate, ctx.caller)
  if (tooMany) return { ok: false, queued: false, reason: 'busy', message: tooMany, day }
  const stored = await readSettingRows(ctx.userDb, ctx.userId, job.name)
  if (!stored) return stop('error', 'Your AI settings could not be read, so nothing was queued. Try again in a moment.', job.defaults.model)
  const settings = settingsFor(job, stored.account, stored.job)
  if (!settings.aiEnabled) return stop('off', 'All AI is switched off in Developer → AI → Settings.', settings.model)
  if (!settings.enabled) return stop('off', `"${job.title}" is switched off in Developer → AI → Settings.`, settings.model)
  if (!ctx.provider) return stop('not_configured', 'AI is not set up yet: the server has no API key for it.', settings.model)

  // AI last: the facts come first, from the database, by code.
  const facts = await readDayFacts(ctx.adminDb, ctx.userId, day, synced)
  if (DAY_SECTIONS.every(s => facts.unreadable.includes(s))) return stop('error', 'The day could not be read from the database, so nothing was queued.', settings.model)

  // A thin day (owner, 13.12.2026: "Skip it, offer "Write anyway""): no notes; the card offers Write anyway. One with
  // eaten meals still asks for the meals' names (meals only: a small request behind every wall below); one without has
  // no call and no cost.
  const mealsOnly = mealsOnlyDay(facts, anyway)
  if (!enoughForStory(facts) && !anyway && !mealsOnly) {
    const nowIso = ctx.now().toISOString()
    const factsJson = facts as unknown as Record<string, unknown>
    let storyId: string
    if (existing) {
      if (!(await remakeStory(ctx.adminDb, ctx.userId, existing, { made_by: madeBy, status: 'skipped', facts: factsJson, failure: TOO_LITTLE, nowIso }))) {
        return { ok: false, queued: false, reason: 'error', message: 'The notes could not be saved. Try again in a moment.', day }
      }
      storyId = existing.id
    } else {
      storyId = ctx.newId()
      const added = await insertStory(ctx.adminDb, { id: storyId, user_id: ctx.userId, day, made_by: madeBy, status: 'skipped', facts: factsJson, failure: TOO_LITTLE, ready_at: nowIso })
      if (added === 'exists') return { ok: true, queued: false, skipped: 'already_queued', day }
      if (added === 'error') return { ok: false, queued: false, reason: 'error', message: 'The notes could not be saved. Try again in a moment.', day }
    }
    return { ok: true, queued: false, skipped: 'too_little', story_id: storyId, day }
  }

  // A thin day (or Write anyway) is told to be as long as its facts allow, never padded to 150 words.
  // A short timeline too (review, 14.12.2026): the length follows the facts.
  const short = shortDay(facts, anyway)
  const userText = mealsOnly ? mealsOnlyText(facts) : dayFactsText(facts)
  const request = buildRequest(job, settings, userText, settings.thinking)
  // The most this request could cost, at the batch price: held against the budget before anything is sent.
  const worstCost = worstCostOf(request.model, request.instructions.length + request.userText.length, request.maxOutputTokens, 'batch')
  // What the model reads is saved with the facts: the Diary card shows it as "Text sent".
  // `shape: 'notes'`: the answer is the day's notes, meal names and placements (Diary v2), not a story (the card tells them apart).
  const factsJson = { ...facts, sent_text: userText, short, shape: 'notes', ...(mealsOnly ? { meals_only: true } : {}) } as unknown as Record<string, unknown>

  // The row first: the unique (user, day) key is what stops two makes of one day at the same moment.
  let storyId = ctx.newId()
  if (existing) {
    if (!(await remakeStory(ctx.adminDb, ctx.userId, existing, { made_by: madeBy, status: 'queued', facts: factsJson, failure: null, nowIso: now.toISOString() }))) {
      return { ok: true, queued: false, skipped: 'already_queued', story_id: existing.id, day }
    }
    storyId = existing.id
  } else {
    const added = await insertStory(ctx.adminDb, { id: storyId, user_id: ctx.userId, day, made_by: madeBy, status: 'queued', facts: factsJson })
    if (added === 'exists') return { ok: true, queued: false, skipped: 'already_queued', day }
    if (added === 'error') return { ok: false, queued: false, reason: 'error', message: 'The notes could not be saved, so nothing was queued. Try again in a moment.', day }
  }
  // A failed rewrite keeps the good story's text and its time (review, 14.12.2026).
  const fail = (message: string) => patchStory(ctx.adminDb, ctx.userId, storyId, { status: 'failed', failure: storyFailure(ctx, message), ...(existing?.content ? {} : { ready_at: ctx.now().toISOString() }) }, true)
  // The timer's own row, before anything was reserved or sent: a brief error or a full minute leaves no row behind, so
  // the next tick of the window tries the day again (never a loop: the window ends at 10:59 Oslo).
  const unsent = async (message: string): Promise<{ story_id?: string }> => {
    if (scheduled && !existing && (await dropUnsentStory(ctx.adminDb, ctx.userId, storyId))) return {}
    await fail(message)
    return { story_id: storyId }
  }

  const reservation = await reserveCall(ctx.adminDb, {
    userId: ctx.userId, job: job.name, caller: ctx.caller, mode: 'batch', provider: ctx.providerName, model: request.model,
    effort: request.effort, instructionsVersion: job.version, worstCostUsd: worstCost,
    budgetUsd: settings.monthlyBudgetUsd, jobBudgetUsd: settings.jobBudgetUsd,
    perMinute: LIMITS.callsPerMinute, perDay: LIMITS.callsPerDay, callerPerDay: callerDailyCap(ctx.caller),
  })
  if (!reservation) {
    ctx.report('the budget could not be reserved, so nothing was queued')
    const left = await unsent('The AI budget could not be checked, so nothing was queued.')
    return { ok: false, queued: false, reason: 'error', message: 'The AI budget could not be checked, so nothing was queued. Try again in a moment.', ...left, day }
  }
  if (reservation.kind === 'busy') {
    const left = await unsent('Too many AI calls at the moment, so nothing was queued.')
    return { ok: false, queued: false, reason: 'busy', message: `That is more than ${LIMITS.callsPerMinute} AI calls in a minute, ${LIMITS.callsPerDay} today, or ${callerDailyCap(ctx.caller)} in 24 hours. Wait a moment and try again.`, ...left, day }
  }
  if (reservation.kind === 'budget') {
    const message = reservationBudgetProblem(settings, job.title)
    await fail(message)
    return { ok: false, queued: false, reason: 'budget', message, story_id: storyId, day }
  }
  const callId = reservation.id
  await patchStory(ctx.adminDb, ctx.userId, storyId, { call_id: callId }, true)

  // One batch, one request: its custom_id is the ledger row's id (unique per submission, nothing of the owner's in it).
  const started = Date.now()
  let submitted
  try {
    submitted = await ctx.provider.submitBatch([{ customId: callId, request }], BATCH_REQUEST_MS)
  } catch (error) {
    ctx.report(`the provider part threw: ${errorPlace(error)}`)
    submitted = { ok: false as const, kind: 'unknown' as const, status: null, message: 'The batch could not be queued: the AI call failed unexpectedly.', detail: '', requestId: null, sent: null }
  }
  if (!submitted.ok) {
    const message = hideSecrets(submitted.message, ctx.secrets)
    await fail(STORY_NOT_QUEUED)
    const patch: Partial<CallRow> = {
      outcome: 'error', stop_reason: 'batch_not_queued', error: cutChars(hideSecrets(settings.logText ? `${submitted.message} ${submitted.detail}`.trim() : submitted.message, ctx.secrets), FAILURE_MAX),
      duration_ms: Math.max(0, Date.now() - started),
      ...(MAY_BE_BILLED.includes(submitted.kind) ? {} : { cost_usd: 0 }),
    }
    const problem = await patchCall(ctx.adminDb, ctx.userId, callId, patch)
    if (problem) ctx.report(`a call could not be finished in the ledger (it stays at its reserved cost): ${problem}`)
    return { ok: false, queued: false, reason: 'failed', message, story_id: storyId, day }
  }
  if (!(await patchStory(ctx.adminDb, ctx.userId, storyId, { batch_id: submitted.batchId }, true))) {
    // A batch nobody can find again is cancelled at once and never read ("delete right after"); the story says why.
    ctx.report('the story batch was queued but its id could not be saved, so it was cancelled at Anthropic')
    const gone = await letGoOfBatch(ctx, submitted.batchId)
    if (!gone.batch_deleted_at) ctx.report(`the story batch was not deleted: ${gone.batch_delete_note ?? 'no reason'}`)
    await fail(STORY_ID_LOST)
    const problem = await patchCall(ctx.adminDb, ctx.userId, callId, { outcome: 'error', stop_reason: 'batch_cancelled', error: 'The batch id could not be saved.' })
    if (problem) ctx.report(`a call could not be finished in the ledger (it stays at its reserved cost): ${problem}`)
    return { ok: false, queued: false, reason: 'failed', message: 'The notes could not be saved after they were queued, so they were cancelled. Try again in a moment.', story_id: storyId, day }
  }
  // The text log of the reserved row, while the owner keeps it on. The row stays 'pending' (counted at its worst case).
  const logPatch: Partial<CallRow> = {
    effort: request.effort, stop_reason: 'batch_queued', duration_ms: 0,
    ...(settings.logText ? { request: trimForLog({
      model: request.model, effort: request.effort, max_output_tokens: request.maxOutputTokens, instructions_version: job.version,
      instructions: request.instructions, user_text: request.userText, thinking: request.thinking, mode: 'batch',
    }, TEXT_LOG_MAX_BYTES) } : {}),
  }
  const problem = await patchCall(ctx.adminDb, ctx.userId, callId, logPatch)
  if (problem) ctx.report(`a batch's ledger row could not be updated: ${problem}`)
  return { ok: true, queued: true, story_id: storyId, day }
}

// ── Step 2: check ───────────────────────────────────────────────────────────

export async function checkDayStories(ctx: RunContext): Promise<StoryCheckReply> {
  if (!ctx.provider) return { ok: false, message: 'AI is not set up yet: the server has no API key for it.' }
  const now = ctx.now()
  await releaseStaleStoryClaims(ctx.adminDb, ctx.userId, new Date(now.getTime() - CLAIM_MS).toISOString())
  const queued = await queuedStories(ctx.adminDb, ctx.userId)
  if (!queued) return { ok: false, message: 'The day notes could not be read. Try again in a moment.' }
  const tally = { checked: 0, ready: 0, failed: 0, waiting: 0, retried: 0, pushed: 0 }
  for (const story of queued) {
    if (!(await claimStory(ctx.adminDb, ctx.userId, story.id, story.created_at, now.toISOString()))) continue
    tally.checked += 1
    let outcome: 'ready' | 'failed' | 'waiting' | 'retried'
    try {
      outcome = await checkOneStory(ctx, story)
    } catch (error) {
      ctx.report(`a day story check threw: ${errorPlace(error)}`)
      outcome = 'waiting'
    }
    tally[outcome] += 1
    if (outcome === 'waiting') await patchStory(ctx.adminDb, ctx.userId, story.id, { claimed_at: null }, true, story.created_at)
  }
  tally.pushed = await pushPendingStories(ctx)
  return { ok: true, ...tally }
}

async function storyLedgerFinish(ctx: RunContext, story: StoryRow, patch: Partial<CallRow>): Promise<void> {
  if (!story.call_id) { ctx.report('a day story has no ledger row to correct'); return }
  const problem = await patchCall(ctx.adminDb, ctx.userId, story.call_id, patch)
  if (problem) ctx.report(`a call could not be finished in the ledger (it stays at its reserved cost): ${problem}`)
}

/**
 * Ends a story as failed, for good. With `keepWorstCase` the ledger row keeps the reserved cost and says how it ended. A
 * rewrite's failure keeps the good story's text and time on the row (review, 14.12.2026). No notice.
 */
async function endStory(ctx: RunContext, story: StoryRow, message: string, stopReason: string | null, keepWorstCase: boolean, facts?: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<void> {
  if (keepWorstCase) await storyLedgerFinish(ctx, story, { outcome: 'error', stop_reason: stopReason, error: cutChars(message, FAILURE_MAX) })
  await patchStory(ctx.adminDb, ctx.userId, story.id, {
    ...extra, status: 'failed', failure: storyFailure(ctx, message), claimed_at: null, ...(story.content ? {} : { ready_at: ctx.now().toISOString() }), ...(facts ? { facts } : {}),
  }, true, story.created_at)
}

/**
 * Ends a thin day's meals-only request: the row is `skipped` with the thin day's sentence again (the card offers Write
 * anyway for the notes); the earlier text, if any, stays. No notice. 'ready' when it is saved (the meals were the job).
 */
async function endThinDay(ctx: RunContext, story: StoryRow, facts: Record<string, unknown>): Promise<'ready' | 'failed'> {
  const saved = await patchStory(ctx.adminDb, ctx.userId, story.id, {
    status: 'skipped', failure: TOO_LITTLE, facts, claimed_at: null, push_due: false, ...(story.content ? {} : { ready_at: ctx.now().toISOString() }),
  }, true, story.created_at)
  if (!saved) ctx.report('a thin day\'s meal names were read but its row could not be saved')
  return saved ? 'ready' : 'failed'
}

/** At most this many refused answers are kept on a story (server-written, to tune the checks on real answers). */
const REFUSED_KEPT = 2
const REFUSED_TEXT_MAX = 2_600

/** The facts with this refused answer added: our own reason (English) and the model's text, capped, the last two only. */
function withRefused(story: StoryRow, problem: string, text: string): Record<string, unknown> {
  const earlier = Array.isArray(story.facts.refused) ? (story.facts.refused as unknown[]).filter(r => r && typeof r === 'object') : []
  return { ...story.facts, refused: [...earlier, { problem: cutChars(problem, FAILURE_MAX), text: cutChars(text, REFUSED_TEXT_MAX) }].slice(-REFUSED_KEPT) }
}

async function checkOneStory(ctx: RunContext, story: StoryRow): Promise<'ready' | 'failed' | 'waiting' | 'retried'> {
  const provider = ctx.provider
  if (!provider) return 'waiting'
  const age = ctx.now().getTime() - Date.parse(story.created_at)
  const tooOld = Number.isFinite(age) && age > BATCH_GIVE_UP_MS
  // Whether the batch was already let go of (after its results were read): an error path lets go of it otherwise.
  let released = false
  const letGo = async (ended: boolean): Promise<void> => {
    if (!story.batch_id || released) return
    released = true
    const gone = await letGoOfBatch(ctx, story.batch_id, ended)
    if (!gone.batch_deleted_at) ctx.report(`a day story's batch was not deleted: ${gone.batch_delete_note ?? 'no reason'}`)
  }
  // Delete right after, on an error path too: cancelled first when it has not ended.
  const giveUp = async (message: string, stopReason: string): Promise<'failed'> => { await letGo(false); await endStory(ctx, story, message, stopReason, true); return 'failed' }
  if (!story.batch_id) return age > BATCH_NO_ID_MS || tooOld ? giveUp('The batch was never registered, so there is nothing to read.', 'batch_not_registered') : 'waiting'
  const status = await provider.batchStatus(story.batch_id, BATCH_STATUS_MS)
  if (!status.ok) return tooOld ? giveUp('Anthropic could not be asked about the batch for more than a day.', 'batch_unreachable') : 'waiting'
  if (status.status !== 'ended') return tooOld ? giveUp('The batch did not end within a day.', 'batch_expired') : 'waiting'
  const results = await provider.batchResults(story.batch_id, BATCH_REQUEST_MS)
  if (!results.ok) return tooOld ? giveUp('The results could not be read for more than a day.', 'batch_unreachable') : 'waiting'
  // Read: the batch is deleted at Anthropic now (owner: "delete right after").
  await letGo(true)
  // Lines come in any order: ours is found by its custom_id, compared exactly. Others are ignored.
  const line = results.lines.find(l => l.customId === story.call_id)
  if (!line || !story.call_id) return giveUp('The batch ended without a result for these notes.', 'batch_no_result')
  if (line.kind !== 'succeeded') {
    const word = line.kind === 'errored' ? 'failed' : line.kind === 'expired' ? 'expired before it was answered' : 'was cancelled'
    return giveUp(`The batch request ${word}.`, `batch_${line.kind}`)
  }
  const answer: ModelAnswer = line.answer
  const stored = await readSettingRows(ctx.userDb, ctx.userId, DAY_STORY_JOB.name)
  const logText = stored ? settingsFor(DAY_STORY_JOB, stored.account, stored.job).logText : false
  const failure = answerProblem(answer)
  const read = failure ? null : readDayAnswer(answer.text, story.sent_text)
  const parts = read && read.ok ? read.answer : null
  // Each part stands alone (a failed part drops only itself): the meal names are saved whatever the notes did. Never
  // over a name the owner gave (meal_names_put_ai keeps those).
  if (parts && parts.meals.length) await putAiMealNames(ctx.adminDb, ctx.userId, story.day, parts.meals, ctx.report)
  const bad = failure ?? (read && !read.ok ? `The model's answer could not be used: ${read.problem}.` : parts?.notesProblem ? `The notes could not be used: ${parts.notesProblem}.` : null)
  // The row's words are our own: answerProblem's third sentence names the provider's stop reason, which stays in the ledger.
  const rowFailure = answer.ending === 'refused' ? 'The model declined to write the notes.' : answer.ending === 'cut_off' ? 'The answer was cut off at its length limit.'
    : failure ? 'The model stopped in a way this app does not handle yet.' : bad
  // The real numbers, at the batch price. A model that is not on the price list is charged as the dearest one.
  const price = costOf(answer.usage, answer.servedModel ?? DAY_STORY_JOB.defaults.model, 'batch')
  const real: Partial<CallRow> = {
    served_model: answer.servedModel, request_id: answer.requestId, stop_reason: answer.stopReason,
    input_tokens: answer.usage.inputTokens, cache_read_tokens: answer.usage.cacheReadTokens,
    cache_write_5m_tokens: answer.usage.cacheWrite5mTokens, cache_write_1h_tokens: answer.usage.cacheWrite1hTokens,
    output_tokens: answer.usage.outputTokens, thinking_tokens: answer.usage.thinkingTokens, long_prompt: price.longPrompt,
    cost_usd: price.costUsd, duration_ms: Number.isFinite(age) ? Math.max(0, Math.round(age)) : 0,
    ...(logText ? { response: trimForLog({ text: answer.text, ...(answer.refusal ? { refusal: answer.refusal } : {}) }, TEXT_LOG_MAX_BYTES), thinking: answer.thinking ? trimText(answer.thinking, TEXT_LOG_MAX_BYTES) : null } : {}),
  }
  if (bad || !parts) {
    // The model answered, so it was billed: the row gets the real cost, and the story fails (no notice).
    await storyLedgerFinish(ctx, story, { ...real, outcome: answer.ending === 'refused' ? 'refused' : answer.ending === 'cut_off' ? 'cut_off' : 'invalid', error: cutChars(hideSecrets(bad ?? 'unusable', ctx.secrets), FAILURE_MAX) })
    const kept = withRefused(story, rowFailure ?? 'The answer could not be used.', answer.text)
    // The owner's scheduled story gets one more try when the answer failed our check or was cut off (owner-critic and the
    // review, 13-14.12.2026): a new request with one fixed sentence naming the check, reserved and walled like the first;
    // never a second retry, never for a refusal.
    const retryable = (!failure || answer.ending === 'cut_off') && story.made_by === 'schedule' && !story.retried
    if (retryable && (await retryStory(ctx, story, failure ?? bad ?? '', kept))) return 'retried'
    // A thin day's meals-only request that failed: the day stays a thin day (skipped, Write anyway), never "failed".
    if (story.facts.meals_only === true) return endThinDay(ctx, story, kept)
    // The placements are the notes' part of the row: kept on a first write (a rewrite keeps the good notes' own).
    await endStory(ctx, story, rowFailure ?? 'The answer could not be used.', null, false, kept, parts && !story.content ? { placements: parts.placements } : {})
    return 'failed'
  }
  await storyLedgerFinish(ctx, story, { ...real, outcome: 'ok', error: null })
  // A thin day's meals-only request: its meals are named (above); the day itself stays skipped, Write anyway on the card.
  if (story.facts.meals_only === true) return endThinDay(ctx, story, { ...story.facts, named: parts.meals.length, dropped: parts.dropped })
  // The notes, one a line (the card draws each line as a note); what was dropped is counted for tuning the checks.
  const text = parts.notes.join('\n')
  const facts = { ...story.facts, named: parts.meals.length, dropped: parts.dropped }
  // The notice is owed only for the owner's scheduled story (a rewrite from the app is never announced); it goes from 07:00.
  // Only now does a rewrite's earlier text move to "Earlier version" (review, 14.12.2026: never hidden by a failed rewrite).
  const earlier = story.content && story.content !== text ? { previous_content: story.content, previous_ready_at: story.ready_at } : {}
  if (!(await patchStory(ctx.adminDb, ctx.userId, story.id, { ...earlier, status: 'ready', content: text, placements: parts.placements, facts, failure: null, ready_at: ctx.now().toISOString(), claimed_at: null, push_due: story.made_by === 'schedule' && !!ctx.push }, true, story.created_at))) {
    // Never "waiting": the batch is already deleted, a second read would find nothing.
    ctx.report('a finished day story could not be saved (it was made again meanwhile, or the write failed)')
    await endStory(ctx, story, 'The notes were written but could not be saved.', null, false)
    return 'failed'
  }
  return 'ready'
}

/**
 * Sends a scheduled story's request once more, from the same text the first try read (`facts.sent_text`) plus one fixed
 * sentence naming the check that failed (`storyRetryNote`, our words from a closed list), behind the same walls: the
 * master switch and the job's switch, the rate caps, the budget (a new reservation at the batch price). The retry is the
 * timer's story going on, so its ledger row is caller `schedule` even when the Batches button ran the check: it never
 * uses up the app's 5 a day. The story stays queued with the new ledger row and batch, `facts.retried` and the first
 * call's id (`earlier_call_ids`, so the card shows both costs), and a new `created_at`. The checks still read the text
 * sent first (`sent_text`), so the retry sentence adds no number. False when any wall stops it: the story then fails.
 */
async function retryStory(ctx: RunContext, story: StoryRow, failed: string, facts: Record<string, unknown>): Promise<boolean> {
  const job = DAY_STORY_JOB
  if (!ctx.provider || !story.sent_text) return false
  const gate = await readGate(ctx.userDb, job.name, gateScopeOf(ctx))
  if (!gate || rateCapProblem(gate, ctx.caller)) return false
  const stored = await readSettingRows(ctx.userDb, ctx.userId, job.name)
  if (!stored) return false
  const settings = settingsFor(job, stored.account, stored.job)
  if (!settings.aiEnabled || !settings.enabled) return false
  const request = buildRequest(job, settings, `${story.sent_text}${storyRetryNote(failed)}`, settings.thinking)
  const worstCost = worstCostOf(request.model, request.instructions.length + request.userText.length, request.maxOutputTokens, 'batch')
  const reservation = await reserveCall(ctx.adminDb, {
    userId: ctx.userId, job: job.name, caller: 'schedule', mode: 'batch', provider: ctx.providerName, model: request.model,
    effort: request.effort, instructionsVersion: job.version, worstCostUsd: worstCost,
    budgetUsd: settings.monthlyBudgetUsd, jobBudgetUsd: settings.jobBudgetUsd,
    perMinute: LIMITS.callsPerMinute, perDay: LIMITS.callsPerDay, callerPerDay: callerDailyCap('schedule'),
  })
  if (!reservation || reservation.kind !== 'reserved') return false
  const callId = reservation.id
  let submitted
  try {
    submitted = await ctx.provider.submitBatch([{ customId: callId, request }], BATCH_REQUEST_MS)
  } catch (error) {
    ctx.report(`the provider part threw: ${errorPlace(error)}`)
    submitted = { ok: false as const, kind: 'unknown' as const, status: null, message: 'The batch could not be queued: the AI call failed unexpectedly.', detail: '', requestId: null, sent: null }
  }
  if (!submitted.ok) {
    const problem = await patchCall(ctx.adminDb, ctx.userId, callId, {
      outcome: 'error', stop_reason: 'batch_not_queued', error: cutChars(hideSecrets(submitted.message, ctx.secrets), FAILURE_MAX),
      ...(MAY_BE_BILLED.includes(submitted.kind) ? {} : { cost_usd: 0 }),
    })
    if (problem) ctx.report(`a call could not be finished in the ledger (it stays at its reserved cost): ${problem}`)
    return false
  }
  const saved = await patchStory(ctx.adminDb, ctx.userId, story.id, {
    call_id: callId, batch_id: submitted.batchId, claimed_at: null, created_at: ctx.now().toISOString(),
    facts: { ...facts, retried: true, earlier_call_ids: [...(Array.isArray(story.facts.earlier_call_ids) ? story.facts.earlier_call_ids : []), story.call_id].filter(Boolean) },
  }, true, story.created_at)
  if (!saved) {
    ctx.report('a retried story batch could not be saved, so it was cancelled at Anthropic')
    await letGoOfBatch(ctx, submitted.batchId)
    const problem = await patchCall(ctx.adminDb, ctx.userId, callId, { outcome: 'error', stop_reason: 'batch_cancelled', error: 'The batch id could not be saved.' })
    if (problem) ctx.report(`a call could not be finished in the ledger (it stays at its reserved cost): ${problem}`)
    return false
  }
  const problem = await patchCall(ctx.adminDb, ctx.userId, callId, {
    effort: request.effort, stop_reason: 'batch_queued', duration_ms: 0,
    ...(settings.logText ? { request: trimForLog({
      model: request.model, effort: request.effort, max_output_tokens: request.maxOutputTokens, instructions_version: job.version,
      instructions: request.instructions, user_text: request.userText, thinking: request.thinking, mode: 'batch', retry: true,
    }, TEXT_LOG_MAX_BYTES) } : {}),
  })
  if (problem) ctx.report(`a batch's ledger row could not be updated: ${problem}`)
  return true
}

/**
 * The notices that are owed: only from 07:00 to 22:00 Oslo time. Each is stamped before it is written, so two overlapping
 * checks write one and a failed one is not repeated. Only the owner's scheduled stories are ever owed (`push_due`), and
 * `ctx.push` is null for any other account (main.ts). The notice carries the story's id only, never its text.
 */
async function pushPendingStories(ctx: RunContext): Promise<number> {
  if (!ctx.push || !pushWindowOpen(ctx.now())) return 0
  const due = await pendingStoryPushes(ctx.adminDb, ctx.userId)
  if (!due) return 0
  let sent = 0
  for (const story of due) {
    if (!(await claimStoryPush(ctx.adminDb, ctx.userId, story.id, story.created_at, ctx.now().toISOString()))) continue
    let delivered = false
    try {
      delivered = await ctx.push({ notice: 'day_story', story: story.id })
    } catch (error) {
      ctx.report(`the push threw: ${errorPlace(error)}`)
    }
    if (delivered) sent += 1
    else ctx.report('a day story notice was not written (it is not repeated)')
  }
  return sent
}
