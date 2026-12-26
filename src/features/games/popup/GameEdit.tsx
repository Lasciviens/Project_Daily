import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { EntityModalPending, ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter, SkeletonText, SwitchLine } from '../../../shared/ui'
import { DateInput } from '../../../shared/components/DateInput'
import { FieldSelect } from '../../../shared/components/FieldSelect'
import { StarRating } from '../../../shared/components/StarRating'
import { dateInputToIso, diffPatch, isoToDateInput } from '../api/gameEdit'
import { STATUSES, STATUS_LABEL } from '../gamesMeta'
import { useGameDetail, useUpdateGame } from '../hooks/useGames'
import type { GamePatch, GameRecord, PlayStatus } from '../types'

function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return <label className={wide ? 'block sm:col-span-2' : 'block'}><span className="field-label">{label}</span>{children}</label>
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2"><legend className="mb-2 text-lead font-semibold text-fg">{title}</legend>{children}</fieldset>
}

const splitList = (s: string): string[] | null => {
  const list = s.split(',').map(x => x.trim()).filter(Boolean)
  return list.length ? list : null
}
const TEXT = 'input w-full'
const PICTURES = ['primary_cover_url', 'screenshot_url', 'fanart_url'] as const

/** Every field of a game's record. Save sends only what changed. */
function Form({ game, onClose }: { game: GameRecord; onClose: () => void }) {
  const update = useUpdateGame()
  const [f, setF] = useState(() => ({
    title: game.title, release_year: game.release_year?.toString() ?? '', publisher: game.publisher ?? '', developer: game.developer ?? '',
    series_name: game.series_name ?? '', description: game.description ?? '', storyline: game.storyline ?? '', genres: game.genres?.join(', ') ?? '',
    age_rating: game.age_rating ?? '', players: game.players ?? '', modes: game.modes?.join(', ') ?? '', primary_cover_url: game.primary_cover_url ?? '',
    screenshot_url: game.screenshot_url ?? '', fanart_url: game.fanart_url ?? '', play_status: game.play_status as string, rating: game.rating?.toString() ?? '',
    is_iconic: game.is_iconic, is_coop: game.is_coop, coop_notes: game.coop_notes ?? '', started_at: isoToDateInput(game.started_at), finished_at: isoToDateInput(game.finished_at),
    play_notes: game.play_notes ?? '', game_log: game.game_log ?? '', needs_review: game.needs_review,
  }))
  type Fields = typeof f
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => setF(p => ({ ...p, [k]: v }))
  const dirty = useDirty(f)
  const close = useGuardedClose(dirty && !update.isPending, onClose)
  // A picture's address stored before this rule may stay as it is.
  const missing = !f.title.trim() ? 'title' : PICTURES.find(k => f[k].trim() && f[k].trim() !== game[k] && !/^https?:\/\/\S+$/i.test(f[k].trim())) ?? null
  const problem = useFormProblem(missing === 'title' ? 'Give it a name' : missing ? 'Use a link that starts with https://' : null)
  const text = (k: { [K in keyof Fields]: Fields[K] extends string ? K : never }[keyof Fields], placeholder?: string) =>
    <input value={f[k]} aria-invalid={(!!problem.shown && k === missing) || undefined} onChange={e => set(k, e.target.value)} placeholder={placeholder} autoComplete="off" className={TEXT} />
  const area = (k: 'description' | 'storyline' | 'play_notes' | 'game_log', rows: number, placeholder?: string) =>
    <textarea value={f[k]} onChange={e => set(k, e.target.value)} rows={rows} placeholder={placeholder} className={`${TEXT} resize-y`} />

  // The patch the form describes right now. The same builder runs once as it opens (`initial`), and Save sends only
  // what differs — never the whole form.
  const build = (): GamePatch => {
    const none = (s: string) => s.trim() || null
    const rating = f.rating !== '' ? Number(f.rating) : null
    return {
      title: f.title.trim() || game.title, release_year: f.release_year.trim() ? Number(f.release_year) : null, publisher: none(f.publisher), developer: none(f.developer),
      series_name: none(f.series_name), description: none(f.description), storyline: none(f.storyline), genres: splitList(f.genres), age_rating: none(f.age_rating),
      players: none(f.players), modes: splitList(f.modes), primary_cover_url: none(f.primary_cover_url), screenshot_url: none(f.screenshot_url), fanart_url: none(f.fanart_url),
      play_status: f.play_status as PlayStatus, rating: rating != null && !isNaN(rating) ? Math.min(10, Math.max(0, rating)) : null, is_iconic: f.is_iconic, is_coop: f.is_coop,
      coop_notes: none(f.coop_notes), started_at: dateInputToIso(f.started_at), finished_at: dateInputToIso(f.finished_at), play_notes: none(f.play_notes), game_log: none(f.game_log),
      needs_review: f.needs_review,
    }
  }
  const [initial] = useState(build)
  // Hidden is no kind of progress: offered only while the game is.
  const statuses = [...STATUSES, ...(game.play_status === 'hidden' ? ['hidden'] : [])].map(s => ({ value: s, label: STATUS_LABEL[s] }))
  const save = () => {
    if (!problem.check()) return
    const patch = diffPatch(initial as Record<string, unknown>, build() as Record<string, unknown>) as GamePatch
    if (!Object.keys(patch).length) { onClose(); return }
    update.mutate({ id: game.id, patch }, { onSuccess: onClose })
  }

  return (
    <ModalShell
      onClose={close} onSubmit={save} dismissible={!update.isPending} size="lg" title="Edit game" subtitle={game.title}
      footer={(
        <FormFooter onCancel={close} busy={update.isPending} problem={problem.shown}>
          <Button variant="primary" loading={update.isPending} onClick={save}>Save</Button>
        </FormFooter>
      )}
    >
      <div className="flex flex-col gap-6">
        <Group title="Basics">
          <Field label="Title" wide>{text('title')}</Field>
          <Field label="Release year"><input value={f.release_year} onChange={e => set('release_year', e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" className={TEXT} /></Field>
          <Field label="Series">{text('series_name')}</Field>
          <Field label="Publisher">{text('publisher')}</Field>
          <Field label="Developer">{text('developer')}</Field>
          <Field label="Description" wide>{area('description', 3)}</Field>
          <Field label="Storyline" wide>{area('storyline', 2)}</Field>
        </Group>
        <Group title="Tags and pictures">
          <Field label="Genres, with commas">{text('genres', 'Platformer, RPG')}</Field>
          <Field label="Modes, with commas">{text('modes', 'Single-player, Co-op')}</Field>
          <Field label="Players">{text('players', '1-2')}</Field>
          <Field label="Age rating">{text('age_rating', 'PEGI 12')}</Field>
          <Field label="Cover address" wide>{text('primary_cover_url')}</Field>
          <Field label="Screenshot address">{text('screenshot_url')}</Field>
          <Field label="Fan art address">{text('fanart_url')}</Field>
        </Group>
        <Group title="My progress">
          <div>
            <span className="field-label">Status</span>
            <FieldSelect value={f.play_status} options={statuses} onChange={v => set('play_status', v)} label="Status" align="start" buttonClassName="input flex w-full items-center justify-between text-left">
              {shown => <><span className="truncate">{shown?.label}</span><ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" /></>}
            </FieldSelect>
          </div>
          <div>
            <span className="field-label">Your rating</span>
            <StarRating value={f.rating === '' ? null : Number(f.rating)} onChange={v => set('rating', String(v))} onClear={() => set('rating', '')} />
          </div>
          <Field label="Started"><DateInput optional value={f.started_at} onChange={v => set('started_at', v)} aria-label="Started" className={TEXT} /></Field>
          <Field label="Finished"><DateInput optional value={f.finished_at} onChange={v => set('finished_at', v)} aria-label="Finished" className={TEXT} /></Field>
          <div className="flex flex-wrap gap-x-5 sm:col-span-2">
            <SwitchLine dense on={f.is_iconic} onChange={v => set('is_iconic', v)} label="Iconic" />
            <SwitchLine dense on={f.is_coop} onChange={v => set('is_coop', v)} label="Co-op" tip="Co-op — two can play it together" />
            <SwitchLine dense on={f.needs_review} onChange={v => set('needs_review', v)} label="Needs review" tip="Needs review — it shows under Fix → Needs review until you clear it" />
          </div>
          {f.is_coop && <Field label="Co-op notes" wide>{text('coop_notes')}</Field>}
          <Field label="My notes" wide>{area('play_notes', 3, 'Your thoughts')}</Field>
          <Field label="Play log" wide>{area('game_log', 2, 'A running log, if you keep one…')}</Field>
        </Group>
      </div>
    </ModalShell>
  )
}

/** The edit form over the game's popup. It waits for a fresh read: what the page holds can be older than the last save elsewhere. */
export default function GameEdit({ gameId, onClose }: { gameId: string; onClose: () => void }) {
  const q = useGameDetail(gameId, { refetchOnMount: 'always' })
  if (q.data && q.isFetchedAfterMount) return <Form key={q.data.id} game={q.data} onClose={onClose} />
  if (q.isError || (q.isSuccess && !q.isFetching)) return <EntityModalPending query={q} what="game" size="lg" onClose={onClose} />
  return <ModalShell onClose={onClose} size="lg" title="Edit game"><SkeletonText lines={6} /></ModalShell>
}
