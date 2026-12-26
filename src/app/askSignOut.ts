import { signOut } from '../security/supabaseClient'
import { entityModal } from '../shared/modals'
import { settleOutbox } from '../shared/outbox/outbox'
import { changes } from '../shared/outbox/rules'

/** The Sign out of every menu: what still waits on this device is sent first; when it can't be, the owner decides. */
export async function askSignOut(): Promise<void> {
  const left = await settleOutbox()
  if (left > 0 && !await entityModal.confirm({
    title: `Sign out and lose ${changes(left)}?`,
    message: 'They were made without a connection and could not be sent yet. Signed in, they are sent once you are back online.',
    confirmLabel: 'Sign out', destructive: true,
  })) return
  await signOut()
}
