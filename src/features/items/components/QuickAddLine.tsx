import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { History, SquarePen } from 'lucide-react'
import { AddLine } from '../../../shared/components/AddLine'
import { entityModal } from '../../../shared/modals'
import { IconButton, MetaLine } from '../../../shared/ui'
import type { TaskDomain } from '../../todo/types'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { whenSettled } from '../../../shared/utils/whenIdle'
import { likeEarlier, likeParts, stillLike, type EarlierItem } from '../earlierItems'
import { parseQuickAdd } from '../quickAdd'
import { useQuickAdd } from '../useQuickAdd'
import { ReadAsLine } from './ReadAsLine'

const EarlierField = lazyPart('EarlierField', () => import('./EarlierField').then(m => m.EarlierField))

/** Whether the field may offer earlier items: its list's code comes once the page has its data (it is no part of the page's
 *  first download). Until then the plain field stands there; a cursor in it stays when the other takes its place. */
function useOffers(field: RefObject<HTMLInputElement | null>): boolean {
  const qc = useQueryClient()
  const [offers, setOffers] = useState(EarlierField.isLoaded)
  const cursor = useRef<number | null>(null)
  useEffect(() => {
    if (offers) return
    let here = true
    const stop = whenSettled(qc, () => {
      void EarlierField.preload().then(() => {
        if (!here || !EarlierField.isLoaded()) return
        const f = field.current
        cursor.current = f && f === document.activeElement ? f.selectionStart ?? f.value.length : null
        setOffers(true)
      })
    })
    return () => { here = false; stop() }
  }, [offers, qc, field])
  useLayoutEffect(() => {
    if (!offers || cursor.current === null) return
    field.current?.focus({ preventScroll: true })
    field.current?.setSelectionRange(cursor.current, cursor.current)
    cursor.current = null
  }, [offers, field])
  return offers
}

/**
 * The quick add of a page (Home's day card, Work's bar): "Gym 17:30 1h every Mon" is read as it is typed and added at once
 * (useQuickAdd), and earlier items that fit the words are offered under it (256). A picked one that was done before puts its
 * title in the line — the day and time already typed stay — and what is added is like it, said in a line; an open one is
 * opened instead of made twice.
 */
export function QuickAddLine({ domain, day, label, placeholder, name, className, toScreen = false, linesClassName }: {
  domain: TaskDomain
  day: string
  /** The field's name for a screen reader. */
  label: string
  placeholder: string
  name?: string
  className?: string
  /** ✎ beside it takes the text to the item screen. */
  toScreen?: boolean
  /** The lines under it stand beside the field's box, in one of their own (a bar that is one row on a laptop). */
  linesClassName?: string
}) {
  const [text, setText] = useState('')
  const [keepText, setKeepText] = useState(false)
  const [picked, setPicked] = useState<EarlierItem | null>(null)
  const parse = keepText ? null : parseQuickAdd(text, day)
  const title = (parse ? parse.title : text).trim()
  const like = stillLike(picked, title)
  const quick = useQuickAdd(domain, like)
  const field = useRef<HTMLInputElement>(null)
  const below = useRef<HTMLDivElement>(null)
  const offers = useOffers(field)

  const type = (t: string) => { setText(t); if (!t.trim()) { setKeepText(false); setPicked(null) } }
  const clear = () => { setText(''); setKeepText(false); setPicked(null) }
  function add() {
    // The hook says the result (and any error). The line empties once it is saved, or kept to be sent later; a refused
    // one keeps its words, and so does one typed meanwhile.
    void quick.add(text, parse, day, like ? item => likeEarlier(like, item) : undefined).then(added => {
      if (!added) return
      setText(now => (now === text ? '' : now))
      setKeepText(false)
      setPicked(now => (now === picked ? null : now))
    })
  }
  function pick(e: EarlierItem) {
    if (e.open) {
      clear()
      entityModal.open({ kind: 'task', id: e.taskId })
      return
    }
    // A title that would itself be read ("Gym 17:30") stays as it is.
    const plain = parseQuickAdd(e.title, day) === null
    setText(plain ? [e.title, ...(parse?.read ?? [])].join(' ') : e.title)
    setKeepText(!plain)
    setPicked(e)
  }

  const said = { time: parse?.time ?? null, durationMinutes: parse?.durationMinutes ?? null, repeat: parse?.repeat, repeatAfter: parse?.afterDone }
  const lines = (parse || like) && (
    <div ref={below} className={linesClassName ?? 'flex flex-col gap-1'}>
      {parse && <ReadAsLine parse={parse} start={day} onKeepText={() => setKeepText(true)} />}
      {like && (
        <div className="flex min-w-0 items-start gap-1.5 text-meta text-fg-muted" aria-live="polite">
          <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-600" aria-hidden />
          <p className="min-w-0 flex-1 break-words">Like last time: <MetaLine as="span" items={likeParts(like, said)} /></p>
          <button type="button" onClick={() => setPicked(null)} className="shrink-0 font-semibold text-accent-600 hover:underline" title="Clear — add it as a plain item">Clear</button>
        </div>
      )}
    </div>
  )
  return (
    <>
      <AddLine
        value={text} onChange={type} onAdd={add} inputRef={field} busy={quick.busy} disabled={!title}
        label={label} placeholder={placeholder} name={name} className={className}
        field={offers ? props => <EarlierField {...props} value={text} title={title} onChange={type} onPick={pick} field={field} below={below} /> : undefined}
        extras={toScreen && <IconButton label={text.trim() ? 'Open it in the item screen' : 'New item'} bordered onClick={() => { quick.open(text, keepText, day); clear() }}><SquarePen /></IconButton>}
      >
        {!linesClassName && lines}
      </AddLine>
      {linesClassName && lines}
    </>
  )
}
