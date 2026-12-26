import { useMemo, useState } from 'react'
import { Pencil, Play } from 'lucide-react'
import { ModalShell, useEntityModal, useFormProblem, useGuardedClose } from '../../shared/modals'
import { Button, Truncate } from '../../shared/ui'
import { LINK_PROBLEM, linkIsBad } from '../../shared/utils/linkProblem'
import { useExerciseGifOverrides, useUpsertExerciseGifOverride, useDeleteExerciseGifOverride } from './hooks/useExerciseGifOverrides'
import type { ExerciseMediaChoice, ExercisePopupPictures } from './exerciseGifResolver'
import { useExerciseImageDb } from './hooks/useExerciseImageDb'
import { useExerciseMedia } from './hooks/useExerciseMedia'

// ─────────────────────────────────────────────────────────────────────────────
//  Exercise pictures and demo GIFs.
//  HEVY FIRST (migration 154, 14.10.2026 — owner: "change that as primarily
//  to Hevy"): Hevy's exercise templates carry `thumbnail_url`, stored by both
//  syncs. The small thumbnail is Hevy's. The popup puts the animated GIF big
//  on top and Hevy's still small below (owner, 25.10.2026: "Hevy picture
//  below, and GIF above"); exerciseGifResolver.ts has the order.
//
//  FALLBACK / ANIMATED DEMO: JahelCuadrado/ExerciseGymGifsDB — 1323 animated
//  exercise GIFs with a clean JSON manifest, served CORS-open from jsDelivr (no
//  API key, no proxy, works from a static GitHub Pages client). Hevy exercise
//  names ("Bench Press (Barbell)") don't match the dataset's ("Barbell Bench
//  Press") exactly, so we fuzzy-match at runtime: normalize → token-overlap
//  (Jaccard) + an equipment-hint bonus, best match above a threshold, else
//  null (graceful fallback — never a broken img).
//
//  SELF-HOST PATH: the dataset's own gifUrl is used as-is, so every GIF URL is
//  anchored to `GIF_SOURCE`. To move off the public CDN onto our own Supabase
//  Storage later, mirror the repo's gifs into a bucket and rewrite `gifUrl` (or
//  swap `GIF_SOURCE`) — the matching/UI code below doesn't change. This is a
//  separate concern from the manual-override table below: overrides only ever
//  store a URL, never binary GIF data, so self-hosting the DATASET and
//  overriding individual MATCHES can be done independently of each other.
//
//  MANUAL OVERRIDES (migration 082, exercise_gif_overrides) — the fuzzy
//  matcher has no ground truth to correct itself against, so a wrong match
//  (or a real exercise this 1323-entry dataset just doesn't have) had no fix
//  short of a code change. `resolveExerciseGif` checks a per-user override
//  table FIRST, keyed on the exercise's stable `exercise_template_id` (never
//  its title, which the user can rename inside Hevy itself) before falling
//  back to the fuzzy matcher. An override picks the animated DEMO (the
//  popup's top picture); Hevy's picture stays the thumbnail. `ExerciseGifPicker` is the editor UI — it
//  reuses the SAME already-fetched dataset (useExerciseImageDb) for
//  searching a better match, or accepts any pasted URL for an exercise the
//  dataset has no entry for at all.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An exercise's picture: Hevy's own first, else its demo GIF (a manual
 * override or the name match). Tapping opens the exercise popup (`exercise`:
 * the larger demo, instructions, muscles and Hevy's history of it).
 * Renders nothing when there is no picture at all (graceful — never a broken
 * box); a picture that fails to load gives way to the next one.
 */
export function ExerciseThumb({ title, templateId, size = 48 }: { title: string; templateId: string; size?: number }) {
  const media = useExerciseMedia(templateId, title)
  const modal = useEntityModal()
  // The URLs that failed to load, not a boolean: saving a fixed GIF changes
  // the URL, and the new one must get its chance without a remount.
  const [failed, setFailed] = useState<string[]>([])
  const pick = media.thumbs.find(t => !failed.includes(t.url))
  if (!pick) return null

  return (
    <button
      type="button"
      onClick={() => modal.open({ kind: 'exercise', templateId, title })}
      className="shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2"
      style={{ width: size, height: size }}
      aria-label={`Show ${title}`}
    >
      <img src={pick.url} alt="" loading="lazy" onError={() => setFailed(f => [...f, pick.url])} className="h-full w-full object-cover" />
    </button>
  )
}

const POPUP_PICTURE = 'mx-auto h-36 w-full max-w-xs rounded-row border border-line bg-surface-2'

/** The popup's top picture (`chooseExercisePopupPictures` picks it): the
 *  animated demo with where it comes from and the dataset's instructions;
 *  under Reduce Motion a still (or, with none, just the caption) with "Play animation". */
export function ExerciseTopPicture({ pictures, demo, title, onFail, onPlay }: {
  pictures: ExercisePopupPictures
  demo: ExerciseMediaChoice['demo']
  title: string
  onFail: (url: string) => void
  onPlay: () => void
}) {
  const { top, play } = pictures
  if (!top && !play) return null
  const gifHere = demo != null && (top?.kind === 'gif' || play != null)
  return (
    <figure className="flex flex-col gap-1.5">
      {/* Reduce Motion with no still to show: just the caption row with "Play animation". */}
      {top && (
        <img key={top.url} src={top.url} alt={top.kind === 'gif' ? `${title} — animated demo` : title}
          onError={() => onFail(top.url)} className={`${POPUP_PICTURE} object-contain`} />
      )}
      {gifHere && <ExerciseDemoCaption demo={demo} title={title} onPlay={play ? onPlay : undefined} />}
    </figure>
  )
}

/** Where the animated demo comes from (with "Play animation" while it is
 *  held back for Reduce Motion) and the dataset's instructions. */
function ExerciseDemoCaption({ demo, title, onPlay }: {
  demo: NonNullable<ExerciseMediaChoice['demo']>
  title: string
  onPlay?: () => void
}) {
  const source = demo.source === 'override' ? 'set with Fix GIF'
    : demo.name.toLowerCase() !== title.toLowerCase() ? `${demo.name} · ExerciseGymGifsDB` : 'ExerciseGymGifsDB'
  return (
    <figcaption className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-meta font-semibold text-fg">Animated demo <span className="font-normal text-fg-muted">· {source}</span></p>
        {onPlay && <Button size="sm" variant="secondary" icon={<Play />} onClick={onPlay} className="shrink-0">Play animation</Button>}
      </div>
      {demo.instructions.length > 0 && (
        <ol className="flex list-inside list-decimal flex-col gap-0.5">
          {demo.instructions.map((step, i) => (
            <li key={i} className="text-meta leading-snug text-fg-2">{step}</li>
          ))}
        </ol>
      )}
    </figcaption>
  )
}

/** Hevy's still, small at the bottom of the popup while the GIF is on top. */
export function ExerciseHevyStill({ url, title, onFail }: { url: string; title: string; onFail: (url: string) => void }) {
  return (
    <figure className="flex items-center gap-3 border-t border-line pt-3">
      <img src={url} alt={title} onError={() => onFail(url)}
        className="h-20 w-20 shrink-0 rounded-lg border border-line bg-surface-2 object-contain" />
      <figcaption className="text-meta text-fg-muted">Picture from Hevy</figcaption>
    </figure>
  )
}

/**
 * The manual-override editor — search the same ExerciseGymGifsDB dataset
 * ExerciseThumb already loads for a better match, or paste any GIF URL for
 * an exercise the dataset has no entry for at all. Rendered as an "✎ Fix
 * GIF" affordance next to a thumbnail; deliberately only wired into
 * ExerciseTemplatesTab (the one canonical list of every exercise) rather
 * than every ExerciseThumb call site — one clear place to manage overrides
 * beats a pencil icon on every card in five different tabs.
 */
export function ExerciseGifPicker({ templateId, title }: { templateId: string; title: string }) {
  const { data: overrides } = useExerciseGifOverrides()
  const [open, setOpen] = useState(false)
  const existing = overrides?.find(o => o.exercise_template_id === templateId)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-ghost btn-sm shrink-0 gap-1 self-start px-2 text-meta text-fg-muted"
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden />
        {existing ? 'GIF (fixed)' : 'Fix GIF'}
      </button>
      {open && <GifSheet templateId={templateId} title={title} existing={existing} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Mounts only while open, so each opening starts blank. */
function GifSheet({ templateId, title, existing, onClose }: {
  templateId: string; title: string; existing: { id: string; gif_url: string } | undefined; onClose: () => void
}) {
  const { data: db } = useExerciseImageDb()
  const upsert = useUpsertExerciseGifOverride()
  const remove = useDeleteExerciseGifOverride()
  const [query, setQuery] = useState('')
  const [customUrl, setCustomUrl] = useState('')

  const saving = upsert.isPending
  const link = customUrl.trim()
  const linkOk = link !== '' && !linkIsBad(link, null)
  const problem = useFormProblem(linkOk ? null : LINK_PROBLEM)
  const close = useGuardedClose(link !== '' && !saving, onClose)
  const saveLink = () => { if (!saving && problem.check()) pick(link, 'manual') }

  const results = useMemo(() => {
    if (!db || !query.trim()) return []
    const q = query.trim().toLowerCase()
    return db.filter(e => e.name.toLowerCase().includes(q)).slice(0, 20)
  }, [db, query])

  function pick(gifUrl: string, source: 'manual' | 'exercisegymgifsdb') {
    upsert.mutate({ templateId, gifUrl, source }, { onSuccess: onClose })
  }

  return (
    <ModalShell onClose={close} onSubmit={saveLink} dismissible={!saving} title={`Fix GIF — ${title}`} size="sm">
      <div className="flex flex-col gap-4">
        <p className="text-meta text-fg-muted">
          This sets the <strong className="font-semibold text-fg-2">animated demo</strong>, the big picture on top of the exercise&apos;s popup.
          The card picture stays Hevy&apos;s own whenever Hevy has one.
        </p>
        {existing && (
          <div className="flex items-center gap-3 rounded-row border border-line bg-surface-2 p-2.5">
            <img src={existing.gif_url} alt="" className="h-14 w-14 rounded-md border border-line object-cover" />
            <div className="min-w-0 flex-1">
              <p className="text-meta font-semibold text-fg-2">Currently manually set</p>
              <Truncate as="p" className="text-micro font-normal text-fg-muted">{existing.gif_url}</Truncate>
            </div>
            <Button size="sm" variant="ghost" className="shrink-0 !text-danger" loading={remove.busy} onClick={() => void remove.run([existing.id], { title: 'Go back to the automatic GIF?', message: title, confirmLabel: 'Revert', done: 'Back to the automatic GIF' })}>
              Revert
            </Button>
          </div>
        )}

        <div data-own-enter="" className="flex flex-col gap-1.5">
          <label htmlFor={`gif-search-${templateId}`} className="field-label">Search the demo GIF library</label>
          <input
            id={`gif-search-${templateId}`}
            type="search"
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="e.g. incline dumbbell press"
            className="input w-full"
          />
          {results.length > 0 && (
            <div className="flex max-h-56 flex-col divide-y divide-line overflow-y-auto group-box">
              {results.map(r => (
                <button
                  key={r.name}
                  type="button"
                  onClick={() => pick(r.gifUrl, 'exercisegymgifsdb')}
                  className="flex min-h-[44px] items-center gap-2.5 p-2 text-left hover:bg-surface-hover"
                >
                  <img src={r.gifUrl} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded border border-line object-cover" />
                  <Truncate className="flex-1 text-body text-fg-2">{r.name}</Truncate>
                </button>
              ))}
            </div>
          )}
          {query.trim() && results.length === 0 && (
            <p className="text-meta text-fg-muted">No matches in the demo library — paste a GIF URL below instead.</p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`gif-url-${templateId}`} className="field-label">Or paste a GIF URL directly</label>
          <div className="flex gap-2">
            <input
              id={`gif-url-${templateId}`}
              type="url"
              value={customUrl}
              onChange={e => setCustomUrl(e.target.value)}
              aria-invalid={!!problem.shown}
              placeholder="https://…"
              className="input min-w-0 flex-1"
            />
            <Button variant="primary" loading={saving} onClick={saveLink}>
              Save
            </Button>
          </div>
          {problem.shown && <p role="alert" className="text-meta font-medium text-danger">{problem.shown}</p>}
          <p className="text-meta text-fg-muted">For an exercise the demo library doesn&apos;t have at all — any public, direct GIF/image URL works.</p>
        </div>
      </div>
    </ModalShell>
  )
}
