import { useAuth } from '../../shared/hooks/useAuth'
import { useAppBootstrap } from './useAppBootstrap'

function Jobs() {
  useAppBootstrap()
  return null
}

/**
 * Runs the app's opening jobs once the sign-in is confirmed. Draws nothing: the app may already stand on its kept data
 * (SessionGuard) while the sign-in is still being renewed, also for as long as there is no connection.
 */
export function AppBootstrap() {
  const { session } = useAuth()
  return session ? <Jobs /> : null
}
