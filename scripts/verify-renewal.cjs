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
let now = 0; const real = { setTimeout, now: Date.now }; const timers = new Map(); let ids = 0
globalThis.setTimeout = (f, ms) => { timers.set(++ids, { f, at: now + ms }); return ids }; globalThis.clearTimeout = id => { timers.delete(id) }; Date.now = () => now
const breathe = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const pass = async ms => { const end = now + ms; for (;;) { await breathe(); const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].f() } now = end; await breathe() }
const fire = async n => { for (const f of [...(events[n] ?? [])]) f(); await breathe() }
const fresh = () => { const k = require.resolve('../src/shared/net/renewal.ts'); delete require.cache[k]; return require(k) }
const res = status => ({ status })

async function main() {
  console.log('Waiting for the server')
  {
    const M = fresh(); const tries = []; let down = true, out = null
    void M.renewPatiently(async () => { tries.push(now); if (down) throw new TypeError('Failed to fetch'); return res(200) }).then(r => { out = r })
    await pass(120_000)
    check('two minutes without a connection: it still asks, and never ends in "nobody is signed in"', out === null && tries.length > 10 && M.renewalTrouble(), tries.length)
    check('…a few times at first, then every eight seconds', tries[1] - tries[0] === 500 && tries.at(-1) - tries.at(-2) === 8000, tries.slice(0, 6))
    await pass(1000); down = false; await fire('online')
    check('the connection back: asked at once, and done', out?.status === 200 && !M.renewalTrouble())
    check('nothing is left listening', !events.online?.size && !events.visibilitychange?.size)
  }
  for (const [status, words] of [[503, 'a server that is down'], [500, 'a server that fails'], [429, '"too many requests"']]) {
    const M = fresh(); let n = 0, out = null; void M.renewPatiently(async () => res(++n < 4 ? status : 200)).then(r => { out = r }); await pass(20_000)
    check(`${words} is no answer about the sign-in`, out?.status === 200 && n === 4, [out, n])
  }
  for (const status of [400, 401, 403]) {
    const M = fresh(); let n = 0, out = null; void M.renewPatiently(async () => { n++; return res(status) }).then(r => { out = r }); await pass(60_000)
    check(`${status}, the server's own no, stands: asked once`, out?.status === status && n === 1, [out, n])
  }
  {
    const M = fresh(); let n = 0, out = null; const send = signal => { n++; return n === 1 ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))) : Promise.resolve(res(200)) }
    void M.renewPatiently(send).then(r => { out = r }); await pass(1000); M.askNow(); await pass(100); check('a try just sent is not cut off by an impatient tap', n === 1 && out === null)
    await pass(3000); M.askNow(); await pass(600); check('"Try again" ends one that hangs', out?.status === 200 && n === 2, [out, n])
  }
  {
    const M = fresh(); let n = 0, out = null; void M.renewPatiently(signal => { n++; return n === 1 ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))) : Promise.resolve(res(200)) }).then(r => { out = r })
    await pass(14_000); const before = n; await pass(2500); check('a line that hangs is given up after 15 s, and asked again', before === 1 && out?.status === 200 && n === 2, [before, n])
  }
  {
    globalThis.Response ??= class { constructor(body, o) { this.body = body; this.status = o.status } }
    const M = fresh(); let n = 0, out = null; void M.renewPatiently(async () => { n++; throw new TypeError('Failed to fetch') }).then(r => { out = r })
    await pass(5000); const tried = n; M.stopWaiting(); await pass(50)
    check('a sign-out does not wait: the renewal ends as "this sign-in is over", at once', out?.status === 400 && n === tried + 1 && !M.renewalTrouble(), [out?.status, tried, n])
    const H = fresh(); let ended = null; void H.renewPatiently(signal => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))))).then(r => { ended = r }); await pass(200); H.stopWaiting(); await pass(16_000)
    check('…also while a try hangs, and one the server does answer still counts', ended?.status === 400 && (await H.renewPatiently(async () => res(200))).status === 200, ended?.status)
  }
  globalThis.setTimeout = real.setTimeout; Date.now = real.now

  console.log('Never as nobody')
  const net = code('src/integrations/supabase/client.ts')
  check('a call that carries the app\'s own key although a sign-in is stored fails, before anything else, so no empty answer is shown or kept', /async function appFetch\([^)]*\): Promise<Response> \{\n  if \(asNobody\(input, init\)\) return new Response\(/.test(net) && /sent !== `Bearer \$\{supabaseKey\}`/.test(net) && /localStorage\.getItem\(supabaseSessionKey\) !== null/.test(net))
  { const { isDatabaseFailure } = require('../src/shared/query/readTrouble'), { PostgrestError } = require('@supabase/postgrest-js'); check('…and counts as a read that failed: the line over the page says so', isDatabaseFailure(new PostgrestError({ message: 'x', code: 'not_renewed', details: null, hint: null })) && /code: 'not_renewed'/.test(net)) }
  check('a sign-out ends the waiting first', /export async function signOut\(\) \{\n  \/\/[^\n]*\n  stopWaiting\(\)\n  await forgetThisDevicePush\(\)/.test(code('src/security/supabaseClient.ts')))
  check('while the app runs, the line over the page says that the server can\'t be reached', /useSyncExternalStore\(watchRenewal, renewalTrouble\) && navigator\.onLine !== false/.test(code('src/app/shell/ReadTrouble.tsx')))

  console.log('What stands meanwhile')
  const guard = code('src/security/sessionGuard.tsx'), auth = code('src/shared/hooks/useAuth.ts'), frame = code('src/app/shell/WaitingFrame.tsx'), client = code('src/integrations/supabase/client.ts')
  check('the frame stands only while a stored sign-in whose hour is over is renewed; the page waits for the answer', /if \(renewing\) return <>\{frame\}<\/>/.test(guard) && guard.indexOf('if (loading && likelySignedIn)') < guard.indexOf('if (renewing)') && /renewing: loading && holdsSignIn && !likelySignedIn/.test(auth))
  check('nobody signed in still goes to the login page', /if \(!session\) return <Navigate to="\/login" replace \/>/.test(guard))
  check('the frame reads nothing and names nobody: no query, no sign-in, no bell, no menu', !/useQuery|useAuth|supabase|queryClient|NotificationBell|SettingsMenu|AppShell\b.*from/.test(frame.replace(/\/\*\*[\s\S]*?\*\//g, '')) && /<MobileHeader waiting \/> : <AppTopBar waiting \/>/.test(frame))
  for (const f of ['MobileHeader', 'AppTopBar']) { const s = code(`src/app/shell/${f}.tsx`), i = s.indexOf('{!waiting && ('); check(`${f}: waiting, it is the page's name alone`, i > 0 && i < s.indexOf('<NotificationBell') && i < s.indexOf('<SettingsMenu') && i < s.indexOf('aria-label="Search') + 1e9 && s.indexOf('routeTitle(pathname)') < i) }
  check('only the renewal is patient: a sign-in with a password is not', /isCallTo\('\/auth\/v1\/token', input\) && \/\[\?&\]grant_type=refresh_token\\b\//.test(client))
  check('the kept answers still wait for the real session', /\} else if \(storedSessionIsLive\(\)\) \{\s+restoreNow\(qc, owner\)\s+\} else \{\s+restoreWaits = true/.test(code('src/shared/query/persist.ts')))
  check('the logo is in the app\'s offline copy', /includeAssets: \['favicon\.svg', 'logo\.svg'\]/.test(code('vite.config.ts')))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
