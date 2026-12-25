import { Suspense, useState } from 'react'
import { Dices } from 'lucide-react'
import { IconButton, Skeleton } from '../../../shared/ui'
import { ModalShell } from '../../../shared/modals'
import { haptic } from '../../../shared/utils/haptics'
import { LazyTonightPicker } from './mediaParts'
import type { TonightPickerProps } from './TonightPicker'

/**
 * "What to watch?" as one icon button (beside the search box); the picker opens
 * in its own window. A title opened from it stacks above, so Back returns here.
 */
export function WhatToWatchButton(props: TonightPickerProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton label="What to watch?" bordered onClick={() => { haptic('light'); setOpen(true) }}>
        <Dices />
      </IconButton>
      <ModalShell open={open} onClose={() => setOpen(false)} title="What to watch?" size="sm">
        {open && <Suspense fallback={<Skeleton className="h-48 w-full" />}><LazyTonightPicker {...props} /></Suspense>}
      </ModalShell>
    </>
  )
}
