#!/usr/bin/env node
/*
 * Work → Notes (docs/features/work.md): the owner's words are never lost to another device or a failed read —
 * src/features/work/workNote.ts through sucrase, with a made-up note two devices write.
 *
 *   Run:  node scripts/verify-work-note.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const N = require('../src/features/work/workNote')

let failed = 0
const check = (name, cond) => { if (!cond) failed++; console.log(`  ${cond ? '✓' : '✗'} ${name}`) }
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const row = (content, at) => ({ id: 'n', user_id: 'u', content, updated_at: at })

/** The server: one row; a write over another version than the stored one is refused, as writeWorkNote's filter does. */
function server(first) {
  let now = first, n = 0
  return {
    get row() { return now },
    elsewhere(content) { now = row(content, `other-${++n}`) },
    read: async () => now,
    write: async (text, over) => {
      if ((over?.updated_at ?? null) !== (now?.updated_at ?? null)) return null
      now = row(text, `here-${++n}`)
      return now
    },
  }
}

async function main() {
  console.log('\n== The box ==')
  const old = row('Call IT', 'a'), newer = row('Call IT\nBook a room', 'b')
  check('nothing typed: a newer server text shows as it lands', N.shownNote(null, old) === 'Call IT' && N.shownNote(null, newer) === 'Call IT\nBook a room')
  check('no note yet: empty', N.shownNote(null, null) === '' && N.shownNote(null, undefined) === '')
  const typed = N.typeNote(null, 'Call IT!', old)
  check('typed words stay, over the version they were begun on', N.shownNote(typed, newer) === 'Call IT!' && typed.over === old && N.typeNote(typed, 'Call IT!!', newer).over === old)
  check('typed back to what is stored: nothing waits', N.typeNote(typed, 'Call IT', old) === null)
  check('…but not when another device wrote since: that text is not what the box says', N.typeNote(typed, 'Call IT', newer)?.text === 'Call IT')

  console.log('\n== Both changed: both kept ==')
  check('the other device\'s first, then the lines typed here', N.keepBoth('a\nb\nLAPTOP', 'a\nb', 'a\nb\nphone') === 'a\nb\nLAPTOP\nphone')
  check('a line changed on both sides is there twice, never once', N.keepBoth('Call Bob 10:00', 'Call Bob', 'Call Bob about X') === 'Call Bob 10:00\nCall Bob about X')
  check('the same line typed on both is one', N.keepBoth('a\nmilk', 'a', 'a\nmilk') === 'a\nmilk')
  check('only one side changed: that side\'s, whole', N.keepBoth('a', 'a', 'b') === 'b' && N.keepBoth('b', 'a', 'a') === 'b')
  check('a line taken out here stays in the other\'s text: nothing is lost', N.keepBoth('a\nb\nc', 'a\nb', 'a') === 'a\nb\nc')
  check('the other device emptied it: what was typed here is kept', N.keepBoth('', 'a', 'a\nphone') === 'phone')

  console.log('\n== The save ==')
  let s = server(old)
  let r = await N.storeNote({ text: 'Call IT\nmine', over: old }, s.write, s.read)
  check('nothing written elsewhere: stored as typed', s.row.content === 'Call IT\nmine' && !r.both)
  s = server(old); s.elsewhere('Call IT\nLAPTOP')
  r = await N.storeNote({ text: 'Call IT\nphone', over: old }, s.write, s.read)
  check('written elsewhere since: both, and it says so', s.row.content === 'Call IT\nLAPTOP\nphone' && r.both && r.row === s.row)
  s = server(null); s.elsewhere('LAPTOP')
  r = await N.storeNote({ text: 'phone', over: null }, s.write, s.read)
  check('the first note made on both devices: both', s.row.content === 'LAPTOP\nphone' && r.both)
  s = server(old); s.elsewhere('Call IT\nmine')
  r = await N.storeNote({ text: 'Call IT\nmine', over: old }, s.write, s.read)
  check('stored already (its answer got lost): not a second time, no word of another device', s.row.content === 'Call IT\nmine' && !r.both)
  s = server(old); s.elsewhere('Call IT\nmilk and')
  r = await N.storeNote({ text: 'Call IT\nmilk and eggs', over: old, sent: 'Call IT\nmilk and' }, s.write, s.read)
  check('typed on after a save whose answer got lost: that text is our own, so once, and no word of another device', s.row.content === 'Call IT\nmilk and eggs' && !r.both)
  s = server(old); s.elsewhere('Call IT')
  r = await N.storeNote({ text: 'Call IT\nmine', over: old }, s.write, s.read)
  check('saved again elsewhere with the same words: ours goes over it, nothing to say', s.row.content === 'Call IT\nmine' && !r.both)
  s = server(old)
  const refused = await N.storeNote({ text: 'x', over: old }, async () => { s.elsewhere(`${Math.random()}`); return null }, s.read).then(() => false, () => true)
  check('changed again every time: it gives up (the words stay typed), never writes over it', refused)

  console.log('\n== Typing on during a save ==')
  check('the words just stored: nothing waits', N.afterSave({ text: 'ab', over: old }, 'ab', row('ab', 'c')) === null)
  const on = N.afterSave({ text: 'ab\nc', over: old }, 'ab', row('ab', 'c'))
  check('more typed: it waits over the stored note', on.text === 'ab\nc' && on.over.updated_at === 'c')
  check('…also when the stored note holds another device\'s words', N.afterSave({ text: 'ab\nc', over: old }, 'ab', row('LAPTOP\nab', 'c')).text === 'LAPTOP\nab\nc')

  console.log('\n== The screen and its write ==')
  const box = src('src/features/work/components/QuickNotesWidget.tsx'), api = src('src/features/work/api/workApi.ts'), week = src('src/features/work/components/WeekSheet.tsx')
  check('the box is closed until the note was read, with Try again after a failed read', /const missing = note\.data === undefined/.test(box) && /disabled=\{missing\}/.test(box) && /note\.isError && missing && <FailedRead/.test(box))
  check('the write names the version it goes over; a first note never replaces one', /\.eq\('updated_at', over\.updated_at\)/.test(api) && /ignoreDuplicates: true/.test(api) && !/upsertWorkNote/.test(api))
  check('Write my week never writes without notes that didn\'t load', /loading \|\| unread \|\| started\.current \|\| nothing/.test(week) && /\{unread \? \(\s*<FailedRead/.test(week))
  check('the owner\'s words stay out of the error log', /action: 'save_work_note'[\s\S]{0,400}logPayload: false/.test(src('src/features/work/hooks/useWork.ts')))

  if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
  console.log('\nAll passed')
}
main()
