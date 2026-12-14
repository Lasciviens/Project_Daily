// The characters a short line of text (a meal's name, a placed piece of the owner's words) may never hold: control
// characters, and the marks that draw nothing yet can hide, join or reorder words — the soft hyphen, the Arabic letter
// mark, the zero-width and text-direction marks, the line and paragraph separators, the word joiner and the invisible
// operators, the byte-order mark (guardian, 14.12.2026). One constant for the browser's checks; migration 229's CHECKs and
// functions refuse the same set (scripts/verify-meal-names.cjs compares them).

// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
export const HIDDEN_MARKS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/
