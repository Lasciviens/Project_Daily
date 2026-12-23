// ─────────────────────────────────────────────────────────────────────────────
//  The `claude` function · the entry point
//
//  POST /functions/v1/claude, called by the app. This is the only part that
//  touches the server itself: it reads the secrets, creates the two database
//  clients, and decides who is asking. Then it hands over:
//    { "action": "describe" }                       → describe.ts
//    { "action": "run", "job": "…", "input": { … } } → run.ts
//    { "action": "count", "input": { … } }          → run.ts (the Test bench's free token count)
//    { "action": "diagnose", "part"?: "chat" }       → diagnose.ts (the four checks; or, with part "chat", the chat's own real request)
//    { "action": "report_make" }                    → batch.ts (the weekly report: queue the batch)
//    { "action": "report_check" }                   → batch.ts (read back a queued report when its batch has ended; then suggest-batch.ts reads back the weekly suggestions' batch, and day-story-batch.ts the day stories')
//    { "action": "story_make", "day"?, "anyway"? }   → day-story-batch.ts (the Diary's day story: the morning timer writes yesterday; the app's Write names a
//                                                       day from yesterday back 30 days, `anyway: true` writes a thin day too)
//    { "action": "suggest_make" }                    → suggest-batch.ts (the app's "Look for ideas now": count the repeats and queue the weekly suggestions' batch; the Monday timer does it right after the report)
//    { "action": "chat", "conversation_id", "text", "stream" } → chat-loop.ts (Ask AI: one answer; `stream: true` answers as
//                                                       server-sent events with our own small events only, else one JSON)
//    { "action": "chat_confirm", "proposal_id", "decision", "title"?, "date"? } → chat-loop.ts (the owner's tap on a proposed write, with the edits they made on the card)
//    { "action": "chat_delete" | "chat_restore", "conversation_id" } → chat-loop.ts (delete a chat softly, and its Undo)
//    { "action": "learn_save", "call_id", "saved", "unticked", "dismissed" } → learn-save.ts (the owner saved what an AI
//                                                       answer filled: corrections against our OWN stored values)
//    { "action": "learn_decide", "run_id", "job", "decision" } → learn-save.ts (the owner's tap in Developer → AI → Learned → Tuning)
//    { "action": "learn_eval_make" }                → learn-eval.ts (Tuning's "Run the self-test now"; the Monday timer
//                                                       does it after the report and the suggestions; report_check reads it back)
//  Two kinds of caller, told apart before anything is read:
//    · the app: `Authorization: Bearer <the owner's sign-in token>`, checked with getUser and the owner list;
//    · a device function (kobo-sync, phone-gateway), which has already checked its own device secret: the header
//      `x-claude-server-key` carries a value derived from the project's service key (HMAC-SHA256 of a fixed
//      label, guard.ts; never the key itself), compared in constant time with this function's own copy. It may only `run`, and only as caller `kobo` or `phone`, acting as the owner (HEVY_USER_ID, read here,
//      never from the request), so a job runs for a device only when its `callers` list names that device.
//    · the schedule (pg_cron, migration 196): the header `x-claude-schedule-key` carries HMAC-SHA256(PUSH_CRON_SECRET,
//      "claude-schedule-v1") as hex, which the timer's SQL computes from the same secret in Vault; compared in constant
//      time with this function's own value. It may only ask for `report_make`, `report_check` and `story_make`, as caller
//      `schedule`, acting as the owner (HEVY_USER_ID), and its story day is always yesterday (code's, never the body's). The
//      app may ask for the same three (the Batches view's buttons, the Diary's Write).
//  It also hands the run the network and the name lookup a job may use to read
//  an outside page (the recipe link), since only this part touches Deno.
//
//  Platform JWT verification is OFF for this function (supabase/config.toml): the new `sb_secret_` keys are not
//  JWTs, so the platform would refuse the device path. Both paths are therefore checked here, before the body is
//  read: a request with neither a valid sign-in token of an owner-list account nor the right server key is a 401.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { ANTHROPIC_INFO, anthropicProvider } from './provider-anthropic.ts'
import { describeFunction } from './describe.ts'
import { claudeDeviceCredential, claudeScheduleCredential, deviceCaller, errorPlace, LIMITS, ownValue, parseObject, readCapped, sameSecret, SCHEDULE_ACTIONS } from './guard.ts'
import { countJob, runJob, type PushMessage, type RunContext } from './run.ts'
import type { Db } from './ledger.ts'
import { runDiagnose, runDiagnoseChat } from './diagnose.ts'
import { runPhoneAsk } from './phone-ask.ts'
import { findJob } from './jobs.ts'
import { checkReports, makeWeeklyReport } from './batch.ts'
import { checkSuggestRuns, makeWeeklySuggestions } from './suggest-batch.ts'
import { checkDayStories, makeDayStory } from './day-story-batch.ts'
import { decideTuning, reportSave } from './learn-save.ts'
import { checkEvalRuns, makeWeeklyEval } from './learn-eval.ts'
import { decideChatProposal, runChat, setChatDeleted, type ChatEvent } from './chat-loop.ts'
import type { DnsLookup, Provider } from './types.ts'

