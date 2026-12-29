// Work → Notes: one text for every device (work_notes, one row an account). A save names the version it was typed over;
// when another device wrote in between, both are kept — never one over the other (owner's words are never lost).
import type { WorkNote } from './types'

/** Words in the box that aren't stored yet, and the note they were typed over (null = there was none). */
export interface TypedNote {
  text: string; over: WorkNote | null
  /** The words of a save that got no answer: found stored, they are this device's own, not another's. */
  sent?: string | null
}

/** What the box shows: what is typed, else the note as the server last answered — also one written elsewhere since. */
export const shownNote = (typed: TypedNote | null, note: WorkNote | null | undefined): string => typed?.text ?? note?.content ?? ''

/** After typing `text`: the words waiting, still over the version they were begun on; null = as stored, nothing to save. */
export function typeNote(typed: TypedNote | null, text: string, note: WorkNote | null): TypedNote | null {
  const over = typed ? typed.over : note
  return text === (over?.content ?? '') && over?.updated_at === note?.updated_at ? null : { text, over }
}

const lines = (text: string) => text.split('\n')

/**
 * Both texts when the note changed here and elsewhere: the other device's first, then the lines typed here (those that
 * stand neither in the text they were typed over nor in the other one). A line taken out here stays: nothing is lost.
 */
export function keepBoth(theirs: string, over: string, mine: string): string {
  if (mine === over || mine === theirs) return theirs
  if (theirs === over) return mine
  const known = new Set([...lines(over), ...lines(theirs)].map(l => l.trim()))
  const typed = lines(mine).filter(l => l.trim() && !known.has(l.trim()))
  const top = theirs.trimEnd()
  return !typed.length ? theirs : top ? `${top}\n${typed.join('\n')}` : typed.join('\n')
}

/** What waits once `sent` is stored as `row`: nothing, or the words typed meanwhile — over the stored note now. */
export function afterSave(typed: TypedNote | null, sent: string, row: WorkNote): TypedNote | null {
  if (!typed || typed.text === sent || typed.text === row.content) return null
  return { text: keepBoth(row.content, sent, typed.text), over: row }
}

/** How often a save that finds a newer note tries again before it gives up (it stays typed, "Not saved"). */
const TRIES = 3

/**
 * Stores `typed` over the version it was typed on (`write` answers null when the note is another one by now); then the
 * newer one is read and both are kept. `both`: another device's words are in it too — the caller says so.
 */
export async function storeNote(
  typed: TypedNote, write: (text: string, over: WorkNote | null) => Promise<WorkNote | null>, read: () => Promise<WorkNote | null>,
): Promise<{ row: WorkNote; both: boolean }> {
  let { text, over } = typed
  let both = false
  for (let i = 0; i < TRIES; i++) {
    const row = await write(text, over)
    if (row) return { row, both }
    const now = await read()
    // Stored already: an earlier try of this save whose answer got lost.
    if (now?.content === text) return { row: now, both }
    if (now && now.content !== (over?.content ?? '') && now.content !== typed.sent) {
      text = keepBoth(now.content, over?.content ?? '', text)
      both = true
    }
    over = now
  }
  throw new Error('Your notes keep changing on another device — try again')
}
