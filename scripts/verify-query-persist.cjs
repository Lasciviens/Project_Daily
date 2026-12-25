// Checks the device copy of the app's last answers (src/shared/query/persist.ts, persistRules.ts): what may be
// kept, when a kept copy may be shown, and that sign-out removes it.
//   node scripts/verify-query-persist.cjs
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const R = require('../src/shared/query/persistRules.ts')

let n = 0
const check = (name, ok) => { assert.ok(ok, name); n++ }
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

const NOW = Date.UTC(2026, 10, 16, 9, 0, 0)
const DAY = 24 * 60 * 60_000
const q = (over) => ({ queryKey: ['tasks', 'day', '2026-11-16'], status: 'success', dataUpdatedAt: NOW - 60_000, gcTime: DAY, ...over })

// ── What goes into the copy ──────────────────────────────────────────────────
check('a successful read is kept', R.keepsQuery(q(), NOW))
check('a failed read is not', !R.keepsQuery(q({ status: 'error' }), NOW))
check('a read still loading is not', !R.keepsQuery(q({ status: 'pending', dataUpdatedAt: 0 }), NOW))
check('an answer with no read time is not', !R.keepsQuery(q({ dataUpdatedAt: 0 }), NOW))
check('an answer a week old is still kept', R.keepsQuery(q({ dataUpdatedAt: NOW - R.KEEP_MS }), NOW))
check('an answer older than a week is dropped', !R.keepsQuery(q({ dataUpdatedAt: NOW - R.KEEP_MS - 1 }), NOW))
check('an answer its hook wants gone at once (gcTime 0) is never kept', !R.keepsQuery(q({ gcTime: 0 }), NOW))
for (const root of ['geolocation', 'nearby-stops', 'weather', 'signed-urls', 'icloud', 'audit-logs', 'error-logs', 'ai-calls', 'departures', 'trip', 'trip-via', 'stopSearch', 'stop-directions', 'news-article']) {
  check(`never kept: ${root}`, !R.keepsQuery(q({ queryKey: [root, 'x'] }), NOW))
}
// The AI ledger: a call's text (what the owner asked, what came back) never goes to the device; the month's
// numbers, the settings and the function's description of itself hold no text and are kept like any page.
check('the AI ledger\'s list and a call with its text are never kept',
  !R.keepsQuery(q({ queryKey: ['ai-calls', 'page', { job: '', outcome: '' }, 0] }), NOW) && !R.keepsQuery(q({ queryKey: ['ai-calls', 'call', 'x'] }), NOW))
check('…while its numbers and settings are (no text in them)', R.keepsQuery(q({ queryKey: ['claude', 'usage', 'a', 'b'] }), NOW) && R.keepsQuery(q({ queryKey: ['claude', 'settings'] }), NOW))
{
  // The library's rows carry TMDB's whole answer (credits, providers, videos): the copy keeps only the language.
  const tmdb = { original_language: 'no', credits: { cast: [{ name: 'Ola Nordmann' }] }, videos: { results: [] } }
  const films = [{ id: 'e1', rating: 8, movie: { id: 'm1', title: 'Film', metadata_json: tmdb } }, { id: 'e2', movie: { id: 'm2', metadata_json: null } }]
  const shows = [{ id: 't1', tv_series: { id: 's1', metadata_json: { ...tmdb, original_language: 'en' } } }]
  assert.deepStrictEqual(R.keptData(['movies', 'user'], films), [{ id: 'e1', rating: 8, movie: { id: 'm1', title: 'Film', metadata_json: { original_language: 'no' } } }, { id: 'e2', movie: { id: 'm2', metadata_json: null } }])
  assert.deepStrictEqual(R.keptData(['tv', 'user'], shows), [{ id: 't1', tv_series: { id: 's1', metadata_json: { original_language: 'en' } } }])
  check('the library\'s rows keep only the original language of TMDB\'s answer (the one field the app reads)', true)
  const other = [{ id: 'x', metadata_json: tmdb }]
  check('…any other answer is kept as it is', R.keptData(['tasks', 'month'], other) === other && R.keptData(['movies', 'user'], null) === null)
  check('…and the copy goes through keptData', /keptData\(q\.queryKey, q\.state\.data\)/.test(fs.readFileSync(path.join(__dirname, '../src/shared/query/persist.ts'), 'utf8')))
}
check('a key that does not start with a name is not kept', !R.keepsQuery(q({ queryKey: [{ a: 1 }] }), NOW) && !R.keepsQuery(q({ queryKey: [] }), NOW))
check('health, tasks, shop and the diary are kept (the account\'s own pages)', ['health', 'tasks', 'shop', 'diary', 'schedule'].every(r => R.keepsQuery(q({ queryKey: [r] }), NOW)))

