#!/usr/bin/env node
/* Verification — the sign-in's renewal (src/shared/net/renewal.ts, the real module; integrations/supabase/client.ts,
 * security/sessionGuard.tsx, app/shell/WaitingFrame.tsx). Without a connection the app waits and stays signed in; only the
 * server or the owner ends a sign-in; at a start nothing of the account shows meanwhile, and nothing is ever asked as nobody
 * while a sign-in is stored. Run: node scripts/verify-renewal.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const code = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }

// Time and the browser, made up: the pauses pass as fast as they are asked for.
const events = {}
const target = { addEventListener: (n, f) => { (events[n] ??= new Set()).add(f) }, removeEventListener: (n, f) => { events[n]?.delete(f) } }
globalThis.window = target; globalThis.document = { visibilityState: 'visible', ...target }
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
let now = 0; const real = { setTimeout, now: Date.now }; const timers = new Map(); let ids = 0
globalThis.setTimeout = (f, ms) => { timers.set(++ids, { f, at: now + ms }); return ids }; globalThis.clearTimeout = id => { timers.delete(id) }; Date.now = () => now
const breathe = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const pass = async ms => { const end = now + ms; for (;;) { await breathe(); const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].f() } now = end; await breathe() }
const fire = async n => { for (const f of [...(events[n] ?? [])]) f(); await breathe() }
const fresh = () => { const k = require.resolve('../src/shared/net/renewal.ts'); delete require.cache[k]; return require(k) }
const res = status => ({ status })
const ask = (M, send, replaced = () => null) => M.renewPatiently(send, replaced)

async function main() {
  console.log('Waiting for the server')
  {
    const M = fresh(); const tries = []; let down = true, out = null
    void ask(M, async () => { tries.push(now); if (down) throw new TypeError('Failed to fetch'); return res(200) }).then(r => { out = r })
    await pass(120_000)
    check('two minutes without a connection: it still asks, and never ends in "nobody is signed in"', out === null && tries.length > 10 && M.renewalTrouble(), tries.length)
    check('…a few times at first, then every eight seconds', tries[1] - tries[0] === 500 && tries.at(-1) - tries.at(-2) === 8000, tries.slice(0, 6))
    await pass(1000); down = false; await fire('online')
    check('the connection back: asked at once, and done', out?.status === 200 && !M.renewalTrouble())
    check('nothing is left listening', !events.online?.size && !events.visibilitychange?.size)
  }
  for (const [status, words] of [[503, 'a server that is down'], [500, 'a server that fails'], [429, '"too many requests"']]) {
    const M = fresh(); let n = 0, out = null; void ask(M, async () => res(++n < 4 ? status : 200)).then(r => { out = r }); await pass(20_000)
    check(`${words} is no answer about the sign-in`, out?.status === 200 && n === 4, [out, n])
  }
  for (const status of [400, 401, 403]) {
    const M = fresh(); let n = 0, out = null; void ask(M, async () => { n++; return res(status) }).then(r => { out = r }); await pass(60_000)
    check(`${status}, the server's own no, stands: asked once`, out?.status === status && n === 1, [out, n])
  }
  {
    const M = fresh(); let n = 0, out = null; const send = signal => { n++; return n === 1 ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))) : Promise.resolve(res(200)) }
    void ask(M, send).then(r => { out = r }); await pass(1000); M.askNow(); await pass(100); check('a try just sent is not cut off by an impatient tap', n === 1 && out === null)
    await pass(3000); M.askNow(); await pass(600); check('"Try again" ends one that hangs', out?.status === 200 && n === 2, [out, n])
  }
  {
    const M = fresh(); let n = 0, out = null; void ask(M, signal => { n++; return n === 1 ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))) : Promise.resolve(res(200)) }).then(r => { out = r })
    await pass(14_000); const before = n; await pass(2500); check('a line that hangs is given up after 15 s, and asked again', before === 1 && out?.status === 200 && n === 2, [before, n])
  }
  {
    globalThis.Response ??= class { constructor(body, o) { this.body = body; this.status = o.status } }
    const M = fresh(); let n = 0, out = null; void ask(M, async () => { n++; throw new TypeError('Failed to fetch') }).then(r => { out = r })
    await pass(5000); const tried = n; M.stopWaiting(); await pass(50)
    check('a sign-out does not wait: the renewal ends as "this sign-in is over", at once', out?.status === 400 && n === tried + 1 && !M.renewalTrouble(), [out?.status, tried, n])
    const H = fresh(); let ended = null; void ask(H, signal => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))))).then(r => { ended = r }); await pass(200); H.stopWaiting(); await pass(3900); const early = ended; await pass(16_000)
    check('…a try under way gets four seconds more, so the server hears of it; one it answers still counts', early === null && ended?.status === 400 && (await ask(H, async () => res(200))).status === 200, ended?.status)
  }
  {
    const M = fresh(); let n = 0, out = null, other = null; void ask(M, async () => { n++; throw new TypeError('Failed to fetch') }, () => other).then(r => { out = r }); await pass(2000); const tried = n
    other = res(200); await pass(10_000)
    check('another sign-in stored by now: the old token is never sent again, not even once', out === other && n === tried, [out, tried, n])
  }

  console.log('The client itself (integrations/supabase/client.ts)')
  {
    const KEY = 'sb-mock-auth-token', store = new Map(); globalThis.localStorage = { getItem: k => store.get(k) ?? null }
    const put = (refresh_token, seconds) => store.set(KEY, JSON.stringify({ access_token: `access-${refresh_token}`, refresh_token, expires_at: Math.floor(now / 1000) + seconds, user: { id: 'u' } }))
    const js = require('sucrase').transform(code('src/integrations/supabase/client.ts').replace(/import\.meta\.env\.(\w+)/g, (_, k) => JSON.stringify({ VITE_SUPABASE_URL: 'https://mock.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'app-key' }[k] ?? '')), { transforms: ['typescript', 'imports'] }).code
    const sent = []; let answer = () => res(200), session = () => new Promise(() => {}), appFetch
    globalThis.fetch = async (u, init) => { sent.push([String(u), new Headers(init?.headers).get('authorization')]); return answer(u, init) }
    const mod = { exports: {} }, M = fresh()
    new Function('require', 'module', 'exports', js)(n => n === '@supabase/supabase-js' ? { createClient: (_u, _k, o) => { appFetch = o.global.fetch; return { auth: { getSession: () => session() } } } } : /renewal$/.test(n) ? M : require(path.join(__dirname, '../src/integrations/supabase', n)), mod, mod.exports)
    const { supabase, renewedSession } = mod.exports, U = 'https://mock.supabase.co', call = (p, token, init = {}) => appFetch(U + p, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} })
    put('R1', -60)
    for (const [p, what] of [['/rest/v1/tasks?select=*', 'a read'], ['/functions/v1/claude', 'a function'], ['/storage/v1/object/books', 'a file']]) { sent.length = 0; const r = [await call(p, 'app-key'), await call(p, null)]; check(`${what} as nobody, with a sign-in stored: never sent, a failure in plain words`, sent.length === 0 && r.every(x => x.status === 503) && /server can’t be reached/.test((await r[0].json()).message), sent) }
    sent.length = 0; await call('/rest/v1/tasks', 'access-R1'); await call('/storage/v1/object/public/games/a.jpg', null); await call('/auth/v1/logout', null); check('with the sign-in, a public picture and the sign-in server itself: sent', sent.length === 3, sent)
    store.clear(); sent.length = 0; await call('/rest/v1/tasks', 'app-key'); check('nobody signed in here: sent as before', sent.length === 1)

    const renew = t => appFetch(`${U}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', body: JSON.stringify({ refresh_token: t }) })
    put('R1', -60); sent.length = 0; answer = () => { throw new TypeError('Failed to fetch') }; let got = null; void renew('R1').then(r => { got = r }); await pass(3000); const tries = sent.length
    put('R3', 1800); await pass(20_000)
    check('another window renewed it: its sign-in is taken, the old token stays unsent', got?.status === 200 && (await got.json()).refresh_token === 'R3' && sent.length === tries && tries > 1, [got?.status, tries, sent.length])
    put('R4', -60); got = await renew('R1'); check('…also one whose hour is over by now: "no answer", so it is looked at again and never removed', got.status === 503)
    store.clear(); got = await renew('R1'); check('signed out in another window: nothing is sent', got.status === 503 && sent.length === tries)
    put('R1', -60); answer = () => res(200); got = await renew('R1'); check('the same sign-in: sent', got.status === 200 && sent.length === tries + 1)

    put('R1', -60); let s1 = null; void supabase.auth.getSession().then(r => { s1 = r }); await pass(14_900); const before = s1; await pass(200)
    check('a read or a save waits fifteen seconds for the renewal, no longer', before === null && s1?.data.session === null)
    put('R1', 80); let s2 = null; void supabase.auth.getSession().then(r => { s2 = r }); await pass(15_100); check('…and goes with the stored sign-in while its hour still runs', s2?.data.session?.access_token === 'access-R1')
    let s3 = null; void renewedSession().then(r => { s3 = r }); await pass(600_000); check('the start waits for as long as it takes', s3 === null)
    session = async () => ({ data: { session: { access_token: 'x' } }, error: null }); check('an answer is passed on at once', (await supabase.auth.getSession()).data.session.access_token === 'x')
  }
  globalThis.setTimeout = real.setTimeout; Date.now = real.now

  console.log('Never as nobody')
  const net = code('src/integrations/supabase/client.ts')
  { const { isDatabaseFailure } = require('../src/shared/query/readTrouble'), { PostgrestError } = require('@supabase/postgrest-js'); check('…and counts as a read that failed: the line over the page says so', isDatabaseFailure(new PostgrestError({ message: 'x', code: 'not_renewed', details: null, hint: null })) && /code: 'not_renewed'/.test(net)) }
  check('a sign-out ends the waiting first', /export async function signOut\(\) \{\n  \/\/[^\n]*\n  stopWaiting\(\)\n  await forgetThisDevicePush\(\)/.test(code('src/security/supabaseClient.ts')))
  check('while the app runs, the line over the page says that the server can\'t be reached', /useSyncExternalStore\(watchRenewal, renewalTrouble\) && online\n/.test(code('src/app/shell/ReadTrouble.tsx')))

  console.log('What stands meanwhile')
  const guard = code('src/security/sessionGuard.tsx'), auth = code('src/shared/hooks/useAuth.ts'), frame = code('src/app/shell/WaitingFrame.tsx'), client = code('src/integrations/supabase/client.ts')
  check('the frame stands only while a stored sign-in whose hour is over is renewed; the page waits for the answer', /if \(renewing\) return <>\{frame\}<\/>/.test(guard) && guard.indexOf('if (loading && likelySignedIn)') < guard.indexOf('if (renewing)') && /renewing: loading && holdsSignIn && !likelySignedIn/.test(auth))
  check('nobody signed in still goes to the login page', /if \(!session\) return <Navigate to="\/login" replace \/>/.test(guard))
  check('the frame reads nothing and names nobody: no query, no sign-in, no bell, no menu', !/useQuery|useAuth|supabase|queryClient|NotificationBell|SettingsMenu|AppShell\b.*from/.test(frame.replace(/\/\*\*[\s\S]*?\*\//g, '')) && /<MobileHeader waiting \/> : <AppTopBar waiting \/>/.test(frame) && /<BottomTabBar waiting \/>/.test(frame))
  check('the More sheet offers no notifications switch meanwhile', /\{!waiting && \(\s+<div className="flex flex-col">\s+<NotificationsControl/.test(code('src/app/shell/MoreSheet.tsx')) && /<MoreSheet waiting=\{waiting\}/.test(code('src/app/shell/BottomTabBar.tsx')))
  check('no session while one is stored is no answer: it is asked again, and only an empty store leads to the login page', /if \(!session && storedSessionUserId\(\)\) \{ again = setTimeout\(ask, 500\); return \}/.test(auth) && /if \(event === 'SIGNED_OUT'\) \{ setLoading\(false\); void clearAccountState\(\) \}/.test(auth))
  for (const f of ['MobileHeader', 'AppTopBar']) { const s = code(`src/app/shell/${f}.tsx`), i = s.indexOf('{!waiting && ('); check(`${f}: waiting, it is the page's name alone`, i > 0 && i < s.indexOf('<NotificationBell') && i < s.indexOf('<SettingsMenu') && [/label="Ask AI"/, /[lL]abel="Search|aria-label="Search/].every(x => i < s.search(x)) && s.indexOf('routeTitle(pathname)') < i) }
  check('only the renewal is patient: a sign-in with a password is not', /isCallTo\('\/auth\/v1\/token', input\) && \/\[\?&\]grant_type=refresh_token\\b\//.test(client))
  check('the kept answers still wait for the real session', /\} else if \(storedSessionIsLive\(\)\) \{\s+restoreNow\(qc, owner\)\s+\} else \{\s+restoreWaits = true/.test(code('src/shared/query/persist.ts')))
  check('the logo is in the app\'s offline copy', /includeAssets: \['favicon\.svg', 'logo\.svg'\]/.test(code('vite.config.ts')))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
