import { useEffect, useRef } from 'react'
import { ImagePlus, Link2, Search, X } from 'lucide-react'
import { Button, IconButton } from '../../../shared/ui'
import { useLookupBookMeta } from '../hooks/useLibrary'
import type { Book } from '../types'
import { BookCover } from './BookCover'
import { isCoverLink, type NewCover } from './bookDetails'

/** A button's word: left out on a phone held sideways. */
const WORD = '[@media(max-height:499px)]:sr-only'
const SOURCE_LABEL: Record<string, string> = { device: 'From the book file', upload: 'Uploaded', lookup: 'Found online', url: 'From a link' }

/** The cover: pick a picture or paste a link (both wait for Save), or look it up online now (Nasjonalbiblioteket → Open Library). */
export function BookCoverEditor({ book, cover, onCover, linkBad }: { book: Book; cover: NewCover | null; onCover: (c: NewCover | null) => void; linkBad: boolean }) {
  const lookup = useLookupBookMeta()
  const input = useRef<HTMLInputElement>(null)
  const preview = cover && 'preview' in cover ? cover.preview : null
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const link = cover && 'link' in cover ? cover.link : null
  const shown = preview ?? (link && isCoverLink(link) ? link.trim() : book.cover_url)
  return (
    <div className="flex flex-col gap-2">
      <BookCover key={shown} book={{ ...book, cover_url: shown }} className="mx-auto w-32 md:w-full" />
      {shown === book.cover_url && book.cover_url && book.cover_source && <p className="text-center text-micro text-fg-muted">{SOURCE_LABEL[book.cover_source] ?? ''}</p>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onCover({ file: f, preview: URL.createObjectURL(f) }) }} />
      {/* One row on a phone (sideways the column is narrow: the icons alone); on a computer they stand under the cover. */}
      <div className="flex gap-2 [&>button]:min-w-0 [&>button]:flex-1 [@media(max-height:499px)]:[&>button]:!px-0 md:[@media(min-height:500px)]:flex-col">
        <Button size="sm" icon={<ImagePlus />} onClick={() => input.current?.click()} tip="Upload a cover"><span className={WORD}>Upload</span></Button>
        {link === null && <Button size="sm" icon={<Link2 />} onClick={() => onCover({ link: '' })} tip="Link — a cover from a web address"><span className={WORD}>Link</span></Button>}
        <Button size="sm" icon={<Search />} loading={lookup.isPending} onClick={() => lookup.mutate(book.id)} tip={book.meta_checked_at ? 'Look up details again' : 'Find cover and details'}>
          <span className={WORD}>{book.meta_checked_at ? 'Look up' : 'Find'}</span>
        </Button>
      </div>
      {link !== null && (
        <div className="flex gap-1">
          <input autoFocus className="input min-h-[44px] min-w-0 flex-1" placeholder="https://…" inputMode="url" value={link} aria-label="Cover link" aria-invalid={linkBad || undefined}
            onChange={e => onCover({ link: e.target.value })} />
          <IconButton label="Keep the cover it has" onClick={() => onCover(null)} className="text-fg-faint"><X /></IconButton>
        </div>
      )}
    </div>
  )
}
