import { useEffect, useState } from 'react'
import { type Session } from '@supabase/supabase-js'
import { renewedSession, supabase } from '../../security/supabaseClient'
import { clearAccountState } from '../../security/accountState'
import { storedSessionIsLive, storedSessionUserId } from '../../security/storedSession'
import { confirmAnswersOwner } from '../query/persist'

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  // While the session is being read: whether this browser holds a sign-in whose access is still running (a
  // hint, read at once — security/storedSession.ts). The shell draws on it instead of a spinner; `session`
  // then decides. An expired one waits for the server, as before.
  const [likelySignedIn] = useState(() => storedSessionIsLive())
  // A sign-in is stored and its hour is over: it is being renewed. The frame stands meanwhile, with nothing of the
  // account in it (SessionGuard), also for as long as there is no connection (net/renewal.ts).
  const [holdsSignIn] = useState(() => storedSessionUserId() !== null)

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

  return { session, loading, likelySignedIn, renewing: loading && holdsSignIn && !likelySignedIn, user: session?.user ?? null }
}
