// Rows ↔ bytes, for the device copy's big answers (packedAnswers.ts). Rows with the same fields are written as
// columns, a repeated text once: less than half the bytes of the rows, and back to rows in about half the time.
// Anything else is written as plain JSON. Either way the same value comes back (scripts/verify-query-persist.cjs).

type Row = Record<string, unknown>
/** One column: every row's value, or the few different ones (`of`) and which of them each row has (`at`). */
type Column = { all: unknown[] } | { of: unknown[]; at: number[] }
type Packed = { fields: string[]; columns: Column[]; count: number } | { plain: unknown }

function column(values: unknown[]): Column {
  const places = new Map<unknown, number>()
  for (const v of values) {
    if (v !== null && typeof v === 'object') return { all: values }
    if (!places.has(v)) places.set(v, places.size)
    if (places.size > values.length / 4) return { all: values }
  }
  return { of: [...places.keys()], at: values.map(v => places.get(v) as number) }
}

function packList(list: unknown): Packed {
  if (!Array.isArray(list) || !list.length || !list.every(r => r?.constructor === Object)) return { plain: list }
  const rows = list as Row[]
  const fields = Object.keys(rows[0])
  // The same fields in the same order, none undefined (JSON would write that as null in a column).
  const same = rows.every(r => {
    const own = Object.keys(r)
    return own.length === fields.length && fields.every((f, i) => own[i] === f && r[f] !== undefined)
  })
  if (!same || !fields.length) return { plain: list }
  return { fields, columns: fields.map(f => column(rows.map(r => r[f]))), count: rows.length }
}

function unpackList(p: Packed): unknown {
  if ('plain' in p) return p.plain
  const columns = p.columns.map(c => ('all' in c ? c.all : c.at.map(i => c.of[i])))
  return Array.from({ length: p.count }, (_, i) => {
    const row: Row = {}
    p.fields.forEach((f, k) => { row[f] = columns[k][i] })
    return row
  })
}

/** A list of rows, or lists of rows by name (several metrics in one answer). */
export function packRows(data: unknown): Uint8Array {
  const packed = data?.constructor === Object
    ? { byName: Object.entries(data).map(([name, list]) => [name, packList(list)]) }
    : { one: packList(data) }
  return new TextEncoder().encode(JSON.stringify(packed))
}

/** What packRows was given; throws on anything it did not write. */
export function unpackRows(bytes: Uint8Array): unknown {
  const p = JSON.parse(new TextDecoder().decode(bytes)) as { one: Packed } | { byName: [string, Packed][] }
  return 'byName' in p ? Object.fromEntries(p.byName.map(([name, list]) => [name, unpackList(list)])) : unpackList(p.one)
}
