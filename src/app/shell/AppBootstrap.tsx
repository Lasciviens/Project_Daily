import { Suspense } from 'react'
import { useAuth } from '../../shared/hooks/useAuth'
import { AppJobs } from './shellParts'

/**
 * Runs the app's opening jobs once the sign-in is confirmed. Draws nothing: the app may already stand on its kept data
 * (SessionGuard) while the sign-in is still being renewed, also for as long as there is no connection. Their code (the
 * syncs, the notices' words, the football and item rules) is a download of its own: nothing on the screen waits for it.
 */
export function AppBootstrap() {
  const { session } = useAuth()
  return session ? <Suspense fallback={null}><AppJobs /></Suspense> : null
}