// <supabase-keys>
// Supabase's new API keys (sb_secret_… / sb_publishable_…) arrive as JSON
// dictionaries keyed by name; the legacy JWT keys are the fallback until the
// owner switches them off (docs/backend/environment.md). Same in every
// function (scripts/verify-supabase-keys.cjs).
function supabaseKey(newVar: string, legacyVar: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(newVar) ?? '{}') as Record<string, unknown>
    const key = keys.default ?? Object.values(keys)[0]
    if (typeof key === 'string' && key) return key
  } catch { /* not set or not JSON: the legacy key */ }
  return Deno.env.get(legacyVar) ?? ''
}
const serviceKey = () => supabaseKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
const publishableKey = () => supabaseKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
// </supabase-keys>

// Owner lock (security audit 10.10.2026, migration 139): this function serves
// only the owner (HEVY_USER_ID) and accounts listed in app_allowed_users (for
// example a test account). The owner never needs the table, so the check also
// works before migration 139 is applied.
async function isAppUser(userId: string): Promise<boolean> {
  if (userId === Deno.env.get('HEVY_USER_ID')) return true
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data, error } = await admin.from('app_allowed_users').select('user_id').eq('user_id', userId).maybeSingle()
  return !error && !!data
}

// The name lookup of the page fetch (page-fetch.ts): Deno's DNS question, with Deno's own errors turned into the
// neutral ones the part knows. "No such record" is an empty list. Only a missing `Deno.resolveDns`, `PermissionDenied`
// and `NotCapable` mean "this runtime has no lookup" (Supabase's Edge Runtime is not confirmed to allow it, so the
// hostname check then stands alone, said once per instance in the log); every other error fails closed.
let noLookupSaid = false
function noLookupHere(why: string): never {
  if (!noLookupSaid) { noLookupSaid = true; console.warn(`[claude] no DNS lookup here (${why}), hostname check only`) }
  throw Object.assign(new Error('no DNS lookup here'), { name: 'NoLookup' })
}
const dnsLookup: DnsLookup = async (name, type, signal) => {
  if (typeof Deno.resolveDns !== 'function') return noLookupHere('missing')
  try {
    return await Deno.resolveDns(name, type, { signal })
  } catch (e) {
    const kind = (e as Error)?.name
    if (kind === 'AbortError') throw e
    if (kind === 'PermissionDenied' || kind === 'NotCapable') return noLookupHere(kind)
    if (Deno.errors?.NotFound && e instanceof Deno.errors.NotFound) return []
    throw e
  }
}

/** A size in the unit people say it in (16 KB, 1.5 MB), for the message of the limit that was really hit. */
function sizeWords(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / 104857.6) / 10} MB` : `${Math.round(bytes / 1024)} KB`
}

// Telling the owner (217: every push is a notification row first). The database writes the notice from codes alone (the
// report's id, an allow-listed job) and the app's registry gives it its words; then push-send is asked to deliver the
// Now notices at once (its 15-minute timer would otherwise), with the secret the other timers already use. A function
// address is this project's own, never one from a request. true = the notice is there (its channel decides the push);
// nothing about an answer is logged.
async function tellOwner(db: Db, userId: string, message: PushMessage): Promise<boolean> {
  const { error } = message.notice === 'weekly_report'
    ? await db.rpc('notify_weekly_report', { p_user: userId, p_report: message.report })
    : message.notice === 'day_story'
      ? await db.rpc('notify_day_story', { p_user: userId, p_story: message.story })
      : await db.rpc('notify_ai_rolled_back', { p_user: userId, p_job: message.job })
  if (error) return false
  const secret = Deno.env.get('PUSH_CRON_SECRET') ?? ''
  const base = Deno.env.get('SUPABASE_URL') ?? ''
  if (!secret || !base) return true
  try {
    // At most 10 s (guardian, 03.12.2026): the notice is written already, and the timer delivers it if this nudge hangs.
    const res = await fetch(`${base.replace(/\/+$/, '')}/functions/v1/push-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
      body: JSON.stringify({ trigger: 'notifications' }),
      signal: AbortSignal.timeout(10_000),
    })
    await res.body?.cancel()
  } catch { /* the timer delivers it */ }
  return true
}

