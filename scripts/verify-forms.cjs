#!/usr/bin/env node
/* Verification — which key saves a form (shared/modals/submitKey). Run: node scripts/verify-forms.cjs */
require('sucrase/register')
const { isSubmitKey } = require('../src/shared/modals/submitKey')
let passed = 0, failed = 0
const eq = (got, want, name) => { if (got === want) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — ${got}, not ${want}`) } }
const press = (o = {}) => ({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false, repeat: false, ...o })
const input = (o = {}) => ({ tag: 'INPUT', type: 'text', own: false, ...o }), area = { tag: 'TEXTAREA', type: '', own: false }

eq(isSubmitKey(press(), input()), true, 'Enter in a one-line field saves')
eq(['', 'number', 'url', 'email', 'search'].every(type => isSubmitKey(press(), input({ type }))), true, '…of every typing kind')
eq(isSubmitKey(press(), area), false, 'Enter in a multi-line field makes a new line')
eq(isSubmitKey(press({ ctrlKey: true }), area) && isSubmitKey(press({ metaKey: true }), area), true, 'Ctrl+Enter and Cmd+Enter save there')
eq(isSubmitKey(press(), input({ own: true })), false, 'an open list or an "add a line" field keeps its own Enter')
eq(isSubmitKey(press({ ctrlKey: true }), input({ own: true })), true, '…Ctrl+Enter still saves')
eq(['checkbox', 'radio', 'file', 'range', 'date'].some(type => isSubmitKey(press(), input({ type }))), false, 'never from a tick box, a file or a slider')
eq(isSubmitKey(press(), { tag: 'BUTTON', type: '', own: false }), false, 'Enter on a button presses the button')
eq(isSubmitKey(press({ isComposing: true }), input()) || isSubmitKey(press({ repeat: true }), input()) || isSubmitKey(press({ defaultPrevented: true }), input()), false, 'not while a letter is composed, held down, or handled already')
eq(isSubmitKey(press({ key: 'a' }), input()) || isSubmitKey(press({ shiftKey: true }), input()), false, 'no other key')

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
