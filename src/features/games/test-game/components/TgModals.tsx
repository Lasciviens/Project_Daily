import { Suspense, useState } from 'react'
import { ErrorBoundary } from '../../../../shared/components/ErrorBoundary'
import { lazyWithReload } from '../../../../shared/utils/lazyWithReload'
import type { SteamGame } from '../../api/steamApi'
import { psnGamesFromLibrary } from '../../api/psnLibraryFallback'
import type { TgGame } from '../testGameModel'
import type { TgActions } from '../tgTypes'
import { TgDetailSheet } from './TgDetailSheet'
import { ChunkFailedDialog } from '../page/GamesStates'
import { useTgAddGame } from './tgAddGame'

// The classic edit form, Add game and the provider modals load on first use.
const GameDetailModal = lazyWithReload('games-edit', () => import('../../components/GameDetailModal').then(m => m.GameDetailModal), ChunkFailedDialog)
const AddGameModal = lazyWithReload('games-add', () => import('../../components/AddGameModal').then(m => m.AddGameModal), ChunkFailedDialog)
const SteamGameModal = lazyWithReload('games-steam', () => import('../../components/SteamGameModal').then(m => m.SteamGameModal), ChunkFailedDialog)
const PsnGameModal = lazyWithReload('games-psn', () => import('../../components/PsnGameModal').then(m => m.PsnGameModal), ChunkFailedDialog)

// Every modal the page owns, in one place the page renders OUTSIDE its
// layout tree, so switching layouts never remounts (and so closes) one. The
// tablet/desktop details are not modal — they live in the layout as the
// non-modal TgDetailOverlay — so the only sheet here is the phone's.
// The classic dialogs are ModalShells in the app's own tokens. Entity popups
// and toasts come from the app shell's one ModalHost and Toaster.

/** A saved library row, shaped as the live Steam payload the modal expects. */
function toSteamGame(g: TgGame): SteamGame {
  const last = g.last_played_at ? Math.floor(Date.parse(g.last_played_at) / 1000) : undefined
  return {
    appid: g.steamAppId ?? 0,
    name: g.title,
    playtime_forever: Math.round((g.play_seconds ?? 0) / 60),
    rtime_last_played: Number.isFinite(last) ? last : undefined,
  }
}

interface Props {
  phone: boolean
  actions: TgActions
  /** The game the phone's full-screen sheet shows (null: closed, and always at tablet/desktop width). */
  sheetGame: TgGame | null
  onCloseSheet: () => void
  editId: string | null
  fullId: string | null
  provider: TgGame | null
  onClose: (which: 'edit' | 'full' | 'provider') => void
}

export function TgModals({ phone, actions, sheetGame, onCloseSheet, editId, fullId, provider, onClose }: Props) {
  const addOpen = useTgAddGame(s => s.open)
  const setAddOpen = useTgAddGame(s => s.setOpen)
  // Add game stays mounted once opened, so it keeps its closing animation.
  const [addMounted, setAddMounted] = useState(false)
  if (addOpen && !addMounted) setAddMounted(true)
  return (
    <>
      {/* Widening past the phone layout closes the sheet (its history entry
          rolls back) and the overlay takes the same open game over. */}
      <TgDetailSheet
        game={phone ? sheetGame : null}
        variant="fullscreen"
        actions={actions}
        onClose={onCloseSheet}
      />
      {/* Each mounts only once it is opened, so its code loads on first use. */}
      <Suspense fallback={null}>
        {editId && <GameDetailModal gameId={editId} initialEditing onClose={() => onClose('edit')} />}
        {fullId && <GameDetailModal gameId={fullId} onClose={() => onClose('full')} />}
        {addMounted && <AddGameModal open={addOpen} onClose={() => setAddOpen(false)} />}
        {provider?.library === 'steam' && provider.steamAppId != null && (
          <ErrorBoundary label="Steam" action="test_game_steam_modal">
            <SteamGameModal game={toSteamGame(provider)} onClose={() => onClose('provider')} />
          </ErrorBoundary>
        )}
        {provider?.library === 'playstation' && (
          <ErrorBoundary label="PlayStation" action="test_game_psn_modal">
            <PsnGameModal game={psnGamesFromLibrary([provider])[0]} onClose={() => onClose('provider')} />
          </ErrorBoundary>
        )}
      </Suspense>
    </>
  )
}