const ALLOWED_ORIGINS = ['https://lasciviens.github.io', 'http://localhost:5173']

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}

// 212: Anthropic rejecting the key becomes a notice under the bell (and a push, as the owner chose); Anthropic answering
// again puts that notice away. Every provider method's answer passes here (a Proxy, so a method added later is covered
// too): a 'key' failure calls `on.rejected`, an answer that went well `on.accepted` — each at most once per request, and
// awaited, so the write isn't cut off when the answer goes. The database builds and settles the notice from the service
// code alone (notify_service_problem / notify_service_settle: one indexed write, only while a notice is unread).
function watchKey(provider: Provider, on: { rejected: () => Promise<void>; accepted: () => Promise<void> }): Provider {
  let rejectedTold = false
  let acceptedTold = false
  const seen = async (answer: unknown) => {
    const ok = !!answer && typeof answer === 'object' ? (answer as { ok?: unknown }).ok : undefined
    const failed = ok === false && (answer as { kind?: unknown }).kind === 'key'
    if (failed && !rejectedTold) {
      rejectedTold = true
      await on.rejected().catch(() => {})
    } else if (ok === true && !acceptedTold) {
      acceptedTold = true
      await on.accepted().catch(() => {})
    }
    return answer
  }
  return new Proxy(provider, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        const out = value.apply(target, args)
        return out instanceof Promise ? out.then(seen) : out
      }
    },
  })
}

