import { useState } from 'react'
import { useSetPlayStatus, useUpdateGame } from '../hooks/useGames'
import { STATUS_LABEL, STATUSES } from '../gamesMeta'
import { formatPlaytimeFromSeconds, playStatsOf } from '../gameStats'
import type { Game, PlayStatus } from '../types'
import { formatDate } from '../../../shared/utils/dateFormat'

// The personal side of a game — status, rating, flags, notes — for the
// Steam and PlayStation modals.
//
// Those two tabs used to be pure passthroughs: you could read Sony's and
// Valve's numbers and do nothing with them. Once migration 096 put provider
// games in the same table as the retro library, "mark this completed" became a
// thing that SHOULD work there and simply had not been wired.
//
// It is the same controls as the retro detail modal deliberately: a Steam game
// and a SNES game differ in where their metadata came from, not in what you do
// with them, and two divergent status pickers is how they drift apart.

export function LibraryControls({ entry, notImportedHint }: {
  entry: Game | null
  /** Shown when this game is not in the library yet — the controls need a row
   *  to write to, and inventing one silently from a modal would be a surprise. */
  notImportedHint: string
}) {
  const setStatus = useSetPlayStatus()
  const update = useUpdateGame()
  const [notes, setNotes] = useState<string | null>(null)

  if (!entry) {
    return (
      <div className="rounded-row border border-dashed border-line-strong p-3">
        <p className="text-meta text-fg-muted">{notImportedHint}</p>
      </div>
    )
  }

  const play = playStatsOf(entry)
  const patch = (p: Parameters<typeof update.mutate>[0]['patch']) => update.mutate({ id: entry.id, patch: p })
  const hidden = entry.play_status === 'hidden'

  return (
    <div className="group-box space-y-3 p-3">
      <div>
        <p className="section-label mb-1.5">Status</p>
        {hidden && (
          <p className="text-micro text-fg-muted mb-1.5">
            Hidden from the library grid. Picking a status below brings it back.
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.map(s => (
            <button key={s} type="button"
              onClick={() => setStatus.mutate({ id: entry.id, status: s as PlayStatus })}
              disabled={setStatus.isPending}
              aria-pressed={entry.play_status === s} className="pill-tab !h-9 px-3 disabled:opacity-50">{STATUS_LABEL[s] ?? s}</button>
          ))}
        </div>
      </div>

      <div>
        <div>
          <p className="section-label mb-1.5">My rating</p>
          <div className="grid w-full max-w-[24rem] grid-cols-10 gap-1">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(r => (
              <button key={r} type="button"
                onClick={() => patch({ rating: entry.rating === r ? null : r })}
                aria-pressed={entry.rating === r} aria-label={`Rating ${r}`} className="pill-tab !h-9 w-full justify-center !px-0">{r}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => patch({ is_iconic: !entry.is_iconic })}
          aria-pressed={entry.is_iconic} className="pill-tab !h-9 px-3">⭐ Iconic</button>
        <button type="button" onClick={() => patch({ is_coop: !entry.is_coop })}
          aria-pressed={entry.is_coop} className="pill-tab !h-9 px-3">2P Co-op</button>
        {/* Hiding is stored as a STATUS (migration 102), so it is the same on
            every device rather than a per-browser toggle — and it is the only
            way to hide a title the provider insists is a game. Un-hiding puts
            the row back at 'backlog': a status has to be *something*, and the
            one it had before hiding is not recorded anywhere. */}
        <button type="button"
          onClick={() => setStatus.mutate({ id: entry.id, status: (hidden ? 'backlog' : 'hidden') as PlayStatus })}
          disabled={setStatus.isPending}
          aria-pressed={hidden}
          className="pill-tab !h-9 px-3 disabled:opacity-50">{hidden ? '🙈 Hidden' : '🙈 Hide game'}</button>
        {(entry.started_at || entry.finished_at) && (
          <span className="min-h-[36px] px-2.5 text-micro text-fg-muted flex items-center">
            {entry.started_at && `▶ started ${formatDate(entry.started_at)}`}
            {entry.finished_at && ` · 🏁 finished ${formatDate(entry.finished_at)}`}
          </span>
        )}
      </div>

      <div>
        <p className="section-label mb-1">My notes</p>
        {/* Saves on blur, matching Media's personal_note convention — no Save
            button for a field nobody wants to confirm. */}
        <textarea
          value={notes ?? entry.play_notes ?? ''}
          onChange={e => setNotes(e.target.value)}
          onBlur={() => { if (notes !== null && notes !== (entry.play_notes ?? '')) patch({ play_notes: notes || null }) }}
          rows={2} placeholder="Anything you want to remember about this one…"
          className="input" />
      </div>

      {formatPlaytimeFromSeconds(play.seconds) && (
        <p className="text-micro text-fg-muted">
          ⏱ Played {formatPlaytimeFromSeconds(play.seconds)} in total{play.count != null ? ` · launched ${play.count}×` : ''}
        </p>
      )}
    </div>
  )
}
