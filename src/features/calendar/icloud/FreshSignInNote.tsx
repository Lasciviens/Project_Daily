import { useEffect, useRef, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Button, cx } from '../../../shared/ui'
import { useAuth } from '../../../shared/hooks/useAuth'
import { useMotion } from '../../../shared/hooks/useMotion'
import { useConfirmPassword } from './useICloud'

/** Why an iCloud action waits, and the way through: it needs a password sign-in to this app in the last 10 minutes
 *  (the server checks the same, FRESH_SIGN_IN_MS), so that password is asked right here — a sign-in with this
 *  account's own email, never a sign-out (owner, 12.12.2026: "it asks me to sign out and in all the time"). One
 *  component for every such action — connecting, a new password, bringing an iPhone calendar in, held deletes, the
 *  invite test — so the owner always reads the same way out. `onConfirmed` runs the action that was asked for (it
 *  reports its result; without one, "Password confirmed" does). */
export function FreshSignInNote({ what, after, className, onConfirmed, focus = false }: {
  what: string; after?: string; className?: string; onConfirmed?: () => void
  /** Shown because a tap asked for it: brought into view and the password field focused (review, 14.12.2026: the note
   *  appeared off-screen, far from the switch that was tapped). */
  focus?: boolean
}) {
  const [password, setPassword] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const motion = useMotion()
  useEffect(() => {
    if (!focus) return
    field.current?.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' })
    field.current?.focus({ preventScroll: true })
    // Once, when it appears: never pulled back into view while the owner scrolls or types.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const confirm = useConfirmPassword({ retried: !!onConfirmed })
  // The account's own email as the form's username, so the iPhone's Keychain offers the saved password.
  const email = useAuth().user?.email ?? ''
  return (
    <form className={cx('flex max-w-md flex-col gap-1.5', className)} aria-label="Confirm your sign-in password" onSubmit={e => {
      e.preventDefault()
      if (confirm.isPending || !password) return
      confirm.mutate(password, { onSuccess: () => onConfirmed?.(), onSettled: () => setPassword('') })
    }}>
      <p role="alert" className="text-meta text-warn">
        For safety, {what} needs the password you sign in to this app with (asked again after 10 minutes){after ? ` — ${after}` : ''}.
      </p>
      <input type="email" autoComplete="username" value={email} readOnly hidden aria-hidden tabIndex={-1} />
      <div className="flex items-center gap-2">
        <input ref={field} className="input min-w-0 flex-1" type="password" autoComplete="current-password" placeholder="Sign-in password"
          aria-label="Your password for this app" value={password} onChange={e => setPassword(e.target.value)} />
        <Button type="submit" variant="primary" icon={<KeyRound />} loading={confirm.isPending} disabled={!password}
          tip="Confirm your password for this app, then go on">Confirm</Button>
      </div>
    </form>
  )
}
