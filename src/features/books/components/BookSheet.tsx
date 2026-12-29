import { useMemo, useState } from 'react'
import { BookOpen } from 'lucide-react'
import { ModalShell, useFormProblem, useGuardedClose } from '../../../shared/modals'
import { Button, FormFooter } from '../../../shared/ui'
import { STAGE_TONE } from '../../../shared/theme/stage'
import { DateInput } from '../../../shared/components/DateInput'
import { formatDate, formatDateTime } from '../../../shared/utils/dateFormat'
import { StarRating } from '../../../shared/components/StarRating'
import { READ_STATUS_LABEL, READ_STATUSES } from '../bookTones'
import { useKoboFeedState } from '../hooks/useBooks'
import { statusPatch, useBookEvents, useDeleteBook, useLibrary, useUpdateBook } from '../hooks/useLibrary'
import { canonical, cleanTags, knownValues } from '../libraryFacets'
import { SuggestInput, TagInput } from './SuggestInput'
import { useAiNotes, useDeleteAiNote, useUploadBookCover } from '../hooks/useKoboControl'
import { formatDuration, localDay, sessions } from '../readingAggregate'
import { finishBy, finishByShort } from '../finishBy'
import type { Book, BookPatch, ReadStatus } from '../types'
import { BookCoverEditor } from './BookCoverEditor'
import { BookDetailsFields } from './BookDetailsFields'
import { coverLinkBad, detailsBad, detailsDraft, detailsPatch, DETAILS_PROBLEM, type DetailsDraft, type NewCover, followBook } from './bookDetails'
import { AskedList } from './kobo/AskedCard'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { localDayOf } from '../../../shared/utils/dateUtils'

const STATUS_STAGE = { want: 'planned', reading: 'active', finished: 'done', paused: 'paused', dropped: 'dropped' } as const

interface Draft extends DetailsDraft {
  title: string; author: string; series: string; read_status: ReadStatus | null; rating: number | null
  review: string; notes: string; started: string; finished: string
  categories: string[]; subjects: string[]
  /** Typed in "Add categories" / "Add subjects" and not added yet: Save adds them. */
  category: string; subject: string
  kind: 'book' | 'news'
}
/** The LOCAL day: the UTC one is yesterday in the first hours of an Oslo day, and last year on New Year's night. */
const day = (iso: string | null) => localDayOf(iso) ?? ''
const draftOf = (b: Book): Draft => ({
  ...detailsDraft(b),
  title: b.title, author: b.author ?? '', series: b.series ?? '', read_status: b.read_status, rating: b.rating,
  review: b.review ?? '', notes: b.notes ?? '', started: day(b.started_at), finished: day(b.finished_at),
  categories: b.categories ?? [], subjects: b.subjects ?? [], category: '', subject: '', kind: b.kind === 'news' ? 'news' : 'book',
})
/** A date field stored at local noon, so no time zone moves it to another day. */
const noon = (d: string) => (d ? new Date(`${d}T12:00:00`).toISOString() : null)

