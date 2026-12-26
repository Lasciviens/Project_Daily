import { Suspense, useMemo, useState } from 'react'
import { BookOpen, Copy, ListOrdered, Plus } from 'lucide-react'
import { Button, Card, CardHeader, EmptyLine, FoldArrow, ProgressBar, RowList, Skeleton, Truncate } from '../../../../shared/ui'
import { NO_UNDO, useEntityModal } from '../../../../shared/modals'
import { formatDate } from '../../../../shared/utils/dateFormat'
import { useCreateBook, useMergeBooks } from '../../hooks/useLibrary'
import { duplicatePairs, formatDuration, upNext } from '../../readingAggregate'
import type { Book } from '../../types'
import { BookCover } from '../BookCover'
import { UpNextBook } from './UpNextBook'
import { UpNextList } from './upNextPart'

/** Reading now shows the four read last. */
export const READING_NOW_MAX = 4

export function ReadingNow({ books }: { books: Book[] }) {
  const modal = useEntityModal()
  return (
    <Card>
      <CardHeader title="Reading now" icon={<BookOpen />} />
      <RowList as="ul" className="grid grid-cols-1 gap-3 @container @[34rem]:grid-cols-2">
        {books.slice(0, READING_NOW_MAX).map(b => (
          <li key={b.id}>
            <button type="button" onClick={() => modal.open({ kind: 'book', id: b.id })}
              className="flex w-full items-center gap-3 rounded-control p-1 text-left hover:bg-surface-hover">
              <BookCover book={b} size="sm" className="w-14 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Truncate as="p" className="text-body font-semibold text-fg">{b.title}</Truncate>
                {b.author && <Truncate as="p" className="text-meta text-fg-muted">{b.author}</Truncate>}
                <ProgressBar value={(b.progress_pct ?? 0) / 100} label={`${b.title}, read`} />
                <p className="text-micro tabular-nums text-fg-muted">
                  {Math.round(b.progress_pct ?? 0)}%
                  {b.read_seconds ? ` · ${formatDuration(b.read_seconds)} read` : ''}
                  {b.last_read_at ? ` · last ${formatDate(b.last_read_at)}` : ''}
                </p>
              </div>
            </button>
          </li>
        ))}
      </RowList>
    </Card>
  )
}

/**
 * Reading now while the library loads, as many books as it showed last time on this device (LibraryTab): the
 * card's own header and a book's row each (a 56 × 84 cover in a 92px row), in the loaded card's grid.
 */
