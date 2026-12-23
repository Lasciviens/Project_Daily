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
  /if \(owner !== forUser \|\| storedSessionUserId\(\) !== forUser\) return\s+try \{\s+hydrate\(qc, copy\.state\)/.test(persist))
check('a start reads every kept answer again (they are marked out of date)',
  /qc\.invalidateQueries\(\{ refetchType: 'none', predicate: q => q\.state\.dataUpdatedAt <= savedAt \}\)/.test(persist))
check('nothing is written while signed out or for another account',
  /if \(!qc \|\| !userId \|\| userId !== owner\) return/.test(persist))
check('only answers go into the copy: no mutations, and each query through keepsQuery',
  /shouldDehydrateMutation: \(\) => false/.test(persist) && /shouldDehydrateQuery: q => !unclonable\.has\(q\.queryHash\) && keepsQuery\(/.test(persist))
check('forgetting drops the owner, a waiting copy, the pending save and the memory, and hands back the device delete',
  /export function forgetKeptAnswers\(\): Promise<void> \{\s+owner = null\s+restoreWaits = false\s+firstUnsavedAt = 0\s+if \(saveTimer\) \{ clearTimeout\(saveTimer\); saveTimer = null \}\s+try \{ client\?\.clear\(\) \} catch \{[^}]*\}\s+openReads\(\)\s+return typeof indexedDB !== 'undefined' \? deleteCopy\(\) : Promise\.resolve\(\)/.test(persist))
check('anyone but the owner signing in drops what is in memory and on the device first (also after a sign-out elsewhere left no owner)',
  /export function confirmAnswersOwner\(userId: string\): void \{\s+if \(owner !== userId\) void forgetKeptAnswers\(\)\s+owner = userId\s+if \(restoreWaits && client\) restoreNow\(client, userId\)/.test(persist))
check('the copy goes in at the start only while the stored session\'s access is still running; an expired one waits for the real session',
  /\} else if \(storedSessionIsLive\(\)\) \{\s+restoreNow\(qc, owner\)\s+\} else \{\s+restoreWaits = true/.test(persist))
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
  (auth.match(/if \(session\) confirmAnswersOwner\(session\.user\.id\)/g) || []).length === 2 && /if \(event === 'SIGNED_OUT'\) void clearAccountState\(\)/.test(auth))
const guard = src('src/security/sessionGuard.tsx')
check('the shell draws on the stored sign-in only while the session is read; no session still goes to login',
  /if \(loading && likelySignedIn\) return <>\{children\}<\/>/.test(guard) && /if \(!session\) return <Navigate to="\/login" replace \/>/.test(guard))
const stored = src('src/security/storedSession.ts')
check('the stored sign-in hint needs a user id and a refresh token, and hands out neither token',
  /if \(typeof id !== 'string' \|\| !id \|\| typeof session\?\.refresh_token !== 'string'\) return null/.test(stored) && !/access_token/.test(stored) && /return \{ userId: id, live: /.test(stored))
check('…reads this project\'s exact key, never a look-alike (the site\'s origin is shared)',
  /localStorage\.getItem\(supabaseSessionKey\)/.test(stored) && !/localStorage\.key\(/.test(stored)
  && /export const supabaseSessionKey = `sb-\$\{new URL\(supabaseUrl\)\.hostname\.split\('\.'\)\[0\]\}-auth-token`/.test(src('src/integrations/supabase/client.ts')))
check('…and is "live" only while the access token\'s own hour runs', /live: typeof until === 'number' && until \* 1000 > Date\.now\(\)/.test(stored))
check('the shell draws on the hint only while it is live', /useState\(\(\) => storedSessionIsLive\(\)\)/.test(auth))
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
check('…then the device copy goes, a caught error reads the kept answers fresh, an uncaught one reloads',
  /const gone = deleteCopy\(\)\s+if \(kind === 'caught'\) \{[^}]*void qc\.resetQueries\(\{ predicate: unread \}\)\s+return\s+\}/.test(persist) && /void gone\.then\(reload\)/.test(persist))
check('…once: a second error within a minute never reloads again (a real bug must not loop)',
  /if \(Date\.now\(\) - reloaded < RELOAD_ONCE_MS\) return\s+try \{ sessionStorage\.setItem\(RELOADED_KEY, String\(Date\.now\(\)\)\) \} catch \{ return \}/.test(persist))
check('the backend connection opens with the page (preconnect, without cookies)',
  /<link rel="preconnect" href="%VITE_SUPABASE_URL%" crossorigin \/>/.test(src('index.html')))

console.log(`${n} passed, 0 failed`)
