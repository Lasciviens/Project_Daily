/** Why an iCloud action waits: it needs a password sign-in to this app in the last 10 minutes (the server checks the
 *  same, FRESH_SIGN_IN_MS). One line for every such action — connecting, a new password, bringing an iPhone calendar
 *  in, sending held deletes — so the owner always reads the same way out. */
export function FreshSignInNote({ what, after, className }: { what: string; after?: string; className?: string }) {
  return (
    <p role="alert" className={className ?? 'max-w-md text-meta text-warn'}>
      For safety, {what} needs a sign-in to this app in the last 10 minutes. Sign out and in again first (Settings menu → Sign out){after ? ` — ${after}` : ''}.
    </p>
  )
}
