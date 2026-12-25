#!/usr/bin/env node
/*
 * Verification — iPhone calendars in the app, P5: the Settings card and the series sheet
 * (docs/features/icloud-import.md §5, §7). Runs the real importCardRules.ts:
 *   1. The function's answers and the marks are checked where they enter: a bad row is dropped, an unknown category
 *      reads as Other, read-only and shared are two facts, unknown skip reasons go, and no address field ever passes through.
 *   2. The tick: off is only a filter (D8, said in its tooltip), on is capped at the function's max (10) and a gone
 *      calendar can't be ticked.
 *   3. `?series=` opens only a uuid among importList's series; a repeat's next days; every answer has its words.
 * Plus static checks: importApi.ts is the import's only Supabase caller and names only the five actions and the two
 * browser RPCs; every mutation is useMutationWithFeedback; keys from qk.icloud; the category is the shared FieldSelect;
 * the sheet is a ModalShell; bringing a calendar in asks for the connect flow's fresh sign-in; the card is mounted only
 * inside the connected Apple Calendar card (Connections live in one place); P4's useSeriesAnswer keeps its shape.
 *
 *   Run:  node scripts/verify-icloud-import-card.cjs
 */
process.env.TZ = 'Europe/Oslo'
const fs = require('fs')
const path = require('path')
require('sucrase/register')
const R = require('../src/features/calendar/imports/importCardRules')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const ok = (cond, name) => eq(!!cond, true, name)
const root = path.join(__dirname, '..')
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8')
const fnSrc0 = read('supabase/functions/icloud-calendar/index.ts')

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const S = '33333333-3333-4333-8333-333333333333'
const cal = (over = {}) => ({
  id: A, name: 'Family', color: '#34c759', category: 'other', picked: false, shared: false, readOnly: false, sharedBy: null,
  area: null, gone: false, firstDone: false, items: 0, lastReadAt: null, problem: null, skipped: {}, heldRemovals: null, ...over,
})

console.log('\n== importList, checked where it enters ==')
const list = R.parseImportList({
  calendars: [
    cal({ href: 'https://p01-caldav.icloud.com/123/calendars/family/', uid: 'x', etag: '"1"' }),
    cal({ id: B, name: '  Work\u202e  shared ', category: 'banana', readOnly: true, shared: false, sharedBy: 'Kari\u0007 Nordmann', skipped: { 'too-big': 2, nope: 4, cancelled: 0 }, heldRemovals: 0 }),
    cal({ id: 'not-a-uuid' }),
    cal({ id: S, name: '' }),
  ],
  series: [
    { id: S, calendarId: A, summary: 'Swim', state: 'asked', words: 'Every week on Mon', unsupported: null,
      rule: { repeat_kind: 'weekly', days_of_week: [1], repeat_interval: null, repeat_unit: null, effective_from: '2026-11-02', repeat_until: null, repeat_count: null } },
    { id: B, calendarId: '99999999-9999-4999-8999-999999999999', summary: 'Elsewhere', state: 'asked', words: null, unsupported: null },
    { id: A, calendarId: A, summary: 'Bad state', state: 'maybe' },
  ],
  held: { out: 3 }, max: 50,
})
eq(list.calendars.map(c => c.id), [A, B], 'rows without a uuid or a name are dropped')
eq(Object.keys(list.calendars[0]).filter(k => /href|uid|etag|url/i.test(k)), [], 'no address, uid or etag passes through')
eq([list.calendars[0].color, list.calendars[1].color], ['#34C759', '#34C759'], 'the colour, upper case')
eq(list.calendars[1].name, 'Work shared', 'the name: bidi out, spaces folded')
eq(list.calendars[1].category, 'other', 'an unknown category reads as Other')
eq([list.calendars[1].shared, list.calendars[1].readOnly, list.calendars[1].sharedBy], [false, true, null], 'read-only is not shared: a calendar the account can\'t write need not be a share (no "by" without a share)')
eq(R.parseImportCalendar(cal({ shared: true, readOnly: true, sharedBy: 'Kari\u0007 Nordmann' })).sharedBy, 'Kari Nordmann', 'who shared it, cleaned')
eq(R.shareMarks(R.parseImportCalendar(cal({ shared: false, readOnly: true }))), [], 'a read-only calendar that isn\'t shared never says Shared (the card adds its Read-only pill)')
eq(list.calendars[1].skipped, { 'too-big': 2 }, 'only known skip reasons with a count')
eq(list.calendars[1].heldRemovals, null, 'no held removals: null')
eq(list.series.map(s => s.id), [S], 'series of an unknown calendar or state are dropped')
eq([list.held.out, list.max], [3, 10], 'held deletes counted; max never above 10')
eq([list.runProblem, R.parseImportList({ calendars: [], series: [], runProblem: ' Last read failed 12.12.2026 01:20 —\u202e why ' }).runProblem],
  [null, 'Last read failed 12.12.2026 01:20 — why'], 'runProblem: null when absent; cleaned text when there')
