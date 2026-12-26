import type { ReactNode } from 'react'
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'

// Extracted from WorkedMuscles.tsx (where it was first built and duplicated
// in waiting) into a shared component — every jargon term across the
// Progress decision engine needs the same "tap/hover the ⓘ for a plain
// explanation" affordance, so this is a genuine reuse promotion, not new
// logic. Popover handles focus/ARIA/click-outside/Escape per this repo's
// Headless UI convention — never hand-roll this.
/** The one ⓘ that explains a word (HelpTip draws it too). */
export const INFO_MARK = "relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-surface-2 text-micro font-bold leading-none text-fg-muted ring-1 ring-line hover:bg-surface-hover hover:text-fg after:absolute after:-inset-3.5 after:content-['']"

export function InfoBubble({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <Popover as="span" className="relative inline-block align-middle">
      <PopoverButton
        aria-label={label ?? 'More information'}
        className={INFO_MARK}
      >
        i
      </PopoverButton>
      <PopoverPanel
        anchor="bottom start"
        className="z-popover w-72 max-w-[85vw] glass glass-text rounded-menu p-3 text-meta leading-relaxed text-fg-2 [--anchor-gap:4px]"
      >
        {children}
      </PopoverPanel>
    </Popover>
  )
}