// The never-kept names are real query-key roots: a renamed key must not slip into the copy.
const keys = src('src/shared/query/keys.ts')
for (const root of R.NEVER_KEPT) check(`"${root}" is a query key root in keys.ts`, keys.includes(`['${root}'`))
check('the phone\'s position is asked once per session and never kept', /geolocation: \(\) => \['geolocation'\]/.test(keys))
check('every Apple Calendar key sits under "icloud" (its item-send read sends — it must run, never replay)',
  [...keys.matchAll(/\['icloud'/g)].length >= 4 && /itemSend: .*\['icloud', 'item-send'/.test(keys))

// A game's long texts sit under "games" with the library, which is kept: they are left out by the key's second part.
for (const key of [['games', 'texts', 'a1'], ['games', 'texts', ''], ['games', 'texts-ahead']]) {
  check(`never kept: ${key.join(' / ')}`, !R.keepsQuery(q({ queryKey: key }), NOW) && !R.mayKeep({ queryKey: key, gcTime: DAY }))
}
check('…while the library, a game\'s record, the queue and the totals are kept', [['games', 'all'], ['games', 'library', 'steam'], ['games', 'detail', 'a1'], ['games', 'queue'], ['games', 'stats'], ['games']].every(k => R.keepsQuery(q({ queryKey: k }), NOW)))
check('…and another page\'s "texts" is its own matter', R.keepsQuery(q({ queryKey: ['books', 'texts', 'x'] }), NOW) && R.keepsQuery(q({ queryKey: ['constructor', 'has'] }), NOW))
{
  const texts = src('src/features/games/hooks/gameTexts.ts')
  for (const [root, parts] of R.NEVER_KEPT_UNDER) {
    check(`"${root}" is not itself never kept (its parts are)`, !R.NEVER_KEPT.has(root))
    for (const part of parts) check(`"${root}" / "${part}" is a query key of the games texts`, texts.includes(`['${root}', '${part}']`))
  }
  check('the games texts\' keys are the two left out', /export const TEXTS_QK = \['games', 'texts'\] as const/.test(texts) && /export const AHEAD_QK = \['games', 'texts-ahead'\] as const/.test(texts)
    && /queryKey: \[\.\.\.TEXTS_QK, id\]/.test(texts))
}

// ── Which changes save the copy ──────────────────────────────────────────────
// A save writes the whole copy (megabytes, on the main thread). Only a change to an answer the copy can hold saves it.
check('an answer of a kept kind may be kept whatever its state (loading, failed, old)',
  R.mayKeep({ queryKey: ['tasks', 'day', 'x'], gcTime: DAY }) && R.mayKeep({ queryKey: ['games', 'all'] }) && R.mayKeep({ queryKey: ['health', 'metric-series', 'steps'], gcTime: DAY }))
for (const root of R.NEVER_KEPT) check(`a change to "${root}" saves nothing`, !R.mayKeep({ queryKey: [root, 'x'], gcTime: DAY }))
check('…nor one to an answer its hook wants gone at once, or to a key without a name', !R.mayKeep({ queryKey: ['tasks'], gcTime: 0 }) && !R.mayKeep({ queryKey: [{ a: 1 }], gcTime: DAY }) && !R.mayKeep({ queryKey: [], gcTime: DAY }))
check('what is kept is a subset of what may be kept: keepsQuery asks mayKeep', /if \(q\.status !== 'success'\) return false\s+if \(!mayKeep\(q\)\) return false\s+return q\.dataUpdatedAt > 0 && now - q\.dataUpdatedAt <= KEEP_MS/.test(src('src/shared/query/persistRules.ts')))
for (const state of [{ status: 'success', dataUpdatedAt: NOW - 1 }, { status: 'error', dataUpdatedAt: NOW - 1 }, { status: 'success', dataUpdatedAt: NOW - R.KEEP_MS - 1 }]) {
  for (const key of [['tasks', 'x'], ['games', 'texts', 'x'], ['weather', 'x'], ['games', 'all']]) {
    check(`kept implies may be kept (${key.join('/')}, ${state.status})`, !R.keepsQuery(q({ queryKey: key, ...state }), NOW) || R.mayKeep({ queryKey: key, gcTime: DAY }))
  }
}
{
  const persist = src('src/shared/query/persist.ts')
  check('a save is scheduled in one place, by the query cache\'s own events — and put off by itself while a tap is on its way',
    (persist.match(/scheduleSave\(\)/g) || []).length === 3 && /if \(qc\.isMutating\(\) > 0\) \{ scheduleSave\(\); return \}/.test(persist) && (persist.match(/getQueryCache\(\)\.subscribe\(/g) || []).length === 1)
  check('…for a successful read or a removed answer — and only of a kind the copy can hold (a kept answer that leaves the cache still saves)',
    /qc\.getQueryCache\(\)\.subscribe\(event => \{\s+if \(event\.type !== 'removed' && !\(event\.type === 'updated' && event\.action\.type === 'success'\)\) return\s+(\/\/[^\n]*\n\s+)*if \(mayKeep\(\{ queryKey: event\.query\.queryKey, gcTime: event\.query\.gcTime \}\)\) scheduleSave\(\)\s+\}\)/.test(persist))
  check('…while the app going to the background still writes what waits', /if \(document\.visibilityState === 'hidden'\) saveNow\(\)/.test(persist) && /window\.addEventListener\('pagehide', saveNow\)/.test(persist))
}

// ── When a kept copy may be shown ────────────────────────────────────────────
const ME = '00000000-0000-4000-8000-000000000001', OTHER = '00000000-0000-4000-8000-000000000002'
const copy = (over) => ({ build: 'b1', userId: ME, savedAt: NOW - 60_000, ...over })
const now = (over) => ({ userId: ME, at: NOW, ...over })
check('this account, within the week: shown', R.mayShowCopy(copy(), now()))
check('another account\'s copy is never shown', !R.mayShowCopy(copy({ userId: OTHER }), now()))
check('signed out: never shown', !R.mayShowCopy(copy(), now({ userId: null })))
check('a copy outlives an app update (written by another build: still shown)', R.mayShowCopy(copy({ build: 'b0' }), now()))
check('a copy older than a week is never shown', !R.mayShowCopy(copy({ savedAt: NOW - R.KEEP_MS - 1 }), now()))
check('a copy from the future (a clock set back) is never shown', !R.mayShowCopy(copy({ savedAt: NOW + 1 }), now()))
check('a broken copy is never shown', !R.mayShowCopy(null, now()) && !R.mayShowCopy({}, now()) && !R.mayShowCopy({ build: 'b1', userId: 5, savedAt: NOW }, now()) && !R.mayShowCopy({ build: 'b1', userId: ME, savedAt: 'x' }, now()) && !R.mayShowCopy({ userId: ME, savedAt: NOW }, now()))

// ── The wiring ───────────────────────────────────────────────────────────────
const persist = src('src/shared/query/persist.ts')
check('a copy is shown only through mayShowCopy, and deleted otherwise',
  /if \(!mayShowCopy\(copy, \{ userId: forUser, at: Date\.now\(\) \}\)\) \{ await deleteCopy\(\); return \}/.test(persist))
check('the account is checked again after the read, before anything is put back',
  /if \(owner !== forUser \|\| storedSessionUserId\(\) !== forUser\) return\s+try \{\s+(?:\/\/[^\n]*\s+)?const now = Date\.now\(\)\s+hydrate\(qc, \{ \.\.\.copy\.state, queries: copy\.state\.queries\.filter\(q => now - q\.state\.dataUpdatedAt <= KEEP_MS\) \}\)\s+const packed = withBytes\(copy, bytes\)\s+if \(stamp && bytes\?\.userId === copy\.userId\) bytesOnDevice = [^\n]+\s+holdPacked\(/.test(persist))
check('a start reads every kept answer again (they are marked out of date)',
  /qc\.invalidateQueries\(\{ refetchType: 'none', predicate: q => q\.state\.dataUpdatedAt <= savedAt \}\)/.test(persist))
check('nothing is written while signed out or for another account',
  /if \(!qc \|\| !userId \|\| userId !== owner\) return/.test(persist))
check('a tap still on its way is never kept as if it were stored: the copy waits until it has landed',
  /if \(qc\.isMutating\(\) > 0\) \{ scheduleSave\(\); return \}/.test(persist))
check('only answers go into the copy: no mutations, and each query through keepsQuery',
  /shouldDehydrateMutation: \(\) => false/.test(persist) && /shouldDehydrateQuery: q => !unclonable\.has\(q\.queryHash\) && keepsQuery\(/.test(persist))
check('forgetting drops the owner, the pending save and the memory, and hands back the device delete',
  /export function forgetKeptAnswers\(\): Promise<void> \{\s+owner = null\s+firstUnsavedAt = 0\s+if \(saveTimer\) \{ clearTimeout\(saveTimer\); saveTimer = null \}\s+dropPacked\(\)\s+try \{ client\?\.clear\(\) \} catch \{[^}]*\}\s+openReads\(\)\s+return typeof indexedDB !== 'undefined' \? deleteCopy\(\) : Promise\.resolve\(\)/.test(persist))
check('anyone but the owner signing in drops what is in memory and on the device first (also after a sign-out elsewhere left no owner)',
  /export function confirmAnswersOwner\(userId: string\): void \{\s+if \(owner !== userId\) void forgetKeptAnswers\(\)\s+owner = userId\s+\}/.test(persist))
check('the copy goes in at the start for the account whose sign-in is stored, whatever the hour (owner, 25.12.2026: "Remove that security thing that don\'t show any data after an hour"); with none it is deleted',
  /if \(!owner\) \{\s+void deleteCopy\(\)\s+openReads\(\)\s+\} else \{\s+restoreNow\(qc, owner\)\s+\}/.test(persist) && !/expires_at|IsLive/.test(persist))
check('the owner is known before the no-IndexedDB return (a browser without it must not clear memory at every start)',
  persist.indexOf('owner = storedSessionUserId()') < persist.indexOf("if (typeof indexedDB === 'undefined') return Promise.resolve()") && persist.indexOf('owner = storedSessionUserId()') > 0)
check('the copy holds no session: persist.ts never reads the session\'s tokens', !/access_token|refresh_token|getSession/.test(persist))

const account = src('src/security/accountState.ts')
check('sign-out (clearAccountState) forgets the kept answers first and waits for the device delete before it returns',
  /export async function clearAccountState\(\): Promise<void> \{\s+(\/\/[^\n]*\n\s+)+let answersGone: Promise<void> = Promise\.resolve\(\)\s+try \{ answersGone = forgetKeptAnswers\(\) \}/.test(account)
  && /try \{ await answersGone \} catch/.test(account))
const signOut = src('src/security/supabaseClient.ts')
check('sign-out removes the stored session itself, whatever supabase-js did or threw (since 2.120 a failed server call leaves it): in a finally, after the account state, and a failed call also ends the session locally',
  /try \{\s+result = await supabase\.auth\.signOut\(\)[\s\S]*?if \(result\.error\) await supabase\.auth\.signOut\(\{ scope: 'local' \}\)[\s\S]*?\} finally \{[\s\S]*?try \{\s+await clearAccountState\(\)\s+\} finally \{\s+removeStoredSession\(\)/.test(signOut))
const auth = src('src/shared/hooks/useAuth.ts')
check('the real session names the owner, and SIGNED_OUT elsewhere clears the account state',
  (auth.match(/if \(session\) confirmAnswersOwner\(session\.user\.id\)/g) || []).length === 2 && /if \(event === 'SIGNED_OUT'\) \{ setLoading\(false\); void clearAccountState\(\) \}/.test(auth))
const guard = src('src/security/sessionGuard.tsx')
check('the shell draws on the stored sign-in only while the session is read; no session still goes to login',
  /if \(loading && likelySignedIn\) return <>\{children\}<\/>/.test(guard) && /if \(!session\) return <Navigate to="\/login" replace \/>/.test(guard))
const stored = src('src/security/storedSession.ts')
check('the stored sign-in hint needs a user id and a refresh token, and hands out neither token',
  /if \(typeof id !== 'string' \|\| !id \|\| typeof session\?\.refresh_token !== 'string'\) return null/.test(stored) && !/access_token/.test(stored) && /\n    return id\n/.test(stored))
check('…reads this project\'s exact key, never a look-alike (the site\'s origin is shared)',
  /localStorage\.getItem\(supabaseSessionKey\)/.test(stored) && !/localStorage\.key\(/.test(stored)
  && /export const supabaseSessionKey = `sb-\$\{new URL\(supabaseUrl\)\.hostname\.split\('\.'\)\[0\]\}-auth-token`/.test(src('src/integrations/supabase/client.ts')))
check('the shell draws on the stored sign-in, whatever its hour', /useState\(\(\) => storedSessionUserId\(\) !== null\)/.test(auth) && !/expires_at/.test(stored))
// Signed links to private files have their own key root, so they are never kept.
const signedSites = require('child_process').execSync("grep -rl 'createSignedUrl' src --include=*.ts --include=*.tsx || true", { cwd: path.join(__dirname, '..') }).toString().trim().split('\n').filter(Boolean)
check('signed links are made in one known place', signedSites.length === 1 && signedSites[0] === 'src/features/books/api/koboControlApi.ts', signedSites.join(', '))
check('…and their query uses the never-kept "signed-urls" root',
  /queryKey: qk\.signedUrls\.koboSleep\(/.test(src('src/features/books/hooks/useKoboControl.ts')) && /koboSleep: \(paths: string\) => \['signed-urls', 'kobo-sleep', paths\]/.test(keys))
check('each build has its own id', /define: \{ __BUILD_ID__: JSON\.stringify\(Date\.now\(\)\.toString\(36\)\) \}/.test(src('vite.config.ts')))
check('the service worker still caches no Supabase answers', !/supabase\.co/.test(src('vite.config.ts').replace(/\/\/[^\n]*/g, '')))
const providers = src('src/app/providers.tsx')
const queryClient = src('src/app/queryClient.ts')
check('reads wait for the kept answers (IsRestoringProvider), and unused answers stay a day in memory',
  /<IsRestoringProvider value=\{restoring\}>/.test(providers) && /void answersRestored\.then\(\(\) => setRestoring\(false\)\)/.test(providers)
  && /gcTime: STALE\.day/.test(queryClient) && /answersRestored: Promise<void> = startQueryPersistence\(queryClient\)/.test(queryClient))

// ── A kept answer an update reshaped ────────────────────────────────────────
const main = src('src/main.tsx')
check('every render error reaches the kept answers\' guard, and is still reported',
  /onUncaughtError: \(error\) => \{ keptAnswersRenderError\('uncaught'\); reportError\(error\) \}/.test(main)
  && /onCaughtError: \(error\) => \{ keptAnswersRenderError\('caught'\); console\.error\(error\) \}/.test(main))
check('the guard acts only while kept answers not read again are in memory',
  /const unread = \(q: [^)]*\) => q\.state\.dataUpdatedAt > 0 && q\.state\.dataUpdatedAt <= savedAt && q\.state\.isInvalidated\s+if \(!qc\.getQueryCache\(\)\.getAll\(\)\.some\(unread\)\) return/.test(persist))
check('…then the device copy goes, the packed answers with it, a caught error reads the kept answers fresh, an uncaught one reloads',
  /dropPacked\(\)\s+const gone = deleteCopy\(\)\s+if \(kind === 'caught'\) \{[^}]*void qc\.resetQueries\(\{ predicate: unread \}\)\s+return\s+\}/.test(persist) && /void gone\.then\(reload\)/.test(persist))
check('…once: a second error within a minute never reloads again (a real bug must not loop)',
  /if \(Date\.now\(\) - reloaded < RELOAD_ONCE_MS\) return\s+try \{ sessionStorage\.setItem\(RELOADED_KEY, String\(Date\.now\(\)\)\) \} catch \{ return \}/.test(persist))
check('the backend connection opens with the page (preconnect, without cookies)',
  /<link rel="preconnect" href="%VITE_SUPABASE_URL%" crossorigin \/>/.test(src('index.html')))

// ── Health's raw points: packed on the device, rows again when asked (packedAnswers.ts) ──────────────────────
{
  const { packRows, unpackRows } = require('../src/shared/query/packRows.ts')
  const again = v => unpackRows(structuredClone(packRows(v)))
  const point = (i, over) => ({ id: `p${i}`, metric_name: 'step_count', date: `2026-11-${10 + (i % 9)}`, recorded_at: `2026-11-10T08:00:0${i % 10}+00:00`, unit: i % 3 ? 'count' : null, source: 'Ola\u2019s Apple\u00a0Watch|Ola\u2019s iPhone', value: { qty: i / 7 }, ...over })
  const rows = Array.from({ length: 200 }, (_, i) => point(i))
  const same = v => { assert.deepStrictEqual(again(v), v); return JSON.stringify(again(v)) === JSON.stringify(v) }
  check('packed rows come back the same: every field, its order, null, texts beyond plain letters', same(rows))
  check('…lists by metric too, an empty one among them', same({ step_count: rows, heart_rate: [point(1, { value: { Min: 1, Avg: 2.5, Max: 3 } })], vo2_max: [] }))
  check('…and what is not even rows: a missing or extra field, another order, a list in a row, no rows, one value',
    [[point(1), { ...point(2), extra: 1 }], [{ a: 1, b: 2 }, { b: 2, a: 1 }], [{ a: 1 }, {}], [{ a: [1] }, { a: [2] }], [], [1, null], null, 'x', [{}], {}, { a: 1 }].every(same))
  check('an undefined field is left out, as JSON does, never turned into null', !('b' in again([{ a: 1, b: undefined }, { a: 2, b: undefined }])[0]))
  check('…in fewer than half the bytes of the rows', packRows(rows).length < JSON.stringify(rows).length / 2)

  const { QueryClient, QueryObserver, dehydrate } = require('@tanstack/react-query')
  const P = require('../src/shared/query/packedAnswers.ts')
  const T = Date.now()
  const SERIES = ['health', 'metric-series', 'step_count', '2026-11-10', '2026-11-16'], BATCH = ['health', 'metric-batch', 'step_count', '2026-11-10', '2026-11-16'], TASKS = ['tasks', 'day', '2026-11-16']
  check('only Health\'s raw points and the Games library\'s lists are packed', R.packsAnswer(['games', 'all']) && R.packsAnswer(['games', 'library', 'steam']) && !R.packsAnswer(['games', 'queue']) && !R.packsAnswer(['games', 'stats']) && R.packsAnswer(SERIES) && R.packsAnswer(BATCH) && !R.packsAnswer(TASKS) && !R.packsAnswer(['health', 'bodyweight', 'latest', 'now']) && !R.packsAnswer(['health']))
  check('…under the names keys.ts gives them', keys.includes("['health', 'metric-series', metric, from, to]") && keys.includes("['health', 'metric-batch', "))
  // gcTime Infinity: no clean-up timer keeps this script running.
  const make = () => { const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }); P.watchPacked(qc); return qc }
  const pack = (qc, at = T) => P.packAnswers(dehydrate(qc).queries, at)
  const cached = (qc, key) => qc.getQueryCache().find({ queryKey: key })
  const first = make()
  first.setQueryData(SERIES, rows, { updatedAt: T - 5000 }); first.setQueryData(BATCH, { step_count: rows }, { updatedAt: T - 5000 }); first.setQueryData(TASKS, [{ id: 't' }], { updatedAt: T - 5000 })
  const saved = structuredClone(pack(first))
  check('the copy holds the points as bytes and everything else as before', saved.packed.length === 2 && saved.packed.every(p => p.bytes instanceof Uint8Array && !('data' in p.state)) && saved.queries.length === 1 && saved.queries[0].state.data[0].id === 't')
  const bytes = pack(first).packed[0].bytes
  check('a save packs nothing again while the rows are the same ones', pack(first).packed[0].bytes === bytes)
  first.setQueryData(SERIES, rows.slice(1), { updatedAt: T - 4000 })
  { const p = pack(first).packed.find(x => x.queryKey[1] === 'metric-series'); check('…and new rows are packed anew', p.bytes !== bytes && unpackRows(p.bytes).length === 199 && p.state.dataUpdatedAt === T - 4000) }
  P.dropPacked()

  const start = make()
  P.holdPacked(start, saved.packed, T)
  check('a start unpacks nothing by itself', start.getQueryCache().getAll().length === 0 && P.holdsPacked(SERIES) && !P.holdsPacked(TASKS))
  check('…and a save before anyone asked keeps the packed answers', pack(start).packed.length === 2)
  const seen = new QueryObserver(start, { queryKey: SERIES, queryFn: () => rows, enabled: false }).getCurrentResult()
  check('a screen\'s first drawing has the kept rows: no loading copy', seen.status === 'success' && !seen.isPending && seen.data.length === 200 && seen.dataUpdatedAt === T - 5000)
  assert.deepStrictEqual(seen.data, rows)
  check('…out of date, so the screen reads them again, as every kept answer', cached(start, SERIES).state.isInvalidated && cached(start, SERIES).isStaleByTime(DAY))
  check('…and only what was asked: the other stays packed', !P.holdsPacked(SERIES) && P.holdsPacked(BATCH) && !cached(start, BATCH))
  check('…and nothing is lost or doubled in the next save', pack(start).packed.map(p => p.queryKey[1]).sort().join() === 'metric-batch,metric-series')
  start.removeQueries({ queryKey: SERIES })
  check('an answer that left the cache leaves the copy', pack(start).packed.length === 1)
  check('a packed answer older than a week leaves the copy', pack(start, T - 5000 + R.KEEP_MS + 1).packed.length === 0)
  P.dropPacked()
  check('dropped (sign-out, or kept answers that can\'t be drawn): nothing packed is left, to show or to save',
    !P.holdsPacked(BATCH) && pack(start).packed.length === 0 && new QueryObserver(start, { queryKey: BATCH, queryFn: () => ({}), enabled: false }).getCurrentResult().isPending)

  // The opened page asks before the copy has been read: its answer goes in when the copy lands — a newer one stays.
  const late = make()
  const waiting = new QueryObserver(late, { queryKey: SERIES, queryFn: () => rows, enabled: false })
  late.setQueryData(BATCH, { step_count: [] }, { updatedAt: T + 10 })
  P.holdPacked(late, saved.packed, T)
  waiting.updateResult()
  check('a question asked before the copy was read gets its rows with it', waiting.getCurrentResult().data?.length === 200 && cached(late, SERIES).state.isInvalidated)
  check('…and an answer read meanwhile is neither replaced nor marked out of date', late.getQueryData(BATCH).step_count.length === 0 && !cached(late, BATCH).state.isInvalidated)
  P.dropPacked()
  const broken = make()
  P.holdPacked(broken, [{ ...saved.packed[0], bytes: new Uint8Array([1, 2]) }], T)
  const pending = new QueryObserver(broken, { queryKey: saved.packed[0].queryKey, queryFn: () => rows, enabled: false }).getCurrentResult()
  check('bytes that can\'t be read are an answer the device doesn\'t have: the screen reads it', pending.isPending && !P.holdsPacked(saved.packed[0].queryKey))
  P.dropPacked()
  const open = make()
  P.holdPacked(open, saved.packed.map(p => ({ ...p, state: { ...p.state, dataUpdatedAt: Date.now() - R.KEEP_MS - 1000 } })), T)
  check('an app left open past the week shows no packed answer older than that, and does not count it as held',
    new QueryObserver(open, { queryKey: SERIES, queryFn: () => rows, enabled: false }).getCurrentResult().isPending && !P.holdsPacked(BATCH) && pack(open, Date.now()).packed.length === 0)
  P.dropPacked()
  // A copy from an earlier version, the bytes' own record, a sign-out: scripts/verify-kept-copy.cjs, on the real module.
  const A = require('../src/features/diary/readAheadRules.ts')
  const asked = []
  P.holdPacked(late, saved.packed.filter(p => p.queryKey[1] === 'metric-series').map(p => ({ ...p, queryKey: [...SERIES.slice(0, 4), 'x'], queryHash: JSON.stringify([...SERIES.slice(0, 4), 'x']) })), T)
  void A.missingOnly({ getQueryData: () => undefined, prefetchQuery: o => { asked.push(o.queryKey); return Promise.resolve() } }).prefetchQuery({ queryKey: [...SERIES.slice(0, 4), 'x'] })
  check('the Diary\'s read-ahead asks for no answer the device holds packed', asked.length === 0)
  P.dropPacked()
}

console.log(`${n} passed, 0 failed`)
