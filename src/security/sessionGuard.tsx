import { Navigate } from 'react-router-dom'
import { useAuth } from '../shared/hooks/useAuth'

interface Props {
  children: React.ReactNode
}

export function SessionGuard({ children }: Props) {
  const { session, loading, likelySignedIn } = useAuth()

  // A browser that holds a sign-in gets the app at once, with the answers this device kept, however long ago it was used
  // and also without a connection (owner, 25.12.2026). The session read, or its renewal, no longer holds the first screen:
  // the database answers only a real session, and a sign-in the server has ended goes to the login page with its answer.
  if (loading && likelySignedIn) return <>{children}</>

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-cream-100">
        <div className="w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (!session) return <Navigate to="/login" replace />

  return <>{children}</>
}
