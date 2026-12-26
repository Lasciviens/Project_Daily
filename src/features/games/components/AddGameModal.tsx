import { useState } from 'react'
import { useCreateGame } from '../hooks/useGames'
import { InfoBubble } from '../../../shared/components/InfoBubble'
import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, SwitchLine } from '../../../shared/ui'
import { STATUS_LABEL, STATUSES } from '../gamesMeta'
import type { PlayStatus } from '../types'
import { Select } from '../../../shared/components/Select'

// Manual "new game" flow — a genuinely NEW capability. The old RP5 site had
// no add-game UI reachable from this app at all (games arrived via RP5's own
// admin.html / IGDB Bridge, both retired). Covers every field the schema
// actually has (not just title/system) per the real complaint that this
// form only exposed 3-4 fields while the game's own detail page shows far
// more — description, genres, cover art etc. can now all be set at
// creation time instead of requiring an immediate follow-up edit.

const inputCls = 'input'
const labelCls = 'field-label'

interface Props {
  open: boolean
  onClose: () => void
}

/** Each opening is a new form, so it starts empty; it stays while it closes, for its animation. */
export function AddGameModal({ open, onClose }: Props) {
  const [was, setWas] = useState(open)
  const [opening, setOpening] = useState(0)
  if (open !== was) { setWas(open); if (open) setOpening(n => n + 1) }
  return <Form key={opening} open={open} onClose={onClose} />
}

function Form({ open, onClose }: Props) {
  const [title, setTitle]           = useState('')
  const [year, setYear]             = useState('')
  const [publisher, setPublisher]   = useState('')
  const [developer, setDeveloper]   = useState('')
  const [seriesName, setSeriesName] = useState('')
  const [description, setDescription] = useState('')
  const [genres, setGenres]         = useState('')
  const [coverUrl, setCoverUrl]     = useState('')
  const [status, setStatus]         = useState<PlayStatus>('backlog')
  const [iconic, setIconic]         = useState(false)
  const [coop, setCoop]             = useState(false)
  const [system, setSystem]         = useState('')
  const [emulator, setEmulator]     = useState('')
  const create = useCreateGame()

  const dirty = useDirty({ title, year, publisher, developer, seriesName, description, genres, coverUrl, status, iconic, coop, system, emulator })
  const close = useGuardedClose(dirty && !create.isPending, onClose)
  const badLink = !!coverUrl.trim() && !/^https?:\/\/\S+$/i.test(coverUrl.trim())
  const problem = useFormProblem(!title.trim() ? 'Give it a name' : badLink ? 'Use a link that starts with https://' : null)

  async function handleSave() {
    if (!problem.check()) return
    try {
      await create.mutateAsync({
        title: title.trim(),
        release_year: year.trim() ? Number(year.trim()) : null,
        publisher: publisher.trim() || null,
        developer: developer.trim() || null,
        series_name: seriesName.trim() || null,
        description: description.trim() || null,
        genres: genres.trim() ? genres.split(',').map(g => g.trim()).filter(Boolean) : null,
        primary_cover_url: coverUrl.trim() || null,
        play_status: status,
        is_iconic: iconic,
        is_coop: coop,
        system: system.trim() || null,
        emulator: emulator.trim() || null,
      })
      onClose()
    } catch { /* useMutationWithFeedback already toasts; avoids an unhandled rejection */ }
  }

  return (
    <ModalShell
      open={open}
      onClose={close}
      onSubmit={() => { void handleSave() }}
      title="New game"
      size="md"
      dismissible={!create.isPending}
      bodyClassName="px-4 py-4 sm:px-5"
      footer={(
        <FormFooter onCancel={close} busy={create.isPending} problem={problem.shown}>
          <Button variant="primary" onClick={() => { void handleSave() }} loading={create.isPending}>Add</Button>
        </FormFooter>
      )}
    >
      <div className="flex flex-col gap-4">
        <div>
          <label className={labelCls}>Title *</label>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Chrono Trigger" className={inputCls} autoFocus data-autofocus aria-invalid={(!!problem.shown && !title.trim()) || undefined} />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>Release year</label>
            <input value={year} onChange={e => setYear(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="1995" className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Series</label>
            <input value={seriesName} onChange={e => setSeriesName(e.target.value)} placeholder="Optional" className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Publisher</label>
            <input value={publisher} onChange={e => setPublisher(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Developer</label>
            <input value={developer} onChange={e => setDeveloper(e.target.value)} className={inputCls} />
          </div>
        </div>

        <div>
          <label className={labelCls}>Genres (comma-separated)</label>
          <input value={genres} onChange={e => setGenres(e.target.value)} placeholder="RPG, Adventure" className={inputCls} />
        </div>
        <div>
          <label className={labelCls}>Description</label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} className={`${inputCls} resize-none`} />
        </div>
        <div>
          <label className={labelCls}>Cover image URL</label>
          <input value={coverUrl} onChange={e => setCoverUrl(e.target.value)} inputMode="url" aria-invalid={(!!problem.shown && badLink) || undefined} className={inputCls} />
        </div>

        <div>
          <label className={labelCls}>Status</label>
          <Select aria-label="Status" value={status} onChange={e => setStatus(e.target.value as PlayStatus)} className={inputCls}>
            {STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
        </div>
        <div className="flex items-center gap-4">
          <SwitchLine on={iconic} onChange={setIconic} label="⭐ Iconic" />
          <SwitchLine on={coop} onChange={setCoop} label="2P Co-op" />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={`${labelCls} flex items-center gap-1`}>
              System
              <InfoBubble label="What does System mean?">
                Which console/handheld this game runs on (e.g. "SNES", "PS2"). You can add more systems for the same game later from its detail page.
              </InfoBubble>
            </label>
            <input value={system} onChange={e => setSystem(e.target.value)} placeholder="SNES" className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Emulator</label>
            <input value={emulator} onChange={e => setEmulator(e.target.value)} placeholder="Optional" className={inputCls} />
          </div>
        </div>
        <p className="text-micro text-fg-muted">
          Everything else (screenshots, play notes, start/finish dates…) can be filled in from the game's detail page afterward.
        </p>
      </div>
    </ModalShell>
  )
}
