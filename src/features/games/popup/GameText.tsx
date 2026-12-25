import { useEffect, useRef, useState } from 'react'
import { cx } from '../../../shared/ui'

/** A description or a storyline: the first lines, and the rest behind "More" — shown only when there is more. */
export function GameText({ text, label }: { text: string; /** A small heading over it ("Storyline"). */ label?: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || open) return
    const ro = new ResizeObserver(() => setCut(el.scrollHeight > el.clientHeight + 1))
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, open])
  return (
    <section>
      {label && <h3 className="section-label mb-1.5">{label}</h3>}
      <div className="relative">
        <p ref={ref} className={cx('whitespace-pre-line break-words text-ui leading-[1.5] text-fg-2', !open && 'line-clamp-4 md:line-clamp-6')}>{text}</p>
        {cut && !open && (
          // At the end of the last line, over it: the line fades out under the word.
          <button
            type="button" onClick={() => setOpen(true)} aria-expanded={false} title="More — the whole text"
            className="absolute bottom-0 right-0 bg-gradient-to-r from-transparent via-surface via-40% to-surface pl-12 text-ui font-semibold leading-[1.5] text-accent-600 after:absolute after:-inset-y-3 after:left-6 after:-right-2 after:content-['']"
          >
            More
          </button>
        )}
      </div>
      {open && <button type="button" onClick={() => setOpen(false)} aria-expanded className="relative text-ui font-semibold text-accent-600 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']">Less</button>}
    </section>
  )
}

/**
 * A text's place while its words are read (the row says the game has one; the words are one small read, usually
 * answered before the game is opened). Three lines on purpose: a text can be one line or twenty, and a tall block would
 * make what follows jump for the short ones. When the read fails it says so, with a way to ask again.
 */
export function GameTextWaiting({ failed, onRetry, what = 'the description' }: {
  failed: boolean
  onRetry: () => void
  /** What is being read, for the line and the accessible name ("the description", "both copies' texts"). */
  what?: string
}) {
  if (failed) {
    return (
      <p role="alert" className="text-ui text-fg-muted">
        Couldn't load {what}.{' '}
        <button type="button" onClick={onRetry} className="font-semibold text-accent-600 hover:underline">Try again</button>
      </p>
    )
  }
  return (
    <div role="status" aria-label={`Loading ${what}`} className="flex flex-col text-ui leading-[1.5]">
      {['w-full', 'w-full', 'w-3/4'].map((w, i) => (
        // The space gives the row a text line's height; the bar is centred on it.
        <span key={i} className="flex items-center"><span className={cx('skeleton block h-2.5', w)} />{'\u00a0'}</span>
      ))}
    </div>
  )
}
