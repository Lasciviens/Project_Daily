import { renewedSession, supabase } from '../integrations/supabase/client'
import { clearAccountState, forgetThisDevicePush } from './accountState'
import { removeStoredSession } from './storedSession'
import { stopWaiting } from '../shared/net/renewal'

export { renewedSession, supabase }

export async function getSession() {
  const { data: { session } } = await supabase.auth.getSession()
  return session
}

export async function signIn(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email, password })
}

export async function signOut() {
  // Without a connection it ends the sign-in here all the same, and now.
  stopWaiting()
  await forgetThisDevicePush()   // while the session still works
  let result: Awaited<ReturnType<typeof supabase.auth.signOut>> | undefined
  try {
    result = await supabase.auth.signOut()
    // A server call that fails (offline, an expired token) leaves the session in place since supabase-js 2.120:
    // end it on this device, which also tells the other open tabs.
    if (result.error) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  } finally {
    // Whatever the library did or threw, this device forgets the account.
    try {
      await clearAccountState()
    } finally {
      removeStoredSession()
      // A fresh page drops every answer cached in memory for the signed-out account.
      window.location.replace(`${window.location.pathname}#/login`)
      window.location.reload()
    }
  }
  return result
}

// redirectTo must be in Supabase Dashboard → Authentication → URL Configuration
// → Redirect URLs, or Supabase silently refuses to send the recovery token.
export async function requestPasswordReset(email: string) {
  const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}#/reset-password`
  return supabase.auth.resetPasswordForEmail(email, { redirectTo })
}

export async function updatePassword(password: string) {
  return supabase.auth.updateUser({ password })
}