eq(R.parseImportList({ calendars: 'x', series: [] }), null, 'not the shape: null (the card says it couldn\'t read)')
eq(R.parseCalendarAnswer({ calendar: cal({ picked: true }) }).picked, true, 'importPick\'s { calendar }')
eq(R.parseCalendarAnswer({ calendars: [] }), null, '…anything else: null')

console.log('\n== A repeat\'s rule (only for its next days) ==')
const rule = (o) => ({ repeat_kind: 'weekly', days_of_week: [1, 3], repeat_interval: null, repeat_unit: null, effective_from: '2026-11-02', repeat_until: null, repeat_count: null, ...o })
eq(R.parseImportRule(rule({ days_of_week: [3, 1] })).days_of_week, [1, 3], 'weekly, its days sorted')
eq([
  rule({ days_of_week: [] }), rule({ repeat_until: '2027-01-01', repeat_count: 3 }), rule({ repeat_count: 1000 }),
  rule({ repeat_kind: 'monthly', days_of_week: [], effective_from: '2026-11-30' }), rule({ repeat_kind: 'interval', days_of_week: [], repeat_interval: 1, repeat_unit: 'day' }),
  rule({ repeat_kind: 'interval', repeat_interval: 2, repeat_unit: 'day' }), rule({ repeat_kind: 'dates' }), rule({ effective_from: '02.11.2026' }),
].map(R.parseImportRule), Array(8).fill(null), 'refused: no weekday, until and count, count > 999, a month day > 28, every 1, days on a day interval, another kind, a bad day')
eq(R.seriesNextDays(list.series[0].rule, '2026-12-07', 3), ['2026-12-07', '2026-12-14', '2026-12-21'], 'the next three Mondays from today')
eq(R.seriesNextDays(R.parseImportRule(rule({ days_of_week: [1], effective_from: '2027-01-04', repeat_count: 2 })), '2026-12-07', 5), ['2027-01-04', '2027-01-11'], 'from its first day, and only its count')
eq(R.seriesNextDays(null, '2026-12-07'), [], 'no rule: no days')
const unsup = R.parseImportSeries({ id: S, calendarId: A, summary: 'Bins', state: 'unsupported', words: 'x', unsupported: 'nth-weekday', rule: rule({}) })
eq([unsup.words, unsup.rule, R.canAccept(unsup)], [null, null, false], 'an unsupported series has no words or rule and only Decline')
eq(R.parseImportSeries({ id: S, calendarId: A, summary: 'X', state: 'unsupported' }).unsupported, 'other', 'unsupported without a key: other')
eq(R.unsupportedReason('nth-weekday'), 'a weekday by its position in the month (like the 2nd Tuesday)', 'its reason in words')
eq([R.unsupportedReason('several-days'), R.unsupportedReason('other'), R.unsupportedReason('__proto__')],
  ['each of its days lasts more than a day', 'a repeat the app has no rule for', 'a repeat the app has no rule for'], 'several days, other, never an object key')

console.log('\n== The tick (D8) and the cap ==')
const off = R.tickState(R.parseImportCalendar(cal({ picked: true })), 3, 10)
ok(off.enabled && off.tip.startsWith('Bring in') && /only hides/.test(off.tip) && /nothing is deleted/.test(off.tip), 'on: the tooltip says off only hides, nothing is deleted')
eq(R.tickState(R.parseImportCalendar(cal()), 10, 10).enabled, false, 'the 11th can\'t be ticked')
ok(/at most 10/.test(R.tickState(R.parseImportCalendar(cal()), 10, 10).tip), '…and its tooltip says why')
eq(R.tickState(R.parseImportCalendar(cal({ picked: true })), 10, 10).enabled, true, 'a picked one can always be turned off')
eq(R.tickState(R.parseImportCalendar(cal({ gone: true })), 0, 10).enabled, false, 'a calendar gone from the iPhone can\'t be ticked')
ok(/sign-in/.test(R.tickState(R.parseImportCalendar(cal()), 0, 10).tip), 'off: its tooltip says a sign-in comes first')
eq(R.pickMessage(R.parseImportCalendar(cal())), 'Family: Hidden; nothing is deleted', 'turning off says "Hidden; nothing is deleted"')
eq(R.calendarOrder([cal({ id: A, name: 'B' }), cal({ id: B, name: 'A', area: 'work' }), cal({ id: S, name: 'C', picked: true })].map(R.parseImportCalendar)).map(c => c.name),
  ['C', 'B', 'A'], 'picked first, the app\'s area calendars after the owner\'s own')