export function ReadingNowSkeleton({ books }: { books: number }) {
  return (
    <Card>
      <CardHeader title="Reading now" icon={<BookOpen />} />
      <ul aria-hidden className="grid grid-cols-1 gap-3 @container @[34rem]:grid-cols-2">
        {Array.from({ length: Math.min(books, READING_NOW_MAX) }, (_, i) => (
          <li key={i} className="flex items-center gap-3 p-1">
            <Skeleton rounded="rounded-md" className="h-[5.25rem] w-14 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <Skeleton rounded="rounded-full" className="h-1.5 w-full" />
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/**
 * The reading queue: want-to-read books in the order you will read them.
 * Drag a book into place (on touch: hold, then drag), or ↑ ↓ (⋯ on a narrow
 * card), or Alt+↑ / Alt+↓ — every move is one save of the order. The drag
 * (@dnd-kit) is its own chunk, loaded in idle time once Books shows; until
 * then the same rows show without it (nothing moves when it lands).
 */
export function UpNext({ books, limit = 12, title = 'Up next', onClear }: { books: Book[]; limit?: number; title?: string; /** A search narrows the list: with nothing left it says so. */ onClear?: () => void }) {
  const modal = useEntityModal()
  const queue = useMemo(() => upNext(books), [books])
  const shown = queue.slice(0, limit)
  const open = (b: Book) => modal.open({ kind: 'book', id: b.id })
  return (
    <Card>
      <CardHeader title={title} icon={<ListOrdered />} subtitle={queue.length ? `${queue.length} want to read` : undefined} />
      {queue.length === 0 && onClear ? (
        <EmptyLine action={<Button size="sm" tip="Clear the search" onClick={onClear}>Clear</Button>}>No books match</EmptyLine>
      ) : queue.length === 0 ? (
        <EmptyLine>Mark a book “Want to read” and it lines up here.</EmptyLine>
      ) : (
        <div className="@container">
          <Suspense fallback={
            <ol className="flex flex-col gap-1">
              {shown.map((b, i) => <li key={b.id} className="flex items-center gap-2"><UpNextBook book={b} place={i} onOpen={() => open(b)} /></li>)}
            </ol>
          }>
            <UpNextList queue={queue} shown={shown} title={title} onOpen={open} />
          </Suspense>
          {queue.length > limit && <p className="pl-7 pt-1 text-micro text-fg-muted">+{queue.length - limit} more under Want to read</p>}
        </div>
      )}
    </Card>
  )
}

export function AddBook() {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const create = useCreateBook()
  if (!open) return <Button size="sm" icon={<Plus />} onClick={() => setOpen(true)} tip="Add a book"><span className="hidden @[40rem]:inline">Add</span></Button>
  const submit = () => {
    if (!title.trim()) return
    create.mutate({ title: title.trim(), author: author.trim() || null, read_status: 'want' }, {
      onSuccess: () => { setTitle(''); setAuthor(''); setOpen(false) },
    })
  }
  return (
    <form className="flex w-full flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); submit() }}>
      <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" aria-label="Title" className="input min-h-[44px] min-w-[10rem] max-w-md flex-1" />
      <input value={author} onChange={e => setAuthor(e.target.value)} placeholder="Author (optional)" aria-label="Author" className="input min-h-[44px] min-w-[10rem] max-w-xs flex-1" />
      <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(false)}>Cancel</Button>
      <Button type="submit" variant="primary" size="sm" loading={create.isPending} disabled={!title.trim()}>Add</Button>
    </form>
  )
}

/** "These look like the same book": a suggestion, never an automatic merge. */
export function Duplicates({ books }: { books: Book[] }) {
  const pairs = useMemo(() => duplicatePairs(books), [books])
  const merge = useMergeBooks()
  const modal = useEntityModal()
  const describe = (b: Book) => `${b.source === 'manual' ? 'added by hand' : 'from the Kobo'}${b.read_seconds ? `, ${formatDuration(b.read_seconds)} read` : ''}`
  async function confirmMerge(keep: Book, drop: Book) {
    const ok = await modal.confirm({
      title: `Merge into one “${keep.title}”?`,
      message: `Keeps the one ${describe(keep)} and moves the reading history, notes and rating of the one ${describe(drop)} into it. The other row is deleted. ${NO_UNDO}`,
      confirmLabel: 'Merge',
    })
    if (ok) merge.mutate({ survivor: keep, loser: drop })
  }
  const [open, setOpen] = useState(false)
  if (pairs.length === 0) return null
  return (
    <div className="rounded-control border border-line bg-surface-2 px-3 py-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="flex min-h-[44px] w-full items-center gap-2 text-left text-meta text-fg">
        <Copy className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden />
        <span className="min-w-0 flex-1">{pairs.length === 1 ? 'Two books look like the same book' : `${pairs.length} pairs look like the same book`}</span>
        <FoldArrow open={open} />
      </button>
      {open && (
        <RowList as="ul" className="mt-2 flex flex-col gap-2">
          {pairs.map(([a, b]) => {
            // Keep the copy with more reading data (or the one the Kobo knows).
            const keep = (b.read_seconds ?? 0) > (a.read_seconds ?? 0) || (!a.koreader_md5 && b.koreader_md5) ? b : a
            const drop = keep === a ? b : a
            return (
              <li key={`${a.id}-${b.id}`} className="flex flex-wrap items-center gap-2 text-meta">
                <Truncate className="min-w-0 flex-1 text-fg">{keep.title}{keep.author ? ` — ${keep.author}` : ''}</Truncate>
                <Button size="sm" loading={merge.isPending} onClick={() => { void confirmMerge(keep, drop) }}>Merge</Button>
              </li>
            )
          })}
        </RowList>
      )}
    </div>
  )
}
