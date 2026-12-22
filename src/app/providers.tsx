import { useEffect, useState } from 'react'
import { IsRestoringProvider, QueryClientProvider } from '@tanstack/react-query'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { Router } from './router'
import { applyStoredTheme } from './store'
import { answersAreIn, answersRestored, queryClient } from './queryClient'

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined

export function Providers() {
  useEffect(() => { applyStoredTheme() }, [])
  // Reads wait for the kept answers (at most a moment): a page then draws with them instead of asking first.
  const [restoring, setRestoring] = useState(!answersAreIn())
  useEffect(() => { void answersRestored.then(() => setRestoring(false)) }, [])

  const app = (
    <QueryClientProvider client={queryClient}>
      <IsRestoringProvider value={restoring}>
        <Router />
      </IsRestoringProvider>
    </QueryClientProvider>
  )

  // GoogleOAuthProvider only wraps when client ID is configured
  if (!GOOGLE_CLIENT_ID) return app

  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      {app}
    </GoogleOAuthProvider>
  )
}
