import { useState } from 'react'
import { Check, RotateCcw, X } from 'lucide-react'
import { ModalShell } from '../../../shared/modals'
import { Button, TonePill, cx } from '../../../shared/ui'
import { formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { todayStr } from '../../../shared/utils/dateUtils'
import { SERIES_UNSUPPORTED_TEXT, canAccept, seriesNextDays, shareMarks, unsupportedReason, type ImportCalendar, type ImportSeries } from './importCardRules'
import { useSeriesAnswer } from './useSeriesAnswer'

// A repeating iPhone event, asked about (docs/features/icloud-import.md §3, §7; owner, 07.12.2026: "If app detects a new
// repeating thing it should ask me first. comes to notifications. I accept or decline."). Opened from its notice
// (`/settings?tab=subscriptions&series=<uuid>`) or the card's list: the event, its calendar, the rule in words and its
// next days — or why the app can't follow it, and then only Decline.

const STATE_TEXT: Partial<Record<ImportSeries['state'], string>> = {
  accepted: 'Brought in as a repeat',
  declined: 'Declined · not asked again',
}

export function SeriesSheet({ series, calendar, onClose }: { series: ImportSeries | null; calendar: ImportCalendar | null; onClose: () => void }) {
  // The last one shown stays drawn while the sheet slides away.
  const [shown, setShown] = useState<{ s: ImportSeries; c: ImportCalendar | null } | null>(null)
  if (series && (shown?.s !== series || shown.c !== calendar)) setShown({ s: series, c: calendar })
  const answer = useSeriesAnswer()
  const s = series ?? shown?.s ?? null
  const c = series ? calendar : shown?.c ?? null
  const busy = answer.isPending ? answer.variables?.answer : undefined
  const next = s ? seriesNextDays(s.rule, todayStr()) : []
  const marks = c ? shareMarks(c) : []
  const send = (a: 'accept' | 'decline' | 'ask') => s && answer.mutate({ id: s.id, answer: a }, { onSuccess: r => { if (r.result !== 'asked') onClose() } })

  return (
    <ModalShell open={!!series} onClose={onClose} title="Repeating event" subtitle={c?.name} size="sm" dismissible={!busy}
      footer={s && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {s.state === 'declined' ? (
            <Button size="sm" icon={<RotateCcw />} loading={busy === 'ask'} disabled={!!busy} onClick={() => send('ask')}
              tip="Ask again: put it back with the repeating events to answer">Ask again</Button>
          ) : s.state !== 'accepted' && (
            <>
              <Button size="sm" variant="ghost" icon={<X />} loading={busy === 'decline'} disabled={!!busy} onClick={() => send('decline')}
                tip="Decline: never ask about it again">Decline</Button>
              {canAccept(s) && (
                <Button size="sm" variant="primary" icon={<Check />} loading={busy === 'accept'} disabled={!!busy} onClick={() => send('accept')}
                  tip="Accept: bring it into the app as a repeat">Accept</Button>
              )}
            </>
          )}
        </div>
      )}>
      {s && (
        <div className="flex flex-col gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="break-words text-lead font-semibold text-fg">{s.summary}</p>
            {c && (
              <p className="flex flex-wrap items-center gap-1.5 text-meta text-fg-2">
                <span aria-hidden className={cx('inline-block h-2.5 w-2.5 shrink-0 rounded-full', !c.color && 'bg-fg-faint')} style={c.color ? { backgroundColor: c.color } : undefined} />
                <span>{c.name}</span>
                {marks.map(m => <span key={m} className="text-fg-muted">· {m}</span>)}
              </p>
            )}
          </div>
          {s.unsupported ? (
            <div role="alert" className="flex flex-col gap-0.5">
              <p className="text-body font-semibold text-warn">{SERIES_UNSUPPORTED_TEXT}</p>
              <p className="text-meta text-fg-2">Why: {unsupportedReason(s.unsupported)}. Decline it, and it stays only on the iPhone.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="text-body text-fg">{s.words ?? 'Repeats'}</p>
              {next.length > 0 && (
                <div>
                  <p className="section-label">Next</p>
                  <ul className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-meta tabular-nums text-fg-2">
                    {next.map(d => <li key={d}>{formatWeekdayDate(d)}</li>)}
                  </ul>
                </div>
              )}
              {s.state === 'asked' && <p className="text-meta text-fg-muted">Accept makes one repeat in the app; its time and rule stay the iPhone’s. Decline leaves it only on the iPhone.</p>}
            </div>
          )}
          {STATE_TEXT[s.state] && <TonePill tone={s.state === 'accepted' ? 'success' : 'neutral'} className="self-start">{STATE_TEXT[s.state]}</TonePill>}
        </div>
      )}
    </ModalShell>
  )
}