Deno.serve(async (req) => {
  const headers = corsHeaders(req.headers.get('origin'))
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } })

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' })

  try {
    const apiKey = Deno.env.get('ANTHROPIC_API_KEY') ?? ''
    const sessionOff = { persistSession: false, autoRefreshToken: false }
    const adminDb = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), { auth: sessionOff })

    // Who is asking, part 1: a device function. The header is the service key; any other value (or none while the
    // server has no key) is refused outright, and a request with the header never falls through to the token path.
    const serverKeyHeader = req.headers.get('x-claude-server-key')
    let device = false
    if (serverKeyHeader !== null) {
      // The header holds a value derived from the service key (never the key itself); no key set: every device is refused.
      const own = serviceKey()
      const derived = own ? await claudeDeviceCredential(own) : ''
      if (!own || !(await sameSecret(serverKeyHeader, derived))) return reply(401, { error: 'Invalid server key' })
      device = true
    }

    // Who is asking, part 1b: the timer. Its header is compared the same way. A request cannot carry both headers.
    const scheduleHeader = req.headers.get('x-claude-schedule-key')
    let schedule = false
    if (scheduleHeader !== null) {
      if (device) return reply(400, { error: 'Send one kind of server key' })
      const secret = Deno.env.get('PUSH_CRON_SECRET') ?? ''
      const derived = secret ? await claudeScheduleCredential(secret) : ''
      if (!secret || !(await sameSecret(scheduleHeader, derived))) return reply(401, { error: 'Invalid schedule key' })
      schedule = true
    }

    // Who is asking, part 2: the app. The token's own account, then the owner list.
    const authHeader = req.headers.get('authorization')
    let userId = ''
    if (device || schedule) {
      // The account a device or the timer acts as comes from this function's own environment, never from the request.
      userId = Deno.env.get('HEVY_USER_ID') ?? ''
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return reply(503, { error: 'Server not configured (HEVY_USER_ID)' })
    } else {
      if (!authHeader) return reply(401, { error: 'Missing authorization header' })
      let user: { id: string } | null = null
      let authError: { name?: string; status?: number } | null = null
      try {
        const checked = await adminDb.auth.getUser(authHeader.replace('Bearer ', ''))
        user = checked.data?.user ?? null
        authError = checked.error
      } catch {
        authError = { name: 'AuthRetryableFetchError' }
      }
      // A token the auth server refused is a 401 (the app refreshes it once). A check that could not be made at all (the
      // auth server down, the network) says nothing about the token: a 503 the app shows as it is, with no refresh.
      if (authError && (authError.name === 'AuthRetryableFetchError' || authError.status === 0 || (typeof authError.status === 'number' && authError.status >= 500))) {
        return reply(503, { error: 'Sign-in could not be checked — try again.' })
      }
      if (authError || !user) return reply(401, { error: 'Invalid token' })
      if (!(await isAppUser(user.id))) return reply(403, { error: 'forbidden' })
      userId = user.id
    }

    // What is asked: a small JSON object with an action.
    // The app may send a photo (up to LIMITS.imageRequestMaxBytes) but only to a job that takes one; every other
    // request, and every device request, stays within LIMITS.requestMaxBytes. The bigger read is only a read: the
    // size is checked again once the job is known.
    const readLimit = device ? LIMITS.requestMaxBytes : LIMITS.imageRequestMaxBytes
    const text = await readCapped(req.body, readLimit)
    if (text === null) return reply(400, { error: `The request is larger than ${sizeWords(readLimit)}` })
    const body = parseObject(text)
    if (!body) return reply(400, { error: 'The request must be a JSON object' })
    const action = ownValue(body, 'action')
    if (new TextEncoder().encode(text).length > LIMITS.requestMaxBytes) {
      const job = action === 'run' ? findJob(ownValue(body, 'job')) : null
      // A chat message may carry up to two photos (chat-loop.ts checks each one and their count); nothing else may be this big.
      if (!job?.acceptsImage && !job?.acceptsDocument && action !== 'chat') return reply(400, { error: `The request is larger than ${LIMITS.requestMaxBytes / 1024} KB` })
    }

    // A device may only run a job, as the one device it is. `describe`, `count` and `diagnose` are the app's.
    let caller: 'app' | 'kobo' | 'phone' | 'schedule' = 'app'
    if (schedule) {
      if (typeof action !== 'string' || !SCHEDULE_ACTIONS.includes(action)) return reply(400, { error: 'The schedule may only ask for "report_make", "report_check" or "story_make"' })
      caller = 'schedule'
    }
    if (device) {
      if (action !== 'run') return reply(400, { error: 'A device may only run a job' })
      const named = deviceCaller(ownValue(body, 'caller'))
      if (!named) return reply(400, { error: 'The caller must be "kobo" or "phone"' })
      caller = named as 'kobo' | 'phone'
    }

    if (action === 'describe') return reply(200, { ok: true, about: describeFunction(apiKey !== '', ANTHROPIC_INFO) })
    if (action !== 'run' && action !== 'diagnose' && action !== 'count' && action !== 'report_make' && action !== 'report_check' && action !== 'story_make' && action !== 'suggest_make' && action !== 'chat' && action !== 'chat_confirm' && action !== 'chat_delete' && action !== 'chat_restore' && action !== 'learn_save' && action !== 'learn_decide' && action !== 'learn_eval_make') return reply(400, { error: 'The action must be "describe", "run", "count", "diagnose", "report_make", "report_check", "story_make", "suggest_make", "chat", "chat_confirm", "chat_delete", "chat_restore", "learn_save", "learn_decide" or "learn_eval_make"' })
    const jobName = ownValue(body, 'job')
    if (action === 'run' && typeof jobName !== 'string') return reply(400, { error: 'A run needs the name of its job' })

    // The app's own client carries the owner's token, so row level security decides what it reads. A device has no
    // token: the service-role client reads instead, and every read of it names the user id in the query itself.
    const userDb = device || schedule ? adminDb : createClient(Deno.env.get('SUPABASE_URL')!, publishableKey(), {
      global: { headers: { Authorization: authHeader as string } }, auth: sessionOff,
    })
    const context: RunContext = {
      userId,
      caller,
      readAs: device || schedule ? 'server' : 'owner',
      userDb,
      adminDb,
      // `fetch` is handed over by name, so a test that swaps the network swaps it for the SDK too.
      provider: apiKey
        ? watchKey(anthropicProvider(apiKey, fetch), {
          rejected: async () => {
            const { error } = await adminDb.rpc('notify_service_problem', { p_user: userId, p_service: 'anthropic' })
            if (error) console.error(`[claude] the key notice was not written (${error.code ?? 'error'})`)
          },
          accepted: async () => {
            const { error } = await adminDb.rpc('notify_service_settle', { p_user: userId, p_service: 'anthropic' })
            if (error) console.error(`[claude] the key notice was not settled (${error.code ?? 'error'})`)
          },
        })
        : null,
      providerName: ANTHROPIC_INFO.name,
      page: { fetch, dnsLookup },
      // Only the owner's phone is ever pushed to: any other account's reports (a second allowed account) get no push.
      push: userId === Deno.env.get('HEVY_USER_ID') ? (message: PushMessage) => tellOwner(adminDb, userId, message) : null,
      // Kassalapp's key (the same secret food-search reads): only Ask AI's find_food uses it, in a Bearer header.
      foodKey: Deno.env.get('KASSALAPP_API_KEY') ?? '',
      secrets: [apiKey, serviceKey(), publishableKey(), Deno.env.get('PUSH_CRON_SECRET'), Deno.env.get('KASSALAPP_API_KEY')],
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      report: line => console.error(`[claude] ${line}`),
    }
    if (action === 'learn_save') return reply(200, await reportSave(context, body))
    if (action === 'learn_decide') return reply(200, await decideTuning(context, body))
    if (action === 'learn_eval_make') return reply(200, await makeWeeklyEval(context))
    if (action === 'chat_confirm') return reply(200, await decideChatProposal(context, body))
    if (action === 'chat_delete' || action === 'chat_restore') return reply(200, await setChatDeleted(context, body, action === 'chat_delete'))
    if (action === 'chat') {
      if (ownValue(body, 'stream') !== true) {
        const result = await runChat(context, body, () => {})
        return reply(200, { ok: result.event === 'done', ...result })
      }
      // Server-sent events: only our own small events, one `event:` / `data:` pair each. The app going away aborts the answer.
      const encoder = new TextEncoder()
      const abort = new AbortController()
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: ChatEvent) => {
            try { controller.enqueue(encoder.encode(`event: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`)) } catch { /* the app went away */ }
          }
          try {
            await runChat(context, body, send, abort.signal)
          } catch (error) {
            console.error(`[claude] chat failed: ${errorPlace(error)}`)
            send({ event: 'error', reason: 'error', message: 'The chat failed unexpectedly. Try again in a moment.' })
          } finally {
            try { controller.close() } catch { /* already closed */ }
          }
        },
        cancel() { abort.abort() },
      })
      return new Response(stream, { status: 200, headers: { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' } })
    }
    if (action === 'report_make') {
      const made = await makeWeeklyReport(context)
      // The weekly suggestions ride the report's timer (Monday morning). They are a watcher: a failure there is logged, never
      // changes the report's answer and never stops the report.
      if (schedule) {
        try { await makeWeeklySuggestions(context) } catch (error) { console.error(`[claude] suggestions failed: ${errorPlace(error)}`) }
        // The weekly self-test rides the same timer, after the suggestions; it is a watcher too (never stops the report).
        try { await makeWeeklyEval(context) } catch (error) { console.error(`[claude] self-test failed: ${errorPlace(error)}`) }
      }
      return reply(200, made)
    }
    if (action === 'suggest_make') return reply(200, await makeWeeklySuggestions(context))
    if (action === 'story_make') return reply(200, await makeDayStory(context, body))
    if (action === 'report_check') {
      const checked = await checkReports(context)
      let suggestions: unknown = null
      try { suggestions = await checkSuggestRuns(context) } catch (error) { console.error(`[claude] suggestions check failed: ${errorPlace(error)}`) }
      let selfTest: unknown = null
      try { selfTest = await checkEvalRuns(context) } catch (error) { console.error(`[claude] self-test check failed: ${errorPlace(error)}`) }
      // The day stories ride the same check (plan §1): a watcher too — a failure there never changes the report's answer.
      let dayStories: unknown = null
      try { dayStories = await checkDayStories(context) } catch (error) { console.error(`[claude] day story check failed: ${errorPlace(error)}`) }
      return reply(200, { ...checked, suggestions, self_test: selfTest, day_stories: dayStories })
    }
    if (action === 'diagnose') return reply(200, ownValue(body, 'part') === 'chat' ? await runDiagnoseChat(context) : await runDiagnose(context))
    if (action === 'count') return reply(200, await countJob(context, 'test_bench', ownValue(body, 'input')))
    // The phone's question has its own tools (one round, read-only): phone-ask.ts. Every other job is a plain run.
    const answer = jobName === 'phone_ask' && caller === 'phone'
      ? await runPhoneAsk(context, ownValue(body, 'input'))
      : await runJob(context, jobName as string, ownValue(body, 'input'))
    return reply(200, answer)
  } catch (error) {
    console.error(`[claude] unexpected error: ${errorPlace(error)}`)
    return reply(500, { error: 'Internal error' })
  }
})
