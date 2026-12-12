import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Apple, CalendarSearch, Check, KeyRound, RefreshCw, Repeat, Trash2, Unplug, Users, X } from 'lucide-react'
import { Button, MetaLine, ToneDot, TonePill, Truncate } from '../../../shared/ui'
import { entityModal } from '../../../shared/modals/useEntityModal'
import { formatDate, formatDateTime, formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { ConnectionCard } from '../../developer/components/ConnectionCard'
import { useImportList } from '../imports/useImport'
import { FreshSignInNote } from './FreshSignInNote'
import type { ICloudChanges, ICloudCheck, ICloudRead, ICloudReadRow, ICloudStatus } from './icloudApi'
import { useConnectICloud, useDisconnectICloud, useICloudChanges, useICloudStatus, useReadICloud, useRemoveICloudTest, useRunICloudCheck, useSignedInFreshly } from './useICloud'

// Settings → Subscriptions → Apple Calendar (iCloud), Phase 1 (owner,
// 29.10.2026: "I have to be sure that iCloud Calendar would work as good as
// Google Calendar"). Connect with an app-specific password, then the Apple
// check: test events in "Lasci · Test", what iCloud kept, and what to look for
// on the iPhone and Mac; then Read my calendars (read-only: the owner's own
// calendars this week, shown and never stored). docs/integrations/icloud-caldav.md.

const KEPT_LABEL: Record<string, string> = {
  summary: 'title', alarm: 'alert', description: 'notes', url: 'link', location: 'place', pin: 'map pin',
  travel: 'Time to Leave', tentative: 'Maybe', private: 'private', free: 'Free', allDay: 'all day', rrule: 'repeat', exdate: 'day left out',
}

/** What the owner checks on the iPhone and Mac for each test event. */
function lookFor(key: string, day: string): string {
  const d = (n: number) => formatDate(shiftDateStr(day, n))
  switch (key) {
    case 'alarm': return 'One alert 10 minutes before (not two)'
    case 'notes': return 'Notes on three lines; the link opens the app'
    case 'place': return 'A map with a pin at Oslo S; "Time to Leave" may be offered'
    case 'maybe': return 'Shown as Maybe (tentative)'
    case 'private': return 'Marked private'
    case 'free': return 'Shown as Free'
    case 'allday': return 'At the top of the day, all day'
    case 'repeat': return `At 18:00 on ${d(0)}, ${d(2)} and ${d(3)} — not on ${d(1)}`
    case 'emoji': return 'The 🏋️ and æøå look right'
    default: return ''
  }
}

/** Connect, or (renew) a new app-specific password for the Apple ID already connected — Apple ends the old one when
 *  the Apple ID password changes, and an area on Apple can't be disconnected meanwhile. */
function ConnectForm({ renew, onDone }: { renew?: boolean; onDone?: () => void }) {
  const [appleId, setAppleId] = useState('')
  const [password, setPassword] = useState('')
  const connect = useConnectICloud()
  // Asked first: Apple shows a new password only once, so the sign-in comes before it is made.
  const fresh = useSignedInFreshly()
  if (fresh.data === false) {
    // Confirmed, the check reads true and the form shows (useConfirmPassword sets it).
    return <FreshSignInNote what={renew ? 'a new Apple password' : 'connecting'} after="before you make the Apple password, which Apple shows only once" />
  }
  return (
    <form className="flex max-w-md flex-col gap-2" onSubmit={e => {
      e.preventDefault()
      if (connect.isPending) return
      connect.mutate({ appleId, appPassword: password, renew }, { onSuccess: () => { setPassword(''); onDone?.() } })
    }}>
      <ol className="list-inside list-decimal space-y-0.5 text-meta text-fg-2">
        <li>At <a href="https://account.apple.com" target="_blank" rel="noreferrer" className="text-accent-600 underline">account.apple.com</a>: Sign-In and Security → App-Specific Passwords → make one called "Lasci's Board".</li>
        <li>Enter {renew ? 'that password here (for the Apple ID already connected)' : 'your Apple ID email and that password here'} — never your Apple ID password.</li>
      </ol>
      {!renew && <input className="input" type="email" autoComplete="username" placeholder="Apple ID email" value={appleId} onChange={e => setAppleId(e.target.value)} />}
      <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder="App-specific password (abcd-efgh-ijkl-mnop)" value={password} onChange={e => setPassword(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" loading={connect.isPending} disabled={(!renew && !appleId.trim()) || !password.trim()} tip={renew ? 'Save the new password' : 'Connect iCloud'}>{renew ? 'Save' : 'Connect'}</Button>
        {renew && <Button variant="ghost" onClick={onDone}>Cancel</Button>}
      </div>
      <p className="text-meta text-fg-muted">Only the server keeps the password (never this browser), and it is used only for your calendars. Revoke it any time at account.apple.com.</p>
    </form>
  )
}

function CheckResult({ result }: { result: ICloudCheck }) {
  return (
    <div className="mt-3 flex flex-col gap-3">
      <ul className="flex flex-col gap-1">
        {result.steps.map(s => (
          <li key={s.step} className="flex items-start gap-2 text-meta">
            <ToneDot tone={s.ok ? 'success' : 'danger'} className="mt-1.5" />
            <span className="min-w-0"><span className="font-semibold text-fg">{s.step}</span> <span className="text-fg-2">· {s.detail}</span></span>
          </li>
        ))}
      </ul>
      {result.message && <p className="text-meta text-fg-2">{result.message}</p>}
      {result.events && result.day && (
        <div>
          <p className="section-label">On your iPhone and Mac — "{result.calendar}" (purple), {formatDate(result.day)}</p>
          <ul className="mt-1 flex flex-col divide-y divide-line">
            {result.events.map(e => (
              <li key={e.key} className="flex flex-col gap-1 py-2">
                <span className="text-body font-semibold text-fg">{e.label}</span>
                <span className="text-meta text-fg-2">{lookFor(e.key, result.day!)}</span>
                <span className="flex flex-wrap gap-1">
                  {!e.written && <TonePill tone="danger">iCloud refused it ({e.status})</TonePill>}
                  {e.kept && Object.entries(e.kept).filter(([k]) => k !== 'summary').map(([k, ok]) => (
                    <TonePill key={k} tone={ok ? 'success' : 'warn'} className="[&_svg]:h-3 [&_svg]:w-3">
                      {ok ? <Check aria-label="kept" /> : <X aria-label="lost" />} {KEPT_LABEL[k] ?? k}
                    </TonePill>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function ChangesResult({ result }: { result: ICloudChanges }) {
  if (!result.tokenWorked) return <p className="mt-2 text-meta text-fg-2">{result.message}</p>
  if (!result.changes.length) return <p className="mt-2 text-meta text-fg-2">No changes yet — move or rename a test event on your iPhone, wait a moment, then check again.</p>
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {result.changes.map((c, i) => (
        <li key={i} className="text-meta text-fg-2"><span className="font-semibold text-fg">{c.kind === 'removed' ? 'Removed' : 'Changed'}</span> · {c.title} · {c.starts}</li>
      ))}
    </ul>
  )
}

/** A calendar's own colour, as on the iPhone (its colour is the owner's data, not a theme colour). */
function CalendarDot({ color, name }: { color: string | null; name: string }) {
  return color
    ? <span role="img" aria-label={name} title={name} className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
    : <span role="img" aria-label={name} title={name} className="inline-flex shrink-0"><ToneDot tone="neutral" /></span>
}

function ReadRowItem({ row }: { row: ICloudReadRow }) {
  return (
    <li className="flex min-w-0 items-center gap-2 py-1.5">
      <span className="w-[3.25rem] shrink-0 text-meta tabular-nums text-fg-muted">{row.time ?? 'All day'}</span>
      <CalendarDot color={row.color} name={row.calendar} />
      <Truncate className="min-w-0 flex-1 text-body text-fg">{row.title}</Truncate>
      <span className="flex shrink-0 items-center gap-1.5 text-meta text-fg-muted [&_svg]:h-3.5 [&_svg]:w-3.5">
        {row.since && <span>since {formatDate(row.since)}</span>}
        {row.zone && <span>{row.zone} time</span>}
        {row.repeats && <Repeat aria-label="repeats" />}
        {row.invitation && <Users aria-label="invitation" />}
      </span>
    </li>
  )
}

/** Read my calendars: what the app sees in the owner's own calendars, to hold up against the iPhone. */
function ReadResult({ result }: { result: ICloudRead }) {
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div>
        <p className="section-label">Your calendars · {formatDate(result.fromDay)} – {formatDate(result.toDay)}</p>
        <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
          {result.calendars.map((c, i) => (
            <li key={i} className="flex items-center gap-1.5 text-meta text-fg-2">
              <CalendarDot color={c.color} name={c.name} />
              <span>{c.name}</span>
              {c.problem ? <span className="text-danger">· {c.problem}</span> : <span className="tabular-nums text-fg-muted">· {c.count}</span>}
            </li>
          ))}
        </ul>
        {result.skipped > 0 && <p className="mt-1 text-meta text-fg-muted">{result.skipped} more calendar{result.skipped === 1 ? '' : 's'} not read (the test reads 20).</p>}
        {result.expanded !== null && (
          <p className="mt-1 text-meta text-fg-2">
            {result.expanded ? 'Repeating events came split into their days.' : 'iCloud gave some repeating events as one series — they are listed at the end.'}
          </p>
        )}
      </div>
      {result.calendars.length === 0 ? (
        <p className="text-meta text-fg-2">
          No event calendar found.{result.listing?.length ? ` iCloud listed: ${result.listing.join(' · ')}` : ' iCloud listed nothing.'} Send this line to Claude.
        </p>
      ) : result.days.length === 0 && result.series.length === 0 && <p className="text-meta text-fg-2">Nothing in your calendars this week.</p>}
      {result.days.map(d => (
        <div key={d.day}>
          <p className="section-label">{formatWeekdayDate(d.day)}</p>
          <ul className="mt-0.5 flex flex-col divide-y divide-line">
            {d.events.map((e, i) => <ReadRowItem key={i} row={e} />)}
          </ul>
          {d.more > 0 && <p className="text-meta text-fg-muted">+{d.more} more</p>}
        </div>
      ))}
      {result.series.length > 0 && (
        <div>
          <p className="section-label">Repeating · as one series</p>
          <ul className="mt-0.5 flex flex-col divide-y divide-line">
            {result.series.map((e, i) => <ReadRowItem key={i} row={e} />)}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Changes from Apple Calendar (2c): when the app last read them, and a problem when there is one — never silent. */
function ReadBackLine({ readBack }: { readBack: ICloudStatus['readBack'] }) {
  const rows = Object.values(readBack ?? {}).filter((r): r is { syncedAt: string | null; problem: string | null } => !!r)
  if (!rows.length) return null
  const last = rows.map(r => r.syncedAt).filter((x): x is string => !!x).sort().pop()
  const problems = [...new Set(rows.map(r => r.problem).filter((x): x is string => !!x))]
  return (
    <>
      <p className="mt-2 text-meta text-fg-muted">Changes from Apple Calendar: {last ? `last read ${formatDateTime(last)}` : 'not read yet'}</p>
      {problems.map(p => <p key={p} role="alert" className="text-meta text-danger">{p}</p>)}
    </>
  )
}

/** Where the iPhone calendars are picked: their list moved to Settings → Calendar (11.12.2026, the lead's proposal "Move it
 *  to Calendar (Recommended)", which the owner chose); this card keeps connect, disconnect and status. The count only
 *  when the list was already read in this visit: the list reads the iCloud home, so never a read just for this line. */
function IphoneCalendarsLine() {
  const list = useImportList({ enabled: false }).data
  const picked = list?.calendars.filter(c => c.picked).length
  return (
    <MetaLine className="mt-1 text-meta text-fg-muted" items={[
      'iPhone calendars',
      list && `${picked} of ${list.max} in`,
      <Link key="to" to="/settings?tab=calendar" className="font-semibold text-accent-600" title="Settings → Calendar: pick the iPhone calendars that come into the app">Settings → Calendar</Link>,
    ]} />
  )
}

export function ICloudCard() {
  const status = useICloudStatus()
  const disconnect = useDisconnectICloud()
  const check = useRunICloudCheck()
  const changes = useICloudChanges()
  const remove = useRemoveICloudTest()
  const read = useReadICloud()
  const [renewing, setRenewing] = useState(false)
  const s = status.data
  const connected = !!s?.connected
  // A new app-specific password, offered where something failed (Apple ended the old one, a lost key) or while the
  // stored one isn't sealed yet — not a standing button.
  const canRenew = !!s?.lastError || s?.passwordSealed === false
  // The last check stays on the server: the list survives the trip to the Calendar app.
  const result = check.data ?? s?.lastCheck ?? null
  const hasTest = !!(s?.hasTest || check.data)

  async function runCheck() {
    if (result?.events) {
      const ok = await entityModal.confirm({
        title: 'Run the Apple check again?',
        message: 'The test events are written again, over anything you moved, and "Check changes" starts over from now. Check changes first if you moved an event.',
        confirmLabel: 'Run again',
      })
      if (!ok) return
    }
    changes.reset()
    check.mutate()
  }

  async function removeTest() {
    const ok = await entityModal.confirm({
      title: s?.testIsApps === false ? 'Remove the test events?' : 'Remove the test calendar?',
      message: s?.testIsApps === false
        ? `The check's events go from "${result?.calendar ?? 'your test calendar'}" in iCloud, on every device; the calendar itself stays. This can't be undone.`
        : '"Lasci · Test" and its events go from iCloud, on every device. This can\'t be undone.',
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (ok) remove.mutate(undefined, { onSuccess: () => { check.reset(); changes.reset() } })
  }

  async function disconnectICloud() {
    const ok = await entityModal.confirm({
      title: 'Disconnect iCloud?',
      message: `The app forgets the app-specific password (Apple shows a password only once — connecting again takes a new one).${hasTest ? ' The test calendar stays in iCloud: remove it first if you\'re done with it.' : ''} Then revoke the password at account.apple.com. This can't be undone.`,
      confirmLabel: 'Disconnect',
      destructive: true,
    })
    if (ok) disconnect.mutate(undefined, { onSuccess: () => { check.reset(); changes.reset(); read.reset() } })
  }

  return (
    <ConnectionCard service="icloud" kind="user" icon={<Apple />} name="Apple Calendar (iCloud)" account={s?.appleId}
      description="Writes straight into Apple Calendar through iCloud, and brings in the iPhone calendars you pick. The check and the read test what iCloud keeps and what the app can see."
      status={status.isLoading || status.isError ? 'unknown' : connected ? 'connected' : 'disconnected'}
      details={[
        s?.connectedAt ? `Since ${formatDateTime(s.connectedAt)}` : null,
        connected && s?.passwordSealed === false ? 'Password not encrypted yet' : null,
      ]}>
      {status.isLoading ? null : status.isError ? (
        // Never the Connect form on a failed read: Apple shows a password only once.
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-meta text-danger">{status.error instanceof Error ? status.error.message : 'The iCloud connection could not be read'}</p>
          <Button size="sm" onClick={() => status.refetch()}>Retry</Button>
        </div>
      ) : !connected ? <ConnectForm /> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={runCheck} loading={check.isPending} tip={result?.events ? 'Run the check again' : 'Run the Apple check'}>{result?.events ? 'Run again' : 'Run check'}</Button>
            {hasTest && (
              <Button size="sm" icon={<RefreshCw />} onClick={() => changes.mutate()} loading={changes.isPending}>Check changes</Button>
            )}
            {hasTest && (
              <Button size="sm" icon={<Trash2 />} onClick={removeTest} loading={remove.isPending} tip={s?.testIsApps === false ? 'Remove the test events' : 'Remove the test calendar'}>Remove test</Button>
            )}
            <Button size="sm" icon={<CalendarSearch />} onClick={() => read.mutate()} loading={read.isPending} tip="Read my calendars">Read</Button>
            <Button size="sm" icon={<Unplug />} onClick={disconnectICloud} loading={disconnect.isPending}>Disconnect</Button>
          </div>
          {s?.lastError && <p role="alert" className="mt-2 text-meta text-danger">Last problem: {s.lastError}</p>}
          {(canRenew || renewing) && (
            <div className="mt-2">
              {renewing ? <ConnectForm renew onDone={() => setRenewing(false)} />
                : <Button size="sm" icon={<KeyRound />} onClick={() => setRenewing(true)} tip="New app password">New password</Button>}
            </div>
          )}
          {s?.notSent && (
            <p role="alert" className="mt-2 text-meta text-warn">
              {s.notSent.count === 1 ? '1 event' : `${s.notSent.count} events`} not sent to Apple Calendar yet{s.notSent.reason ? ` — ${s.notSent.reason}` : ''}
            </p>
          )}
          <ReadBackLine readBack={s?.readBack} />
          <IphoneCalendarsLine />
          {changes.data && <ChangesResult result={changes.data} />}
          {read.data && <ReadResult result={read.data} />}
          {result && <CheckResult result={result} />}
        </>
      )}
    </ConnectionCard>
  )
}