eq(R.calendarFacts(R.parseImportCalendar(cal({ picked: true, items: 1 })), x => x), ['1 item', 'first import running', 'not read yet'], 'a picked calendar\'s line before its first read')
eq(R.shareMarks(R.parseImportCalendar(cal({ shared: true, readOnly: true, sharedBy: 'Kari' }))), ['Shared', 'Read-only', 'by Kari'], 'Shared · Read-only · by X')
eq(R.skippedLines({ cancelled: 1, 'too-big': 4 }).map(l => l.count), [4, 1], 'skips, most first')

console.log('\n== ?series= and the answers ==')
eq(R.seriesFromParam(S.toUpperCase(), list)?.id, S, 'a uuid among the list\'s series opens (any case)')
eq([R.seriesFromParam(B, list), R.seriesFromParam(`${S}x`, list), R.seriesFromParam('javascript:alert(1)', list), R.seriesFromParam(S, null), R.seriesFromParam(null, list)],
  [null, null, null, null, null], 'anything else opens nothing')
for (const r of ['accepted', 'declined', 'asked', 'not_asked', 'not_picked', 'not_ours', 'gone', 'ignored']) {
  ok(R.seriesAnswerMessage(R.parseSeriesAnswer({ result: r })).length > 3, `the answer ${r} has its words`)
}
let threw = false
try { R.parseSeriesAnswer({ result: 'deleted_everything' }) } catch { threw = true }
eq(threw, true, 'an unknown answer is an error, never a success')
eq(R.parseSeriesAnswer({ result: 'accepted', planId: S.toUpperCase(), why: 'x' }).planId, S, 'planId checked as a uuid')
eq([R.heldMessage(2, true, true), R.heldMessage(1, false, false)], ['2 deletes sent to the iPhone', '1 removal kept · the items stay'], 'held: Release and Keep say what happened')
{
  const A = 'a1b2c3d4-0000-4000-8000-000000000001', B = 'a1b2c3d4-0000-4000-8000-000000000002'
  eq(R.parseHeldAnswer({ count: 2, deleted: [A.toUpperCase(), B, 'x', 7, null, A] }), { count: 2, deleted: [A, B] }, 'heldRelease: the deleted rows, ids only (checked where they enter)')
  eq(R.parseHeldAnswer({ count: 0 }), { count: 0, deleted: [] }, '…none named: nothing for the Undo')
  let threw = false
  try { R.parseHeldAnswer({ deleted: [A] }) } catch { threw = true }
  eq(threw, true, '…an answer without its count is refused')
}

console.log('\n== The marks (for P6) ==')
const marks = R.parseImportMarks([
  { entity: 'slot', entity_id: A.toUpperCase(), task_id: B, calendar_name: 'Family', calendar_color: '#ff0000', read_only: true, shared: false, calendar_id: S, hidden: true, invitees: 2, confirm_needed: true, href: 'https://x' },
  { entity: 'task', entity_id: A, calendar_id: S },
  { entity: 'plan', entity_id: 'nope', calendar_id: S },
])
eq(marks.length, 1, 'only a slot or a plan with a uuid')
eq([marks[0].entityId, marks[0].readOnly, marks[0].shared, marks[0].hidden, marks[0].invitees, marks[0].calendarColor, 'href' in marks[0]], [A, true, false, true, 2, '#FF0000', false], 'checked, no address; read-only and shared are two facts (P6)')
const idx = R.marksIndex(marks)
eq([idx.byEntity.has(`slot:${A}`), idx.byTask.has(B)], [true, true], 'by entity:id and by task')
eq(R.parseConfirmAnswer('dropped'), 'dropped', 'the confirm\'s answers')

