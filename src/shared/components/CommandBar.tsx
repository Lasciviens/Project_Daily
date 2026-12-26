import { Suspense, useEffect } from 'react'
import { useUIStore } from '../../app/store'
import { CommandPalette } from '../../app/shell/shellParts'
import { ModalShell } from '../modals'

// The palette's body (CommandPalette.tsx) loads on demand, preloaded in idle
// time after start: the shell's first download holds the shortcut and the dialog.

/**
 * ⌘K palette: find any of the owner's things by its name (docs/features/search.md), jump to a page, or quick-add
 * with "add <title>". A centred palette on wide screens, a sheet on phones.
 */
export function CommandBar() {
  const isOpen = useUIStore(s => s.isCommandBarOpen)
  const openBar = useUIStore(s => s.openCommandBar)
  const closeBar = useUIStore(s => s.closeCommandBar)

  // Global Cmd+K / Ctrl+K listener
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        if (isOpen) closeBar()
        else openBar()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isOpen, openBar, closeBar])

  return (
    <ModalShell
      open={isOpen}
      onClose={closeBar}
      size="lg"
      bodyClassName="p-0"
      // A phone's sheet keeps one height: the field stays put while results come and go, above the keyboard. Wider: as high
      // as the screen under it allows, so a long list ends inside it.
      panelClassName="max-sm:h-[92dvh] sm:mt-[12vh] sm:!max-h-[calc(88dvh-2rem)] sm:self-start"
      ariaLabel="Search or jump to"
    >
      {/* Mounted only while open, so the query and task reads reset with it. */}
      <Suspense fallback={<div aria-busy="true" className="min-h-[56px]" />}>
        <CommandPalette onClose={closeBar} />
      </Suspense>
    </ModalShell>
  )
}
