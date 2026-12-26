import { NO_UNDO } from './deleteFlow'
import { entityModal } from './useEntityModal'

/** The one question before an account is disconnected (THEME §8). `keeps`: what stops, and what stays in the app. */
export function askDisconnect(service: string, keeps: string): Promise<boolean> {
  return entityModal.confirm({ title: `Disconnect ${service}?`, message: `${keeps} ${NO_UNDO}`, confirmLabel: 'Disconnect', destructive: true })
}
