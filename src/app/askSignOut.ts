import { queryClient } from './queryClient'
import { signOut } from '../security/supabaseClient'
import { entityModal } from '../shared/modals'
import { settleOutbox } from '../shared/outbox/door'
import { changes } from '../shared/outbox/rules'

/** Saves that wait in memory for a connection (a popup closed meanwhile): the outbox doesn't hold them, and signing out drops them. */
const savesWaiting = () => queryClient.getMutationCache().findAll({ status: 'pending', predicate: m => m.state.isPaused }).length

/** The Sign out of every menu: what still waits on this device is sent first; when it can't be, the owner decides. */
export async function askSignOut(): Promise<void> {
  const left = await settleOutbox() + savesWaiting()
  if (left > 0 && !await entityModal.confirm({
    title: `Sign out and lose ${changes(left)}?`,
    message: 'Made without a connection and not sent yet. Stay signed in, and the app sends what is left once you are back online.',
    confirmLabel: 'Sign out', destructive: true,
  })) return
  await signOut()
}