// A change of the book under the open form ("Find", a background read) comes into the fields nobody touched; what is typed stays.
export function BookSheet({ book, onClose }: { book: Book; onClose: () => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(book))
  const [base, setBase] = useState(d)
  const fromBook = draftOf(book)
  if (JSON.stringify(fromBook) !== JSON.stringify(base)) {
    setBase(fromBook)
    setD(x => followBook(x, base, fromBook))
  }
  const [cover, setCover] = useState<NewCover | null>(null)
  const update = useUpdateBook()
  const upload = useUploadBookCover()
  const remove = useDeleteBook()
  const notes = useAiNotes(book.id)
  const removeNote = useDeleteAiNote()
  const events = useBookEvents(book.id)
  const recent = useMemo(() => sessions(events.data ?? []).slice(-8).reverse(), [events.data])
  const total = useMemo(() => (events.data ?? []).reduce((t, e) => t + e.duration_seconds, 0), [events.data])
  const sync = useKoboFeedState()
  const seenAt = sync.data?.last_seen_at ?? null
  const today = useTodayStr()
  const finish = useMemo(
    () => (book.read_status === 'reading' && book.kind !== 'news' && events.data
      ? finishByShort(finishBy(book, events.data, today, seenAt ? localDay(new Date(seenAt)) : null)) : null),
    [book, events.data, seenAt, today],
  )
  const set = (p: Partial<Draft>) => setD(x => ({ ...x, ...p }))
  const news = d.kind === 'news'
  const dirty = JSON.stringify(d) !== JSON.stringify(base) || (!!cover && ('file' in cover || !!cover.link.trim()))
  const busy = update.isPending || upload.isPending || remove.busy
  const close = useGuardedClose(dirty && !busy, onClose)
  const detail = news ? null : detailsBad(d)
  const problem = useFormProblem(!d.title.trim() ? 'Give it a name' : coverLinkBad(cover) ? 'Use a link that starts with https://' : detail && DETAILS_PROBLEM[detail])
  const { data: library = [] } = useLibrary()
  const known = useMemo(() => ({
    author: knownValues(library, 'author'), collection: knownValues(library, 'collection'),
    category: knownValues(library, 'category'), subject: knownValues(library, 'subject'),
  }), [library])

  // A date a status filled in here goes with it when another one is picked (a mis-tapped Finished); a typed or stored one stays.
  const [filled, setFilled] = useState<Partial<Record<'started' | 'finished', string>>>({})
  function pickStatus(s: ReadStatus) {
    const own = (k: 'started' | 'finished') => (filled[k] && filled[k] === d[k] ? base[k] : d[k])
    const started = own('started'), finished = own('finished')
    const stamps = statusPatch({ ...book, started_at: noon(started), finished_at: noon(finished) }, s)
    const next = { started: stamps.started_at ? day(stamps.started_at) : started, finished: stamps.finished_at ? day(stamps.finished_at) : finished }
    setFilled({ ...(next.started !== started && { started: next.started }), ...(next.finished !== finished && { finished: next.finished }) })
    set({ read_status: s, ...next })
  }

  async function save() {
    if (!problem.check()) return
    if (!dirty) { onClose(); return }
    const title = d.title.trim()
    const patch: BookPatch = {
      ...detailsPatch(d, detailsDraft(book)),
      title, author: canonical(known.author, d.author) || null, series: canonical(known.collection, d.series) || null,
      review: d.review.trim() || null, notes: d.notes.trim() || null,
    }
    // News has no status, rating or read dates (the database clears them too).
    if (!news) {
      Object.assign(patch, {
        read_status: d.read_status, rating: d.rating,
        started_at: d.started ? (d.started === day(book.started_at) ? book.started_at : noon(d.started)) : null,
        finished_at: d.finished ? (d.finished === day(book.finished_at) ? book.finished_at : noon(d.finished)) : null,
      })
    }
    const cats = cleanTags(known.category, [...d.categories, d.category])
    const subs = cleanTags(known.subject, [...d.subjects, d.subject])
    if (JSON.stringify(cats) !== JSON.stringify(book.categories ?? [])) patch.categories = cats
    if (JSON.stringify(subs) !== JSON.stringify(book.subjects ?? [])) patch.subjects = subs
    if (d.kind !== (book.kind ?? 'book')) patch.kind = d.kind
    if (cover && 'link' in cover && cover.link.trim()) Object.assign(patch, { cover_url: cover.link.trim(), cover_source: 'url' })
    try {
      if (cover && 'file' in cover) {
        await upload.mutateAsync({ bookId: book.id, file: cover.file, previous: book.cover_source === 'upload' || book.cover_source === 'device' ? book.cover_url : null })
        setCover(null)
      }
      await update.mutateAsync({ id: book.id, patch })
      onClose()
    } catch { /* the hooks say why; everything typed stays */ }
  }

  async function del() {
    const result = await remove.run([book.id], {
      title: `Delete “${book.title}”?`,
      message: book.on_device ? 'Its reading history goes too. The file stays on the Kobo, so the next sync adds the book back.' : 'Its reading history goes too.',
      done: 'Book deleted',
    })
    if (result === 'deleted' || result === 'gone') onClose()
  }

  return (
    <ModalShell onClose={close} onSubmit={() => { void save() }} title={news ? 'News issue' : 'Book'} size="lg" dismissible={!busy}
      footer={
        <FormFooter onCancel={close} onDelete={() => { void del() }} deleteLabel="Delete book" busy={busy} problem={problem.shown}>
          <Button variant="primary" onClick={() => { void save() }} loading={update.isPending || upload.isPending}>Save</Button>
        </FormFooter>
      }>
      <div className="grid gap-5 md:grid-cols-[11rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <BookCoverEditor book={book} cover={cover} onCover={setCover} linkBad={!!problem.shown && coverLinkBad(cover)} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-meta">
            <Fact label="Progress" value={book.progress_pct != null ? `${Math.round(book.progress_pct)}%` : null} />
            <Fact label="Time read" value={book.read_seconds ? formatDuration(book.read_seconds) : total ? formatDuration(total) : null} />
            <Fact label="Finish by" value={finish} />
            <Fact label="Pages" value={book.page_count ? String(book.page_count) : null} />
            <Fact label="Last read" value={book.last_read_at ? formatDate(book.last_read_at) : null} />
            <Fact label="Language" value={book.language} />
            <Fact label="Publisher" value={[book.publisher, book.published_year].filter(Boolean).join(', ') || null} />
            <Fact label="ISBN" value={book.isbn} />
            <Fact label="On the Kobo" value={book.on_device ? 'Yes' : 'No'} />
          </dl>
          {/* News issues live under Library → News; a book filed there by mistake comes back with one tap. */}
          <Button size="sm" disabled={busy} onClick={() => set({ kind: news ? 'book' : 'news' })}
            tip={news ? 'A book — this is a book, not news' : 'News — this is a news issue'}>
            {news ? 'A book' : 'News'}
          </Button>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <label className="flex flex-col gap-1"><span className="field-label">Title</span>
            <input className="input min-h-[44px]" value={d.title} onChange={e => set({ title: e.target.value })} aria-invalid={(!!problem.shown && !d.title.trim()) || undefined} /></label>
          {news && <p className="text-meta text-fg-muted">A news issue has no status, rating or place in Want to read. Its reading time still counts in Stats, as news.</p>}
          {!news && (<>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1"><span className="field-label">Author</span>
              <SuggestInput label="Author" value={d.author} values={known.author} onChange={v => set({ author: v })} /></div>
            <div className="flex flex-col gap-1"><span className="field-label">Collection (series)</span>
              <SuggestInput label="Collection" value={d.series} values={known.collection} placeholder="e.g. Harry Potter" onChange={v => set({ series: v })} /></div>
          </div>
          <div className="flex flex-col gap-1"><span className="field-label">Categories</span>
            <TagInput label="Categories" value={d.categories} values={known.category} placeholder="e.g. Fantasy, Work, Turkish" onChange={v => set({ categories: v })} text={d.category} onText={v => set({ category: v })} /></div>
          <div className="flex flex-col gap-1"><span className="field-label">Subjects</span>
            <TagInput label="Subjects" value={d.subjects} values={known.subject} placeholder="e.g. Magic, History" onChange={v => set({ subjects: v })} text={d.subject} onText={v => set({ subject: v })} /></div>
          <div>
            <span className="field-label">Status</span>
            <div role="group" aria-label="Status" className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {READ_STATUSES.map(s => (
                <button key={s} type="button" aria-pressed={d.read_status === s} data-tone={STAGE_TONE[STATUS_STAGE[s]]}
                  onClick={() => pickStatus(s)} className="stage-option press-feedback">
                  <span aria-hidden className="tone-dot" />
                  <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{READ_STATUS_LABEL[s]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1"><span className="field-label">Started</span>
              <DateInput optional value={d.started} onChange={v => set({ started: v })} aria-label="Started" /></label>
            <label className="flex flex-col gap-1"><span className="field-label">Finished</span>
              <DateInput optional value={d.finished} onChange={v => set({ finished: v })} aria-label="Finished" /></label>
          </div>
          <div><span className="field-label">Your rating</span><StarRating value={d.rating} onChange={v => set({ rating: v })} /></div>
          <BookDetailsFields draft={d} onChange={set} bad={problem.shown ? detail : null} />
          <label className="flex flex-col gap-1"><span className="field-label">Review</span>
            <textarea className="input min-h-[88px]" value={d.review} onChange={e => set({ review: e.target.value })} placeholder="What you thought of it" /></label>
          </>)}
          <label className="flex flex-col gap-1"><span className="field-label">Notes</span>
            <textarea className="input min-h-[64px]" value={d.notes} onChange={e => set({ notes: e.target.value })} /></label>
          <section>
            <span className="field-label">Recent sessions</span>
            {recent.length === 0 ? (
              <p className="flex items-center gap-2 text-meta text-fg-muted"><BookOpen className="h-4 w-4" aria-hidden />No reading synced for this book yet.</p>
            ) : (
              <ul className="divide-y divide-line group-box rounded-control">
                {recent.map(s => (
                  <li key={s.start} className="flex items-center gap-3 px-3 py-2 text-meta tabular-nums">
                    <span className="text-fg">{formatDateTime(new Date(s.start * 1000).toISOString())}</span>
                    <span className="text-fg-muted">{s.pages} pages</span>
                    <span className="ml-auto font-semibold text-fg">{formatDuration(s.seconds)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {(notes.data?.length ?? 0) > 0 && (
            <section><span className="field-label">Asked on the Kobo</span>
              <AskedList rows={notes.data ?? []} onDelete={id => void removeNote.run([id], { title: 'Delete this question and its answer?', done: 'Question deleted' })} showBook={false} /></section>
          )}
        </div>
      </div>
    </ModalShell>
  )
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null
  return (<><dt className="text-fg-muted">{label}</dt><dd className="min-w-0 break-words text-fg">{value}</dd></>)
}
