import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { toast } from '../../app/store'
import { Button, IconButton } from '../ui'
import { writeClipboard } from '../utils/clipboard'

const SHOWN_MS = 1600

type Props = Omit<ComponentProps<typeof Button>, 'onClick' | 'icon' | 'loading' | 'children'> & {
  text: string | (() => string)
  /** An icon alone: its full name ("Copy message"). */
  label?: string
  /** A button with words. */
  children?: ReactNode
  /** Only when there is something to do with it next ("Ad copied — paste it on FINN"): said in a message too. */
  next?: string
  onCopied?: () => void
}

/**
 * THE copy button (THEME §7 "Confirm at the finger"): its own icon becomes a ✓ for a moment, where the finger is, instead of
 * a message at the other end of the screen. A copy that failed says so in a message, with what to do.
 */
export function CopyButton({ text, label, children, next, onCopied, ...rest }: Props) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    if (!await writeClipboard(typeof text === 'function' ? text() : text)) {
      toast.error("Couldn't copy — select the text and copy it by hand")
      return
    }
    setCopied(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), SHOWN_MS)
    if (next) toast.success(next)
    onCopied?.()
  }
  const icon = copied ? <span data-tone="success" className="tone-text motion-check-pop inline-grid"><Check aria-hidden /></span> : <Copy aria-hidden />
  const said = <span role="status" className="sr-only">{copied ? 'Copied' : ''}</span>
  return label
    ? <IconButton {...rest} label={label} onClick={() => { void copy() }}>{icon}{said}</IconButton>
    // On the accent the ✓ is the button's own white.
    : <Button {...rest} icon={copied && rest.variant === 'primary' ? <span className="motion-check-pop inline-grid"><Check /></span> : icon} onClick={() => { void copy() }}>{children}{said}</Button>
}
