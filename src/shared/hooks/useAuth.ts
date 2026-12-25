import { useEffect, useState } from 'react'
import { type Session } from '@supabase/supabase-js'
import { renewedSession, supabase } from '../../security/supabaseClient'
import { clearAccountState } from '../../security/accountState'
import { storedSessionUserId } from '../../security/storedSession'
import { confirmAnswersOwner } from '../query/persist'

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  // While the session is being read, or renewed: whether this browser holds a sign-in (a hint, read at once —
  // security/storedSession.ts). The app draws on it; `session` then decides.
  const [likelySignedIn] = useState(() => storedSessionUserId() !== null)

  useEffect(() => {
    let again: ReturnType<typeof setTimeout> | undefined
    const ask = () => void renewedSession().then(({ data: { session } }) => {
      // No session while one is stored is no answer: another window replaced it meanwhile. The server's own no removes it.
      if (!session && storedSessionUserId()) { again = setTimeout(ask, 500); return }
      if (session) confirmAnswersOwner(session.user.id)
      setSession(session)
      setLoading(false)
    })
    ask()

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session) confirmAnswersOwner(session.user.id)
      setSession(session)
      // Signed out elsewhere (another tab, an expired or revoked session).
      if (event === 'SIGNED_OUT') { setLoading(false); void clearAccountState() }
    })

    return () => { clearTimeout(again); subscription.unsubscribe() }
  }, [])

  return { session, loading, likelySignedIn, user: session?.user ?? null }
}
