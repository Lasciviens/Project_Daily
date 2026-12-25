import { supabaseSessionKey } from '../integrations/supabase/client'

// The sign-in this browser holds, read without waiting: supabase-js keeps the session in localStorage under
// `sb-<project>-auth-token` and reads it back asynchronously (auth.getSession). The app's start only needs to know
// "is someone signed in here, and who" to draw the shell and show that account's kept answers at once — also when the
// sign-in's hour is over (owner, 25.12.2026). It is a hint, never a check: every read and write still goes to the
// database with the real session (RLS, the owner lock), and useAuth corrects the screen the moment the server answers.

/** The id of the account whose session this browser holds, or null (signed out, or storage can't be read). */
export function storedSessionUserId(): string | null {
  try {
    // The exact key of this project — never "a key that looks like one" (the site's origin is shared).
    const raw = supabaseSessionKey ? localStorage.getItem(supabaseSessionKey) : null
    if (!raw) return null
    const session = JSON.parse(raw) as { user?: { id?: unknown }; refresh_token?: unknown } | null
    const id = session?.user?.id
    if (typeof id !== 'string' || !id || typeof session?.refresh_token !== 'string') return null
    return id
  } catch {
    return null
  }
}

/**
 * Removes the stored session. Sign-out calls it last: supabase-js leaves the session in place when it can't
 * reach the server with an expired token (offline), and the next start would be signed in again.
 */
export function removeStoredSession(): void {
  try { if (supabaseSessionKey) localStorage.removeItem(supabaseSessionKey) } catch { /* */ }
}
