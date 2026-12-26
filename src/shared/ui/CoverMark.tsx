import type { LucideIcon } from 'lucide-react'
import type { Tone } from './Tone'

/**
 * Where a film, a game or a book stands, on its cover: a small round icon in the status's tone, top left. The icon says it
 * too, never the colour alone; the whole word is its tip and what a screen reader hears. Its place is the cover's box
 * (`relative`). A status is a state, not something to press: never a plus, a cross or a cover's own button's icon.
 */
export function CoverMark({ icon: Icon, tone, word, small }: { icon: LucideIcon; tone: Tone; word: string; /** On a strip's small cover. */ small?: boolean }) {
  return (
    <>
      <span
        aria-hidden data-tone={tone} title={word}
        className={`poster-belt absolute grid place-items-center rounded-full shadow ${small ? 'left-1 top-1 h-5 w-5' : 'left-1.5 top-1.5 h-6 w-6'}`}
      >
        <Icon className={small ? 'h-3 w-3' : 'h-3.5 w-3.5'} strokeWidth={2.75} />
      </span>
      <span className="sr-only">{word}</span>
    </>
  )
}
