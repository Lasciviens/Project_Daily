import { Suspense, useState } from 'react'
import { lazyWithReload } from '../../../../shared/utils/lazyWithReload'
import { useTgAddGame } from '../components/tgAddGame'
import { ChunkFailedDialog } from './GamesStates'

const AddGameModal = lazyWithReload('games-add', () => import('../../components/AddGameModal').then(m => m.AddGameModal), ChunkFailedDialog)

/** The Add game form, opened from the header and ⋯. Its code loads on first use; then it stays, so it closes with its animation. */
export function AddGame() {
  const open = useTgAddGame(s => s.open)
  const setOpen = useTgAddGame(s => s.setOpen)
  const [used, setUsed] = useState(false)
  if (open && !used) setUsed(true)
  return used ? <Suspense fallback={null}><AddGameModal open={open} onClose={() => setOpen(false)} /></Suspense> : null
}