console.log('\n== Static checks ==')
const dir = 'src/features/calendar/imports'
const files = fs.readdirSync(path.join(root, dir)).filter(f => /\.tsx?$/.test(f))
for (const f of files) {
  if (f === 'importApi.ts') continue
  ok(!/integrations\/supabase\/client/.test(read(`${dir}/${f}`)), `${f} doesn't import supabase (importApi.ts does)`)
}
const api = read(`${dir}/importApi.ts`)
eq([...api.matchAll(/call<unknown>\('(\w+)'/g)].map(m => m[1]).sort(), ['heldRelease', 'importCategory', 'importList', 'importPick', 'seriesAnswer'], 'importApi names the five actions')
eq([...api.matchAll(/supabase\.rpc\('(\w+)'/g)].map(m => m[1]).sort(), ['app_icloud_import_confirm', 'app_icloud_import_marks'], '…and only the two browser RPCs')
ok(!/\bhref\b|\buid\b|etag|url\b/i.test(api.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'no address is sent or read by the browser')
for (const f of ['useImport.ts', 'useSeriesAnswer.ts', 'useImportMarks.ts', 'useHeldDelete.ts']) {
  const s = read(`${dir}/${f}`)
  ok(!/\buseMutation\(/.test(s) && /useMutationWithFeedback\(/.test(s), `${f}: every mutation is useMutationWithFeedback`)
  ok(!/queryKey:\s*\[/.test(s), `${f}: query keys only from qk`)
}
const keys = read('src/shared/query/keys.ts')
ok(/importList: \(\) => \['icloud', 'import-list'\]/.test(keys) && /importMarks: \(\) => \['icloud', 'import-marks'\]/.test(keys), 'the keys live under qk.icloud (never kept on the device: persistRules NEVER_KEPT)')
const card = read(`${dir}/ImportCalendarsCard.tsx`)
ok(/<FieldSelect/.test(card) && !/<select|ListboxOptions|ComboboxOptions/.test(card), 'the category is the shared FieldSelect (THEME §8)')
ok(/FreshSignInNote/.test(card) && /useFreshNow/.test(card), 'bringing a calendar in asks for a fresh sign-in, with the connect flow\'s note')
// The fresh sign-in is asked right there (owner, 12.12.2026: "it asks me to sign out and in all the time"): the
// password, in the one shared component, then the tap runs again. Read from the token at the tap, never a 30 s old copy.
ok(/const freshNow = useFreshNow\(\)/.test(card) && /if \(await freshNow\(\)/.test(card)
  && /if \(on && !\(await freshOr\('pick', \(\) => void tick\(c, true\), c\.id\)\)\) return/.test(card)
  && /const again = \(\) => void release\(calendarId, n, name\)\n\s+if \(!\(await freshOr\(calendarId \? 'delete' : 'send', again\)\)\) return/.test(card)
  && /onConfirmed=\{\(\) => \{ const \{ retry \} = needFresh; setNeedFresh\(null\); retry\(\) \}\}/.test(card),
  'pick, Delete and Send ask the token at the tap; without a fresh sign-in the password is asked and the tap runs again')
const freshNote = read('src/features/calendar/icloud/FreshSignInNote.tsx')
ok(/useConfirmPassword\(\{ retried: !!onConfirmed \}\)/.test(freshNote) && /type="password" autoComplete="current-password"/.test(freshNote)
  && /onSuccess: \(\) => onConfirmed\?\.\(\), onSettled: \(\) => setPassword\(''\)/.test(freshNote) && !/Settings menu → Sign out|Sign out and in again/.test(freshNote),
  'FreshSignInNote asks the sign-in password in place (no sign-out), forgets it after each try, then runs the action')
const icloudHooks = read('src/features/calendar/icloud/useICloud.ts')
const confirmHook = icloudHooks.slice(icloudHooks.indexOf('export function useConfirmPassword'), icloudHooks.indexOf('export function useConnectICloud'))
ok(/logPayload: false/.test(confirmHook) && /gcTime: 0/.test(confirmHook) && /setQueryData\(qk\.icloud\.freshSignIn\(\), true\)/.test(confirmHook) && /mutationFn: \(password: string\) => confirmPassword\(password\)/.test(confirmHook),
  'the password never reaches the error log (logPayload: false) nor stays in the mutation cache (gcTime: 0); a confirmed one marks the session fresh')
ok(/\.\.\.\(retried \? \{ silent: 'the retried action reports its result' \} : \{ successMessage: 'Password confirmed' \}\)/.test(confirmHook)
  && /useConfirmPassword\(\{ retried: !!onConfirmed \}\)/.test(freshNote),
  'a confirmed password says "Password confirmed" unless the tap that asked runs again and reports its own result')
ok(/<input type="email" autoComplete="username" value=\{email\} readOnly hidden/.test(freshNote), 'the form carries the account\'s email as its username (Keychain offers the saved password)')
const icloudApiSrc = read('src/features/calendar/icloud/icloudApi.ts')
const confirmFn = icloudApiSrc.slice(icloudApiSrc.indexOf('export async function confirmPassword'), icloudApiSrc.indexOf('export const disconnectICloud'))
ok(/const \{ email \} = await requireUser\(\)/.test(confirmFn) && /await supabase\.auth\.getSession\(\)\n  if \(session\) return session\n/.test(read('src/shared/utils/requireUser.ts')) && /supabase\.auth\.signInWithPassword\(\{ email, password \}\)/.test(confirmFn)
  && /throw new Error\(error\.code === 'invalid_credentials' \? 'Wrong password' : error\.message\)/.test(confirmFn) && !/localStorage|sessionStorage|console\.|logError|fetch\(|\?.*password=/.test(confirmFn),
  'the confirm is a Supabase password sign-in with the account\'s own email; Supabase\'s answer is the error; the password is never kept, logged or put in a URL')
const invite = read('src/features/calendar/icloud/InviteTestCard.tsx')
ok(/<FreshSignInNote className="mt-2" focus what=/.test(invite) && /onConfirmed=\{\(\) => \{ const retry = needFresh; setNeedFresh\(null\); retry\(\) \}\}/.test(invite)
  && ['sendIt', 'rewriteIt'].every(f => new RegExp(`if \\(!\\(await freshOr\\(\\(\\) => void ${f}\\(\\)\\)\\)\\) return`).test(invite))
  && /if \(!\(await freshOr\(\(\) => void removeGuest\(email\)\)\)\) return/.test(invite) && /const freshNow = useFreshNow\(\)/.test(invite) && !/useSignedInFreshly/.test(invite),
  'the invite test asks the token at the tap (useFreshNow) and the same FreshSignInNote, then runs the tap again')
// Review, 14.12.2026: the step-up looped on a phone whose clock was off (freshness read against Date.now()), and the
// note showed far above the switch that was tapped.
console.log('\n== The fresh sign-in, on the token\'s own clock ==')
const FS = require('../src/features/calendar/icloud/freshSignIn')
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const tok = (iat, pw, extra = {}) => `h.${b64({ iat, amr: [{ method: 'password', timestamp: pw }, { method: 'otp', timestamp: iat }], ...extra })}.s`
const T = 1_800_000_000
eq([FS.passwordSignInAgeMs(FS.tokenClaims(tok(T, T - 120)), 0), FS.passwordSignInAgeMs(FS.tokenClaims(tok(T, T - 120)), 30_000),
  FS.passwordSignInAgeMs(FS.tokenClaims(`h.${b64({ iat: T, amr: [{ method: 'otp', timestamp: T }] })}.s`), 0), FS.passwordSignInAgeMs(FS.tokenClaims('nope'), 0)],
  [120_000, 150_000, null, null], 'the age is the token\'s iat less its password entry, plus the time since this page got it — never another method\'s time; unreadable: null')
{
  const clock = new FS.FreshSignInClock()
  const justSigned = tok(T, T - 5)
  // The phone's clock is a day off either way: the answer is the same.
  eq([clock.fresh(justSigned, Date.parse('2027-01-15T10:00:00Z')), new FS.FreshSignInClock().fresh(justSigned, 0), new FS.FreshSignInClock().fresh(justSigned, 9e15)],
    [true, true, true], 'a fresh sign-in reads fresh whatever the phone\'s clock says (before: Date.now() − amr; a phone a day off looped on the password)')
  const seenAt = 1_000_000
  const c2 = new FS.FreshSignInClock()
  eq([c2.fresh(justSigned, seenAt), c2.fresh(justSigned, seenAt + 9 * 60_000), c2.fresh(justSigned, seenAt + 10 * 60_000)], [true, true, false],
    '…and it ages on this page\'s own time since the token came: stale after 10 minutes')
  eq([new FS.FreshSignInClock().fresh(tok(T, T - 3600), 0), new FS.FreshSignInClock().fresh(null, 0)], [false, false],
    'a refreshed token of an hour-old sign-in is not fresh; no session is not')
  const c3 = new FS.FreshSignInClock()
  const odd = `h.${b64({ amr: [{ method: 'password', timestamp: T }] })}.s` // no iat: the clock can't tell
  c3.received(odd, 0)
  eq([c3.fresh(odd, 1), c3.fresh(odd, 2)], [true, false], 'a just-confirmed password is trusted once, for the retry (also when the token can\'t be read)')
  const c4 = new FS.FreshSignInClock()
  c4.refusedWith(justSigned)
  eq([c4.fresh(justSigned, 0)], [false], 'a token the server refused as not fresh never reads fresh again here (the card asks for the password)')
  c4.received(justSigned, 0)
  eq(c4.fresh(justSigned, 0), true, '…until a confirm brings it again')
}
eq([FS.isFreshSignInRefusal(new Error('For safety, picking an iPhone calendar needs a password sign-in in the last 10 minutes: confirm your password in the card, then pick it again')),
  FS.isFreshSignInRefusal('Confirm your password first: Send, Rewrite and Remove guest need a password sign-in in the last 10 minutes (the card asks for it, then try again)'),
  FS.isFreshSignInRefusal(new Error('Wrong password')), FS.isFreshSignInRefusal(null)], [true, true, false, false], 'the server\'s freshness refusals are told apart from other errors')
const refusalTexts = [...fnSrc0.matchAll(/(?:FRESH_SIGN_IN_TEXT|INVITE_SIGN_IN_TEXT|IMPORT_PICK_SIGN_IN_TEXT|IMPORT_SEND_SIGN_IN_TEXT) = '([^']+)'/g)].map(m => m[1])
eq([refusalTexts.length, refusalTexts.every(t => FS.isFreshSignInRefusal(t))], [4, true], 'every refusal text the function sends is recognised')
ok(/clock\.fresh\(data\.session\?\.access_token, Date\.now\(\)\)/.test(icloudApiSrc) && !/Date\.now\(\) - Math\.max/.test(icloudApiSrc)
  && /if \(isFreshSignInRefusal\(message\)\) clock\.refusedWith/.test(icloudApiSrc) && /clock\.received\(signedIn\.session\.access_token, Date\.now\(\)\)/.test(confirmFn),
  'icloudApi: freshness on the token\'s clock; a refusal marks the token; a confirm\'s new token is received and trusted once')
ok(/onError: askOnRefusal\('pick', \(\) => void tick\(c, true\), c\.id\)/.test(card) && /onError: askOnRefusal\('send', again\)/.test(card)
  && /heldDelete\.mutateAsync\(\{ calendarId \}\)\.catch\(e => \{ askOnRefusal\('delete', again\)\(e\); throw e \}\)/.test(card)
  && ['sendIt', 'rewriteIt'].every(f => new RegExp(`askOnRefusal\\(\\(\\) => void ${f}\\(\\)\\)`).test(invite)) && /askOnRefusal\(\(\) => void removeGuest\(email\)\)/.test(invite)
  && /onError: \(e: unknown\) => \{ if \(isFreshSignInRefusal\(e\)\) qc\.setQueryData\(qk\.icloud\.freshSignIn\(\), false\) \}/.test(icloudHooks),
  'when the server refuses for freshness, the password field shows: the iPhone calendars card, the invite test and the connect form (fresh.data false)')
ok(/note=\{needFresh\?\.at === c\.id && \(\s*<FreshSignInNote className="ml-\[3\.25rem\] mt-1" focus what="bringing a calendar in"/.test(card) && /needFresh && !needFresh\.at &&/.test(card)
  && /field\.current\?\.scrollIntoView\(\{ block: 'nearest', behavior: motion \? 'smooth' : 'auto' \}\)/.test(freshNote) && /field\.current\?\.focus\(\{ preventScroll: true \}\)/.test(freshNote),
  'the password note shows under the switch that was tapped, scrolled into view (Reduce Motion respected) with its field focused')
ok(/refreshThisDevicePush\(\)\.then\(changed => \{ if \(changed\) void qc\.invalidateQueries\(\{ queryKey: qk\.pushDevices\.all \}\) \}\)/.test(confirmHook),
  'a confirmed password saves this device\'s push subscription again (its new login session)')
ok(/\{list\.runProblem && <p role="alert" className="mb-1 text-meta text-danger">\{list\.runProblem\}<\/p>\}/.test(card),
  'a whole import run that failed shows once above the list (never silent; owner, 12.12.2026)')
const fnSrc = fnSrc0
ok(!/SIGN_IN_TEXT = '[^'\n]*sign out/i.test(fnSrc), 'the server\'s fresh sign-in refusals never send the owner to sign out')
ok(/title=\{tick\.tip\}/.test(card), 'the tick\'s tooltip comes from tickState (D8 said there)')
ok(/seriesFromParam\(asked, list\)/.test(card), '?series= goes through seriesFromParam')
ok(/entityModal\.confirm/.test(card) && /This can’t be undone/.test(card), 'Send of the app\'s own deletes asks, and says it can\'t be undone')
// owner-critic #6: the held deletes' buttons say what they do — Delete (the items in the app, with Undo) and Send (the
// app's deletes to the iPhone); Keep stays.
ok(/tip="Delete: these items go from the app too · Undo puts them back">Delete<\/Button>/.test(card) && /tip="Send: these deletes go to the iPhone">Send<\/Button>/.test(card)
  && />Keep<\/Button>/.test(card) && !/>Release</.test(card) && !/'Release/.test(card), 'held deletes: Delete / Send / Keep, no "Release"')
ok(/await confirmDelete\(\{/.test(card) && /remove: \(\) => heldDelete\.mutateAsync\(\{ calendarId \}\)/.test(card) && /restore: r => undoHeld\.mutateAsync\(r\.saves\)/.test(card),
  'a calendar\'s held Delete goes through the one delete flow, with Undo ("N deleted · Undo")')
const heldDel = read(`${dir}/useHeldDelete.ts`)
ok(/const \{ count, deleted \} = await releaseHeld\(\{ calendarId, send: true \}\)/.test(heldDel) && !/fetchImportMarks/.test(heldDel),
  'a held Delete\'s Undo takes the rows heldRelease says it deleted — never a guess from the marks before and after')
ok(/fetchServerDeleteSaves\(\['tasks', 'time_blocks', 'schedule_blocks'\], deleted, since\)/.test(heldDel) && /fetchUndoPlan\(tx, UNDO_OVERRIDES\)/.test(heldDel)
  && /applyUndo\(tx, plan\.confirm, UNDO_OVERRIDES\)/.test(heldDel) && /plan\.conflicts\.length > 0\) continue/.test(heldDel),
  'its Undo is Activity\'s "Undo this save" for the server\'s deletes of exactly those rows, trial run first, never over a later change')
ok(/\.eq\('operation', 'DELETE'\)\.eq\('actor', 'service'\)/.test(read('src/features/developer/api/logsApi.ts')), '…read from the activity log: the server\'s deletes only')
ok(!/useHeldDelete|useUndoSave|undoSaveApi/.test(read(`${dir}/useImport.ts`)), 'the notification list\'s import (useImport) stays free of Activity\'s undo')
// owner-critic #11: no filler lines; their words are tooltips.
ok(!/Turning one off only hides its items/.test(card) && !/>Read-only · change its events on the iPhone</.test(card) && /'Read-only': 'Read-only · change its events on the iPhone'/.test(card),
  'no line under the list or under each read-only calendar: the pill\'s tooltip says it')
ok(/>App calendar<\/TonePill>/.test(card) && !/App’s</.test(card), 'the app\'s own calendars: an "App calendar" pill')
ok(/c\.readOnly && !c\.shared \? \['Read-only'\] : shareMarks\(c\)/.test(card), 'a read-only calendar that isn\'t shared still shows Read-only')
const sheet = read(`${dir}/SeriesSheet.tsx`)
ok(/<ModalShell/.test(sheet) && !/@headlessui\/react/.test(sheet), 'the series sheet is a ModalShell')
ok(/canAccept\(s\)/.test(sheet), 'Accept only when the rule is followed')
// The list moved to Settings → Calendar (11.12.2026: the lead's proposal "Move it to Calendar (Recommended)", which the
// owner chose): one card there, under the app's calendars, only while iCloud is connected; Subscriptions' Apple Calendar
// card keeps connect, disconnect and status, and one line that links to it.
const icloud = read('src/features/calendar/icloud/ICloudCard.tsx')
const connected = icloud.slice(icloud.indexOf("!connected ? <ConnectForm />"))
ok(!/<ImportCalendarsCard/.test(icloud) && /<IphoneCalendarsLine \/>/.test(connected), 'the Apple Calendar card has no list: one line, inside its connected part…')
ok(/useImportList\(\{ enabled: false \}\)/.test(icloud) && /<Link key="to" to="\/settings\?tab=calendar"/.test(icloud),
  '…that links to Settings → Calendar, with a count only from a list already read (never a read of the iCloud home for it)')
ok(/<FreshSignInNote what=\{renew/.test(icloud), 'connecting uses the same FreshSignInNote')
const calTab = read('src/features/settings/components/CalendarTab.tsx')
ok(/if \(connected\) return <ImportCalendarsCard \/>/.test(calTab) && /status\.isLoading && room \? <ImportCalendarsCard waiting \/> : null/.test(calTab)
  && /areas: <AreasCard \/>, iphone: <IphoneCalendars \/>, itemScreen: <ItemScreenCard \/>/.test(calTab),
  'Settings → Calendar renders the one card under the app\'s calendars, only while iCloud is connected (its room kept while the connection is read)')
ok(/1: \['areas', 'iphone', 'itemScreen'\]/.test(read('src/features/settings/settingsBoards.ts')), '…in that order on the board')
ok(/const q = useImportList\(\{ enabled: !waiting \}\)/.test(card) && /<CardHeader icon=\{<Smartphone \/>\} title="iPhone calendars"/.test(card) && !/<h3/.test(card),
  'its own card: the header names it once, and nothing is read while it waits for the connection')
const mounts = execGrep('ImportCalendarsCard')
eq(mounts, [`${dir}/ImportCalendarsCard.tsx`, 'src/features/settings/components/CalendarTab.tsx'], 'nowhere else (one component, rendered once)')
const settingsPage = read('src/features/settings/pages/SettingsPage.tsx')
ok(/const movedSeries = params\.get\('tab'\) === 'subscriptions' && params\.has\('series'\)/.test(settingsPage)
  && /const raw = movedSeries \? 'calendar'/.test(settingsPage)
  && /if \(movedSeries && !noticeIn\) setParams\(p => \{ const n = new URLSearchParams\(p\); n\.set\('tab', 'calendar'\); return n \}, \{ replace: true \}\)/.test(settingsPage),
  'an older push or notice (`?tab=subscriptions&series=<uuid>`) opens Calendar with its sheet: the address replaced, series= kept, after the shell took notice= out')
const notices = `${read('src/features/notifications/components/NotificationList.tsx')}\n${read('src/features/notifications/components/NoticeSeriesParts.tsx')}`
ok(/answer\.mutate\(\{ id: seriesId, answer: 'accept' \}, done\)/.test(notices) && /from '\.\.\/\.\.\/calendar\/imports\/useSeriesAnswer'/.test(notices), 'P4\'s notice row keeps useSeriesAnswer().mutate({ id, answer })')
{
  const kinds = read('src/features/notifications/notificationKinds.ts'), small = read('src/features/notifications/noticeUuid.ts')
  const pattern = t => /(?:NOTICE_UUID|NOTICE_UUID_PATTERN) = (\/[^\n]+\/i)/.exec(t)?.[1]
  ok(!!pattern(kinds) && pattern(kinds) === pattern(small) && /export const isNoticeUuid = [^\n]*NOTICE_UUID_PATTERN\.test\(x\)/.test(small)
      && /export \{ isNoticeUuid \} from '\.\/noticeUuid'/.test(kinds) && /isNoticeUuid\(param\)/.test(read(`${dir}/importCardRules.ts`))
      && /from '\.\.\/\.\.\/notifications\/noticeUuid'/.test(read(`${dir}/importCardRules.ts`)),
    'the param is checked with the notices\' own NOTICE_UUID (isNoticeUuid, its small module — the same pattern, without loading every notice kind)')
}

function execGrep(word) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const p = `${d}/${e.name}`
      if (e.isDirectory()) walk(p)
      else if (/\.tsx?$/.test(e.name) && read(p).includes(`<${word}`)) out.push(p)
      else if (/\.tsx?$/.test(e.name) && new RegExp(`export function ${word}\\b`).test(read(p))) out.push(p)
    }
  }
  walk('src')
  return [...new Set(out)].sort()
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
