'use strict'
// Database functions (POST /rest/v1/rpc/<name>) the pages call while they load.
// Each answer has the real function's shape, worked out from the made-up rows.
// A function missing here answers [] (postgrest.cjs) and HARNESS_LOG=1 names it.
// Writes made through an RPC (saving an item, ticking a repeat's day) are not
// simulated unless a test needed one (Needs a look's three, Shop's sale and
// delete with their Undo, a quick add): add an answer here when a test needs one.

const { randomUUID } = require('node:crypto')
const { osloDay } = require('./seed.cjs')

const DAY_MS = 864e5
/** 'HH:MM' and some minutes later, past midnight too. */
const plusMinutes = (hhmm, n) => new Date(Date.parse(`2000-01-01T${hhmm}:00Z`) + n * 60_000).toISOString().slice(11, 16)

/**
 * 190: one Needs-a-look row's state written as the real functions do — the row before and after, so the app's
 * Undo can write `before` back. `change` maps the row (a new one when there is none) to what it becomes, or null.
 */
function signalWrite(store, itemId, signal, change, subject = null) {
  const rows = (store.tables.shop_signal_states ??= [])
  const key = r => r.signal === signal && (r.item_id ?? null) === (itemId ?? null) && (r.subject ?? null) === (subject ?? null)
  const at = rows.findIndex(key)
  const before = at >= 0 ? rows[at] : null
  const now = new Date().toISOString()
  const fresh = { id: randomUUID(), user_id: store.ownerId, item_id: itemId ?? null, signal, subject: subject ?? null, signature: null, snoozed_until: null, dismissed_at: null, created_at: now, updated_at: now }
  const next = change(before ?? fresh)
  if (!next) {
    if (at >= 0) rows.splice(at, 1)
    return { before, after: null }
  }
  const after = { ...next, updated_at: now }
  if (at >= 0) rows[at] = after
  else rows.push(after)
  return { before, after }
}

/** 191's resets: the row's facts become its source's again; answers the row before and after. */
function resetToSource(store, table, id) {
  const row = store.rows(table).find(r => r.id === id)
  if (!row || !row.source_facts) return { before: null, after: null }
  const before = { ...row }
  Object.assign(row, row.source_facts, { owner_edited: false, edited_at: null, updated_at: new Date().toISOString() })
  return { before, after: { ...row } }
}

const RPCS = {
  // 245: some health metrics over some days, whole, as columns (unpacked by health/api/metricPoints.ts). Asked with
  // GET, so the list arrives as {a,b}.
  health_metric_points: (a, store) => {
    const names = Array.isArray(a.p_metrics) ? a.p_metrics : String(a.p_metrics ?? '').replace(/^\{|\}$/g, '').split(',').filter(Boolean)
    const out = {}
    for (const name of new Set(names)) {
      const rows = store.rows('health_metrics').filter(r => r.metric_name === name && r.date >= a.p_from && r.date <= a.p_to)
        .sort((x, y) => Date.parse(x.recorded_at) - Date.parse(y.recorded_at) || (x.id < y.id ? -1 : 1))
      if (!rows.length) continue
      const units = [...new Set(rows.map(r => r.unit ?? null))], sources = [...new Set(rows.map(r => r.source))]
      out[name] = {
        id: rows.map(r => r.id), day: rows.map(r => Math.round((Date.parse(r.date) - Date.parse(a.p_from)) / DAY_MS)), at: rows.map(r => r.recorded_at),
        units, unit: rows.map(r => units.indexOf(r.unit ?? null)), sources, source: rows.map(r => sources.indexOf(r.source)), value: rows.map(r => r.value),
      }
    }
    return out
  },
  // 255: a year's goals with their figures, worked out from the made-up rows in one line each (goals_progress counts as
  // each page does; scripts/verify-db-goals.mjs proves that on the real function).
  goals_progress: (a, store) => {
    const year = Number(a.p_year), today = osloDay(new Date())
    const dayOf = iso => (iso ? osloDay(new Date(iso)) : '')
    const inYear = day => day.startsWith(`${year}-`) && day <= today
    const mean = xs => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null)
    const metric = name => store.rows('health_metrics').filter(m => m.metric_name === name && inYear(m.date)).sort((x, y) => x.recorded_at.localeCompare(y.recorded_at))
    const days = name => { const d = new Map(); for (const m of metric(name)) d.set(m.date, (d.get(m.date) ?? 0) + m.value.qty); return d }
    const watched = kind => new Set(store.rows('media_watches').filter(w => w.kind === kind && inYear(dayOf(w.watched_at))).map(w => w.movie_entry_id ?? w.episode_id)).size
    const COUNT = {
      own: g => g.tally,
      books: () => store.rows('books').filter(b => b.kind !== 'news' && inYear(dayOf(b.finished_at))).length,
      reading: () => store.rows('reading_page_events').filter(e => inYear(dayOf(e.started_at))).reduce((n, e) => n + e.duration_seconds, 0) / 3600,
      workouts: () => store.rows('hevy_workouts').filter(w => inYear(dayOf(w.start_time ?? w.hevy_created_at))).length,
      films: () => watched('movie'),
      episodes: () => watched('episode'),
      games: () => store.rows('games').filter(g => g.play_status === 'completed' && inYear(dayOf(g.finished_at))).length,
      steps: () => mean([...days('step_count')].filter(([d]) => d !== today).map(([, n]) => n)),
      sleep: () => mean(metric('sleep_analysis').map(m => m.value.totalSleep)),
      distance: () => { const d = days('walking_running_distance'); return d.size ? [...d.values()].reduce((x, y) => x + y, 0) : null },
      weight: () => metric('weight_body_mass').at(-1)?.value.qty ?? null,
    }
    return store.rows('goals').filter(g => g.year === year).sort((x, y) => x.sort_order - y.sort_order || x.created_at.localeCompare(y.created_at)).map(g => {
      const weights = g.kind === 'weight' ? metric('weight_body_mass') : []
      return {
        id: g.id, year, kind: g.kind, title: g.title ?? null, tally: g.tally ?? 0, sort_order: g.sort_order, created_at: g.created_at,
        target: g.kind === 'weight' ? store.rows('day_targets')[0]?.goal_weight_kg ?? null : g.target, value: COUNT[g.kind]({ ...g, tally: g.tally ?? 0 }), days: null,
        start_value: weights[0]?.value.qty ?? null, start_day: weights[0]?.date ?? null, latest_day: weights.at(-1)?.date ?? null,
      }
    })
  },
  goal_count: (a, store) => { const g = store.rows('goals').find(r => r.id === a.p_goal && r.kind === 'own'); if (!g) return null; g.tally = Math.max(0, (g.tally ?? 0) + a.p_by); return g.tally },
  goals_save_order: (a, store) => { a.p_ids.forEach((id, i) => { const g = store.rows('goals').find(r => r.id === id); if (g) g.sort_order = i + 1 }); return null },
  // 190: Needs a look's price figures from the clean reads (condition new or unknown), as shop_price_stats answers.
  shop_price_stats: (args, store) => {
    const ids = new Set(args.p_item_ids || [])
    const now = Date.now()
    const byItem = new Map()
    for (const p of store.rows('shop_price_points')) if (ids.has(p.item_id)) byItem.set(p.item_id, [...(byItem.get(p.item_id) || []), p])
    const out = []
    for (const [id, all] of byItem) {
      const points = all.slice().sort((a, b) => a.checked_at.localeCompare(b.checked_at))
      const clean = points.filter(p => p.condition === 'new' || p.condition === 'unknown')
      if (!clean.length) continue
      const last = clean[clean.length - 1]
      const currency = last.currency || null
      const same = clean.filter(p => (p.currency || null) === currency)
      const in60 = same.filter(p => now - Date.parse(p.checked_at) <= 60 * DAY_MS)
      const lows = same.map(p => Number(p.low)), lows60 = in60.map(p => Number(p.low))
      const stock = points.filter(p => typeof p.in_stock === 'boolean')
      const lastStock = stock[stock.length - 1]
      const back = !!lastStock && lastStock.in_stock && stock.some(p => p.in_stock === false && now - Date.parse(p.checked_at) <= 30 * DAY_MS)
      const lastOut = stock.map(p => p.in_stock).lastIndexOf(false)
      const spark = Array.from({ length: 12 }, (_, k) => {
        const from = now - (60 - 5 * k) * DAY_MS, to = from + 5 * DAY_MS
        const step = in60.filter(p => { const t = Date.parse(p.checked_at); return t >= from && t < to }).map(p => Number(p.low))
        return step.length ? Math.min(...step) : null
      })
      out.push({
        item_id: id, currency, points: same.length, low_all: Math.min(...lows), high_all: Math.max(...lows), points_60d: in60.length,
        first_60d: in60.length ? in60[0].checked_at : null,
        low_60d: lows60.length ? Math.min(...lows60) : null, high_60d: lows60.length ? Math.max(...lows60) : null,
        last_price: Number(last.low), last_in_stock: lastStock ? lastStock.in_stock : null, last_at: last.checked_at,
        back_in_stock: back, restocked_at: back ? stock[lastOut + 1]?.checked_at ?? null : null, spark,
      })
    }
    return out
  },
  // 190: Snooze (a Got it stays), Got it (it ends a snooze) and Undo / Show again (the state written back exactly, or none).
  shop_signal_snooze: (a, store) => signalWrite(store, a.p_item_id, a.p_signal, s => ({ ...s, snoozed_until: a.p_until }), a.p_subject),
  shop_signal_dismiss: (a, store) => signalWrite(store, a.p_item_id, a.p_signal, s => ({ ...s, signature: a.p_signature, dismissed_at: new Date().toISOString(), snoozed_until: null }), a.p_subject),
  shop_signal_put: (a, store) => signalWrite(store, a.p_item_id, a.p_signal, s => (a.p_state ? { ...s, ...a.p_state } : null), a.p_subject),

  // 137/187: a sale as one call — the thing and the accessories sold with it get the disposal facts (each its own
  // share), kept accessories move or stand alone, the money may go to another thing; what Undo needs is kept on
  // the row (`sale_undo`, as 187 does). Rates: NOK only (fx 1), else pending.
  shop_record_sale: (a, store) => {
    const items = store.tables.shop_items ?? []
    const rows = a.p_rows ?? []
    const group = rows.length > 1 ? randomUUID() : null
    const fields = ['disposal', 'disposed_on', 'sale_price', 'sale_currency', 'sale_fx_nok', 'sale_fx_source', 'sold_to', 'sale_group', 'accessory_of']
    for (const r of rows) {
      const it = items.find(i => i.id === r.id)
      if (!it) continue
      const before = Object.fromEntries(fields.map(f => [f, it[f] ?? null]))
      Object.assign(it, {
        disposal: a.p_disposal, disposed_on: a.p_on, sale_price: r.sale_price, sale_currency: a.p_currency,
        sale_fx_nok: a.p_currency === 'NOK' ? 1 : null, sale_fx_source: a.p_currency === 'NOK' ? 'fixed' : null,
        sold_to: a.p_sold_to ?? null, sale_group: group, sale_undo: { row: before, keep: [], link: null }, updated_at: new Date().toISOString(),
      })
    }
    const first = items.find(i => i.id === rows[0]?.id)
    for (const k of a.p_keep ?? []) {
      const acc = items.find(i => i.id === k.id)
      if (!acc) continue
      first?.sale_undo.keep.push({ id: acc.id, accessory_of: acc.accessory_of ?? null })
      acc.accessory_of = k.move_to ?? null
    }
    // 192: the sale closes the thing's open listing — Sold, or Withdrawn when it went another way.
    for (const l of store.tables.shop_listings ?? []) {
      if (l.item_id === first?.id && (l.status === 'listed' || l.status === 'for_sale')) {
        Object.assign(l, { status: a.p_disposal === 'sold' ? 'sold' : 'withdrawn', ended_on: a.p_on, closed_by_sale: true, updated_at: new Date().toISOString() })
      }
    }
    if (a.p_to && first) {
      const link = { id: randomUUID(), user_id: store.ownerId, from_id: first.id, to_id: a.p_to, amount: a.p_to_amount ?? null, created_at: new Date().toISOString() }
      ;(store.tables.shop_item_links ??= []).push(link)
      first.sale_undo.link = link.id
    }
    return null
  },
  shop_undo_sale: (a, store) => {
    const items = store.tables.shop_items ?? []
    const it = items.find(i => i.id === a.p_id)
    if (!it || !it.sale_undo) return null
    const undo = it.sale_undo
    const together = it.sale_group ? items.filter(i => i.sale_group === it.sale_group) : [it]
    for (const r of together) { if (r.sale_undo) Object.assign(r, r.sale_undo.row, { sale_undo: null }) }
    for (const k of undo.keep) { const acc = items.find(i => i.id === k.id); if (acc) acc.accessory_of = k.accessory_of }
    if (undo.link) store.tables.shop_item_links = (store.tables.shop_item_links ?? []).filter(l => l.id !== undo.link)
    // 192: the listing the sale closed opens again as it was.
    for (const l of store.tables.shop_listings ?? []) {
      if (l.item_id === it.id && l.closed_by_sale) Object.assign(l, { status: l.for_sale_on ? 'for_sale' : 'listed', ended_on: null, closed_by_sale: false })
    }
    return null
  },
  // 192: the default templates and checklists an account lacks (the harness has them all: none added).
  shop_add_resale_defaults: () => 0,
  // 187: Delete answers the snapshot its Undo puts back (the owner's rows by id, their links and costs); restore
  // writes it back. Children are the accessories the app sends along (deleteScope).
  shop_delete_items: (a, store) => {
    const ids = new Set(a.p_ids ?? [])
    const take = (name, hit) => {
      const all = store.tables[name] ?? []
      const out = all.filter(r => r.user_id === store.ownerId && hit(r))
      store.tables[name] = all.filter(r => !out.includes(r))
      return out
    }
    return {
      items: take('shop_items', r => ids.has(r.id)),
      links: take('shop_item_links', r => ids.has(r.from_id) || ids.has(r.to_id)),
      costs: take('shop_item_costs', r => ids.has(r.item_id)),
      children: [],
    }
  },
  shop_restore_items: (a, store) => {
    const s = a.p_snapshot ?? {}
    for (const [name, key] of [['shop_items', 'items'], ['shop_item_links', 'links'], ['shop_item_costs', 'costs']]) {
      const rows = (store.tables[name] ??= [])
      for (const r of s[key] ?? []) if (!rows.some(x => x.id === r.id)) rows.push(r)
    }
    return null
  },
  // 191: a rule or a store back to its source — the row before and after (the facts from source_facts, not edited).
  shop_store_rule_reset: (a, store) => resetToSource(store, 'shop_store_rules', a.p_id),
  shop_store_reset: (a, store) => resetToSource(store, 'shop_stores', a.p_id),

  // 144: the one delete with Undo — only the rows themselves (nothing deleted with them is simulated); NULL when none was there.
  app_delete_rows: (a, store) => {
    const ids = new Set(a.p_ids ?? [])
    const all = store.tables[a.p_table] ?? []
    const rows = all.filter(r => ids.has(r.id))
    if (!rows.length) return null
    store.tables[a.p_table] = all.filter(r => !ids.has(r.id))
    return { v: 1, root: a.p_table, deleted: rows.length, groups: [{ table: a.p_table, pk: 'id', rows }], links: [], touched: [], hidden: [] }
  },

  // 144's Undo: the deleted rows back with their ids (nothing deleted with them is simulated).
  app_restore_rows: (a, store) => {
    let restored = 0
    for (const g of a.p_snapshot?.groups ?? []) {
      const all = store.tables[g.table] ?? (store.tables[g.table] = [])
      for (const r of g.rows) if (!all.some(x => x.id === r.id)) { all.push({ ...r }); restored++ }
    }
    return { restored, relinked: 0, skipped: [] }
  },

  // 156: the app's own run of the day's repeats. The made-up data already holds today's tasks.
  // iPhone calendars in the app (220): which items are iPhone events — a test passes them as the table
  // `app_icloud_import_marks` (installMocks' tables: none by default); the D11 Send answers as the database does.
  app_icloud_import_marks: (a, store) => store.tables.app_icloud_import_marks ?? [],
  // The waiting row is found by its own entity and id (waiting_*, or the mark's own when a test leaves them out); a
  // mark with nothing waiting answers 'nothing', a `p_seen` that is no longer its waiting_requested_at 'changed'
  // (nothing set). A missing `p_seen` is refused (22023), as the database does. An answered row stops waiting, so the
  // marks read next show what waits after it.
  app_icloud_import_confirm: (a, store) => {
    if (a.p_seen == null) throw new Error('app_icloud_import_confirm: a slot or a plan, its id, Send or not, and the change shown')
    const rows = store.tables.app_icloud_import_marks ?? []
    const m = rows.find(r => r.confirm_needed && (r.waiting_entity ?? r.entity) === a.p_entity && (r.waiting_id ?? r.entity_id) === a.p_id)
      ?? rows.find(r => r.entity === a.p_entity && r.entity_id === a.p_id)
    if (!m) return 'nothing'
    if (!m.invitees) return 'not_needed'
    if (!m.confirm_needed) return 'nothing'
    if (m.waiting_requested_at && Date.parse(a.p_seen) !== Date.parse(m.waiting_requested_at)) return 'changed'
    const next = (m.waiting_next ?? []).shift()
    if (next) Object.assign(m, next)
    else Object.assign(m, { confirm_needed: false, waiting_entity: null, waiting_id: null, waiting_requested_at: null })
    return a.p_send ? 'confirmed' : 'dropped'
  },
  // 229: the owner's rename of a meal (saved as typed; '' puts the AI's name back, or removes a name the AI never gave).
  // Answers the name before, for the Undo.
  meal_name_set: (a, store) => {
    const rows = (store.tables.meal_names ??= [])
    const at = rows.findIndex(r => r.day === a.p_day && r.sitting === a.p_sitting)
    const old = at >= 0 ? rows[at] : null
    const before = old ? { name: old.name, source: old.source } : null
    const name = String(a.p_name ?? '').trim()
    const now = new Date().toISOString()
    if (!name) {
      if (old && old.ai_name) Object.assign(old, { name: old.ai_name, source: 'ai', updated_at: now })
      else if (old) rows.splice(at, 1)
      return before
    }
    if (old) Object.assign(old, { name, source: 'owner', updated_at: now })
    else rows.push({ id: randomUUID(), user_id: store.ownerId, day: a.p_day, sitting: a.p_sitting, name, source: 'owner', ai_name: null, created_at: now, updated_at: now })
    return before
  },
  app_repeat_days_today: (args) => ({ missed: 0, created: 0, skipped: 0, failed: 0, today: args.p_today ?? null }),

  // 251: a quick add, once per key — its task with its slot, or its repeat; a key sent again answers as the first time.
  app_save_item_once: ({ p_key, p_item: i }, store) => {
    const keys = (store.tables.item_save_keys ??= [])
    const had = keys.find(k => k.key === p_key)
    if (had) return had.answer
    const now = new Date().toISOString(), common = { title: i.title, domain: i.domain, priority: i.priority, google_target: i.google, created_at: now, updated_at: now }
    const answer = { taskId: null, blockId: null, scheduleBlockId: null, created: true, occurrence: false, googleSync: false, calendarFields: true, afterDone: true, labels: i.labels ?? [] }
    if (i.repeat) {
      const r = i.repeat
      const [rule] = store.insert('schedule_blocks', { ...common, days_of_week: r.daysOfWeek ?? [], repeat_kind: r.kind, repeat_interval: r.interval ?? null, repeat_unit: r.unit ?? null,
        effective_from: r.startsOn, start_time: i.time && `${i.time}:00`, end_time: i.time && `${plusMinutes(i.time, i.durationMinutes ?? 15)}:00`, busy: !!i.durationMinutes, category: i.domain === 'work' ? 'work' : 'daily', color: 'blue' }, {})
      answer.scheduleBlockId = rule.id
    } else {
      const [task] = store.insert('tasks', { ...common, status: 'open', section: i.section, due_date: i.date, due_time: i.time && `${i.time}:00`, source_type: 'manual', is_focused: false, sort_order: 0, labels: i.labels ?? [],
        details: i.details ?? null, after_done_every: i.repeatAfter?.every ?? null, after_done_unit: i.repeatAfter?.unit ?? null, after_done_of: null }, {})
      answer.taskId = task.id
      if (i.time || i.google === 'calendar') {
        answer.blockId = store.insert('time_blocks', { title: i.title, task_id: task.id, date: i.date, start_time: i.time && `${i.time}:00`, duration_minutes: i.durationMinutes ?? 15, busy: !!i.durationMinutes,
          category: i.domain === 'work' ? 'work' : 'daily', color: 'accent', google_target: i.google, time_zone: i.timeZone ?? null, created_at: now, updated_at: now }, {})[0].id
      }
    }
    keys.push({ user_id: store.ownerId, key: p_key, answer, created_at: now })
    return answer
  },

  // 155, 256: the item screen's save — a new item as a quick add makes one; an edit changes the task's own words and its rule.
  app_save_item: ({ p_item: i, p_details }, store) => {
    if (!i.taskId && !i.blockId && !i.scheduleBlockId) return RPCS.app_save_item_once({ p_key: randomUUID(), p_item: { ...i, details: p_details ?? null } }, store)
    const t = store.rows('tasks').find(x => x.id === i.taskId)
    if (t) {
      Object.assign(t, { title: i.title, description: i.notes ?? null, domain: i.domain, priority: i.priority, updated_at: new Date().toISOString() })
      if ('repeatAfter' in i) Object.assign(t, { after_done_every: i.repeatAfter?.every ?? null, after_done_unit: i.repeatAfter?.unit ?? null })
    }
    return { taskId: i.taskId ?? null, blockId: i.blockId ?? null, scheduleBlockId: i.scheduleBlockId ?? null, created: false, occurrence: false, googleSync: false, calendarFields: true, afterDone: true, labels: t?.labels ?? [] }
  },

  // 256: earlier items that fit the words typed so far, each title once — the open one, else the one done last.
  app_similar_items: ({ p_text }, store) => {
    const norm = s => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const words = norm(p_text)
    if (words.length < 3) return []
    const fit = t => (t === words ? 0 : t.startsWith(words) ? 1 : words.split(' ').every(w => ` ${t}`.includes(` ${w}`)) ? 2 : words.split(' ').every(w => t.includes(w)) ? 3 : null)
    const best = new Map()
    for (const t of store.rows('tasks')) {
      const key = norm(t.title), open = t.status !== 'done', had = best.get(key)
      if (t.status === 'cancelled' || t.hevy_routine_id || fit(key) === null) continue
      if (!had || (open && !had.open) || (open === had.open && (open ? (t.due_date ?? '9') < (had.t.due_date ?? '9') : t.completed_at > had.t.completed_at))) best.set(key, { t, open, fit: fit(key) })
    }
    return [...best.values()].map(({ t, open, fit: f }) => {
      const slot = store.rows('time_blocks').find(b => b.task_id === t.id)
      return { first: f === 0 && open && !!t.after_done_every, fit: f, row: { task_id: t.id, title: t.title, is_open: open, day: open ? t.due_date : osloDay(new Date(t.completed_at)), domain: t.domain, category: slot?.category ?? t.details?.category ?? null,
        priority: t.priority, labels: t.labels ?? [], duration_minutes: slot?.busy && slot.start_time ? slot.duration_minutes : null, google_tasklist_id: null, after_done_every: t.after_done_every ?? null, after_done_unit: t.after_done_unit ?? null } }
    }).sort((a, b) => Number(b.first) - Number(a.first) || a.fit - b.fit || String(b.row.day).localeCompare(String(a.row.day))).slice(0, 5).map(x => x.row)
  },

  // 257: "Search everything" — the owner's things whose name has the words, as app_search answers (the best kind first, 6 of each).
  app_search: ({ p_query }, store) => {
    const norm = v => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/ı/g, 'i').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const q = norm(p_query), words = q.split(' ').slice(0, 8)
    if (q.length < 2) return []
    const by = (table, id) => store.rows(table).find(r => r.id === id), year = d => (d ? Number(String(d).slice(0, 4)) : undefined)
    const cut = body => { const t = body.replace(/\s+/g, ' ').trim(), at = Math.max(0, norm(t).indexOf(words[0]) - 20); return `${at ? '…' : ''}${t.slice(at, at + 118)}${t.length > at + 118 ? '…' : ''}` }
    const out = []
    const add = (kind, rows, title, also, over, facts, tmdb = () => null) => {
      const found = rows.map(r => {
        const all = norm([title(r), also(r)].filter(Boolean).join(' '))
        if (!words.every(w => all.includes(w))) return null
        const fit = all.startsWith(q) ? (norm(title(r)) === q || all === q ? 0 : 1) : words.every(w => ` ${all}`.includes(` ${w}`)) ? 2 : 3
        return fit === 3 && Math.max(...words.map(w => w.length)) < 3 ? null : { r, fit: kind === 'diary' ? Math.max(2, fit) : fit, over: over(r) }
      }).filter(Boolean).sort((a, b) => (a.fit === 3) - (b.fit === 3) || a.over - b.over || a.fit - b.fit || String(b.r.created_at ?? b.r.day ?? '').localeCompare(String(a.r.created_at ?? a.r.day ?? ''))).slice(0, 6)
      if (found.length) out.push({ best: Math.min(...found.map(f => f.fit)), rows: found.map(({ r, fit }) => ({ kind: kind === 'task' && (r.hevy_routine_id || r.source_type === 'training_session') ? 'session' : kind, id: r.id ?? '00000000-0000-4000-8000-0000000000dd', tmdb_id: tmdb(r), title: title(r), fit, facts: facts(r) })) })
    }
    const none = () => null, no = () => false
    add('task', store.rows('tasks').filter(t => t.status !== 'cancelled' && !(t.schedule_block_id && t.status === 'done')), t => t.title, none, t => t.status === 'done',
      t => ({ state: t.status, day: t.due_date ?? t.occurrence_date, time: t.due_time, done_at: t.completed_at, domain: t.domain }))
    add('repeat', store.rows('schedule_blocks'), b => b.title, none, no, b => ({ time: b.start_time, rule: b }))
    for (const [kind, entries, titles, ref, on] of [['movie', 'user_movie_entries', 'movies', 'movie_id', 'release_date'], ['tv', 'user_tv_entries', 'tv_series', 'tv_series_id', 'first_air_date']]) {
      const of = e => by(titles, e[ref]) ?? {}
      add(kind, store.rows(entries), e => of(e).title, e => [of(e).original_title, year(of(e)[on])].filter(Boolean).join(' '), no, e => ({ state: e.status, year: year(of(e)[on]) }), e => of(e).tmdb_id)
    }
    add('book', store.rows('books').filter(b => b.kind !== 'news'), b => b.title, b => [b.author, b.series].filter(Boolean).join(' '), no, b => ({ state: b.read_status, author: b.author }))
    add('game', store.rows('games').filter(g => g.play_status !== 'hidden'), g => g.title, g => g.release_year, no, g => ({ state: g.play_status, year: g.release_year, library: g.library, system: store.rows('game_platforms').find(p => p.game_id === g.id)?.system }))
    add('recipe', store.rows('recipes').filter(r => !r.is_temp), r => r.title, none, no, r => ({ category: r.category, kcal: r.calories && Math.round(r.calories) }))
    add('food', store.rows('recipe_ingredient_library'), f => f.name, none, no, f => ({ unit: f.unit, kcal: f.calories && Math.round(f.calories) }))
    add('shop', store.rows('shop_items').filter(i => i.list !== 'quick' || i.status === 'wishlist'), i => i.title, none, i => !!i.disposal || ['dropped', 'fulfilled'].includes(i.status),
      i => ({ state: i.status, list: i.list, kept: i.kept, disposal: i.disposal, category: by('shop_categories', i.category_id)?.name }))
    add('project', store.rows('projects'), p => p.name, none, p => ['completed', 'archived'].includes(p.status), p => ({ state: p.status, area: p.area }))
    add('wish', store.rows('wish_items'), w => w.title, w => [w.city, w.country].filter(Boolean).join(' '), w => ['done', 'dropped'].includes(w.status), w => ({ state: w.status, city: w.city, country: w.country, period: w.period_label, from: w.period_start, to: w.period_end }))
    add('date', store.rows('important_dates'), d => d.name, none, no, d => ({ type: d.kind, month: d.month, day: d.day, year: d.year ?? undefined }))
    add('goal', store.rows('goals').filter(g => g.kind === 'own'), g => g.title, none, g => g.year < Number(osloDay(new Date()).slice(0, 4)), g => ({ year: g.year, tally: g.tally, target: Number(g.target) }))
    add('diary', store.rows('diary_entries'), none, d => d.body, no, d => ({ day: d.day, cut: cut(d.body) }))
    return out.sort((a, b) => a.best - b.best).flatMap(g => g.rows)
  },

  // 155: Settings' "Convert old items" preview — nothing old to convert.
  app_convert_preview: () => ({ futureStandaloneBlocks: 0, pastStandaloneBlocks: 0, plans: 0, tasksWithSlots: 0, autoClearedEpisodes: 0, examples: [] }),

  // 194: the ledger summed per Oslo day, job, mode and model, as ai_usage answers (failed = any outcome but ok).
  ai_usage: (a, store) => {
    const from = Date.parse(a.p_from), to = Date.parse(a.p_to)
    if (!(to > from) || to - from > 400 * DAY_MS) throw new Error('ai_usage: the range must be more than nothing and at most 400 days')
    const groups = new Map()
    for (const c of store.rows('ai_calls')) {
      const t = Date.parse(c.created_at)
      if (!(t >= from && t < to)) continue
      const day = osloDay(new Date(t))
      const key = [day, c.job, c.mode, c.model].join('|')
      const g = groups.get(key) ?? { day, job: c.job, mode: c.mode, model: c.model, calls: 0, failed: 0, input_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 0, thinking_tokens: 0, cost_usd: 0, duration_sum: 0, max_duration_ms: 0, timed_calls: 0, held_calls: 0, held_cost_usd: 0 }
      g.calls += 1
      if (c.outcome !== 'ok') g.failed += 1
      g.input_tokens += c.input_tokens
      g.cache_read_tokens += c.cache_read_tokens
      g.cache_write_tokens += c.cache_write_5m_tokens + c.cache_write_1h_tokens
      g.output_tokens += c.output_tokens
      g.thinking_tokens += c.thinking_tokens
      g.cost_usd = Math.round((g.cost_usd + Number(c.cost_usd)) * 1e6) / 1e6
      // 195: the time of calls that really ran, and the calls held at their worst case (a cost with no token behind it).
      if (['ok', 'refused', 'cut_off', 'invalid', 'error'].includes(c.outcome) && c.duration_ms > 0) {
        g.timed_calls += 1; g.duration_sum += c.duration_ms; g.max_duration_ms = Math.max(g.max_duration_ms, c.duration_ms)
      }
      const noTokens = c.input_tokens + c.cache_read_tokens + c.cache_write_5m_tokens + c.cache_write_1h_tokens + c.output_tokens === 0
      if (['error', 'pending'].includes(c.outcome) && Number(c.cost_usd) > 0 && noTokens) {
        g.held_calls += 1; g.held_cost_usd = Math.round((g.held_cost_usd + Number(c.cost_usd)) * 1e6) / 1e6
      }
      groups.set(key, g)
    }
    return [...groups.values()].map(({ duration_sum, ...g }) => ({ ...g, avg_duration_ms: g.timed_calls ? Math.round(duration_sum / g.timed_calls) : 0 })).sort((x, y) => x.day.localeCompare(y.day))
  },

  // 212: the bell's read — the owner's notices newest first, with the thing's name (and a film's TMDB id); 214: only
  // `p_kinds` when given (Shop → Needs a look); 217: `p_archived` (the Archive tab: read ones), a film's or show's media
  // type and its poster path (the same pattern as the database's), a rollback's job from its dedupe key.
  notification_feed: (a, store) => {
    const before = a.p_before ? Date.parse(a.p_before) : Infinity
    const limit = Math.min(Math.max(Number(a.p_limit) || 30, 1), 200)
    const find = (t, id) => store.rows(t).find(r => r.id === id)
    const TABLE = { shop_item: 'shop_items', media_follow_event: 'media_follow_events', media_release_reminder: 'media_release_reminders', media_title_event: 'media_title_events', supplement_schedule: 'supplement_schedules', wish_item: 'wish_items' }
    const wishName = w => w && (String(w.period_label || '').replace(/^[^\p{L}\p{N}]+/u, '').trim() || `A new period (${w.period_start})`)
    const subject = n => n.kind === 'ai_rolled_back' ? ((n.dedupe_key || '').split(':')[1] || '').replace(/_/g, ' ') || null
      : n.kind === 'wish_period_start' ? wishName(find('wish_items', n.link_id)) ?? null
      // 254: a subscription's and an important date's name.
      : n.kind === 'subscription_renews' ? (s => (s ? s.name || s.service : null))(find('service_subscriptions', n.link_id))
      : n.kind === 'important_date' ? find('important_dates', n.link_id)?.name ?? null
      : TABLE[n.link_kind] ? find(TABLE[n.link_kind], n.link_id)?.title ?? null : null
    // 217's extra: a dose's time (from the dedupe key) and amount, a wish period's count.
    const extra = n => {
      if (n.kind === 'supplement_due') {
        const hhmm = (n.dedupe_key || '').split(':')[3] || ''
        const s = find('supplement_schedules', n.link_id)
        return [/^\d{4}$/.test(hhmm) ? `${hhmm.slice(0, 2)}:${hhmm.slice(2)}` : null, s ? `${s.dose_amount} ${s.dose_unit}` : null].filter(Boolean).join(' · ') || null
      }
      if (n.kind === 'wish_period_start') {
        const f = find('wish_items', n.link_id)
        const c = f ? store.rows('wish_items').filter(w => w.period_start === f.period_start && w.period_label === f.period_label && ['idea', 'planned'].includes(w.status)).length : 0
        return c ? `${c} ${c === 1 ? 'thing' : 'things'} on your list` : null
      }
      // 218: a season's number, a streaming service's name.
      if (n.kind === 'season_announced' || n.kind === 'season_premiere') return (e => e && e.season != null ? `Season ${e.season}` : null)(find('media_title_events', n.link_id))
      if (n.kind === 'streaming_arrival') return find('media_title_events', n.link_id)?.provider ?? null
      // 242: a digital release's moment, a fixed code.
      if (n.kind === 'digital_release') return (e => (e ? (e.ahead ? 'ahead' : 'out') : null))(find('media_title_events', n.link_id))
      // 254: what renews, which right ends, an important date's kind and years.
      if (n.kind === 'subscription_renews') return (s => (s ? [s.plan, s.price ? `${s.price} ${s.currency}` : null].filter(Boolean).join(' · ') || null : null))(find('service_subscriptions', n.link_id))
      if (n.kind === 'warranty_ends') return (n.dedupe_key || '').split(':')[3] || null
      if (n.kind === 'important_date') return (d => (d ? `${d.kind}${d.year && Number(n.due_on.slice(0, 4)) > d.year ? `:${Number(n.due_on.slice(0, 4)) - d.year}` : ''}` : null))(find('important_dates', n.link_id))
      if (n.kind === 'morning_summary' || n.kind === 'weekly_digest') return store.rows('notification_deliveries').find(d => d.notice_id === n.id)?.lines?.[0] ?? null
      return null
    }
    const media = n => n.link_kind === 'media_follow_event' ? (r => r && { tmdb: r.tmdb_id, type: 'movie', poster: r.poster_path })(find('media_follow_events', n.link_id))
      : n.link_kind === 'media_release_reminder' ? (r => r && { tmdb: r.tmdb_id, type: r.media_type, poster: r.poster_path })(find('media_release_reminders', n.link_id))
      : n.link_kind === 'media_title_event' ? (r => r && { tmdb: r.tmdb_id, type: r.media_type, poster: r.poster_path })(find('media_title_events', n.link_id)) : null
    const POSTER = /^\/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$/
    return store.rows('notifications')
      .filter(n => (a.p_before_id ? (Date.parse(n.created_at) < before || (Date.parse(n.created_at) === before && n.id < a.p_before_id)) : Date.parse(n.created_at) < before)
        && (!a.p_unread_only || !n.read_at) && (!a.p_archived || !!n.read_at) && (!Array.isArray(a.p_kinds) || a.p_kinds.includes(n.kind))
        && (!Array.isArray(a.p_ids) || a.p_ids.includes(n.id)))
      .sort((x, y) => y.created_at.localeCompare(x.created_at) || y.id.localeCompare(x.id)).slice(0, limit)
      .map(n => {
        const m = media(n)
        return {
          id: n.id, kind: n.kind, link_kind: n.link_kind, link_id: n.link_id, service: n.service, due_on: n.due_on, created_at: n.created_at,
          read_at: n.read_at, acted_at: n.acted_at, subject: subject(n),
          subject_tmdb: m?.tmdb ?? null, subject_media: m?.type ?? null, subject_poster: m?.poster && POSTER.test(m.poster) ? m.poster : null,
          subject_extra: extra(n),
        }
      })
  },

  // 180: the owner's own task labels, most used first.
  app_task_labels: (args, store) => {
    const uses = new Map()
    for (const t of store.rows('tasks')) for (const l of t.labels || []) uses.set(l, (uses.get(l) || 0) + 1)
    return [...uses].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, n]) => ({ label, uses: n }))
  },

  // 223: the account's push devices. A made-up row carries its kind and name itself (the database reads them from the
  // user agent); the list never answers an address or keys. Removal and its Undo flip removed_at, as the database does.
  push_devices: (a, store) => store.rows('push_subscriptions')
    .filter(r => !r.removed_at)
    .map(r => ({
      id: r.id, device_kind: r.device_kind ?? 'desktop', device_name: r.device_name ?? 'Unknown device',
      created_at: r.created_at, last_seen_at: r.last_seen_at ?? r.created_at,
      this_device: !!a.p_device_id && r.device_id === a.p_device_id, signed_in: r.signed_in !== false,
    }))
    .sort((x, y) => Number(y.this_device) - Number(x.this_device) || y.last_seen_at.localeCompare(x.last_seen_at)),
  push_devices_remove: (a, store) => {
    const ids = new Set(a.p_ids || [])
    const out = []
    for (const r of store.rows('push_subscriptions')) if (ids.has(r.id) && !r.removed_at) { r.removed_at = new Date().toISOString(); out.push(r.id) }
    return out
  },
  push_devices_restore: (a, store) => {
    const ids = new Set(a.p_ids || [])
    let n = 0
    for (const r of store.rows('push_subscriptions')) if (ids.has(r.id) && r.removed_at) { r.removed_at = null; n++ }
    return n
  },
  // 248: when each watched connection last worked. A test plays its own rows (`tables: { connections_status: [...] }`);
  // by default the seed's Kobo and a daily check that ran this morning.
  connections_status: (a, store) => store.tables.connections_status ?? [
    ...store.rows('kobo_feed_state').filter(k => k.last_sync_at).map(k => ({ connection: 'kobo', last_worked_at: k.last_sync_at, silent_days: 30, stopped: Date.now() - Date.parse(k.last_sync_at) > 30 * DAY_MS })),
    { connection: 'daily_check', last_worked_at: new Date(Date.now() - 6 * 36e5).toISOString(), silent_days: 2, stopped: false },
  ],
  push_subscription_save: () => 'saved',
  push_subscription_forget: () => 0,
  // 223's rule for this device's kind (the database's push_device_kind): a computer shows "mobile devices only".
  push_device_kind: a => (/iPhone|iPod|iPad|Android/.test(a.p_user_agent || '') || (/Macintosh/.test(a.p_user_agent || '') && a.p_touch) ? 'mobile' : 'desktop'),

  // 246: merge two copies of a game and take it back, as the database does — the kept row by the app's own rules
  // (tgMergeModel, the same ones merge_games applies), the journal row the Duplicates list reads, and the undo's
  // refusals a test can reach here (the kept game changed since, deleted, undone before, an unknown id).
  merge_games: (a, store) => {
    const games = store.rows('games'), platforms = store.rows('game_platforms')
    const keep = games.find(g => g.id === a.keep_id), drop = games.find(g => g.id === a.drop_id)
    if (!keep || !drop) throw new Error(`merge_games: the ${keep ? 'other' : 'kept'} game was not found`)
    const before = { ...keep }
    const moved = platforms.filter(p => p.game_id === drop.id).map(p => ({ id: p.id, primary_before: p.is_primary_variant }))
    const keepPrimary = platforms.some(p => p.game_id === keep.id && p.is_primary_variant)
    Object.assign(keep, mergeFields()({ ...keep, platforms: [] }, { ...drop, platforms: [] }), { updated_at: new Date().toISOString() })
    for (const p of platforms) if (p.game_id === drop.id) { p.game_id = keep.id; if (keepPrimary) p.is_primary_variant = false }
    store.tables.games = games.filter(g => g.id !== drop.id)
    const changed = Object.keys(keep).filter(k => k !== 'updated_at' && JSON.stringify(keep[k] ?? null) !== JSON.stringify(before[k] ?? null))
    const row = {
      id: randomUUID(), user_id: store.ownerId, run_id: a.run_id ?? null, kept_id: keep.id, removed_id: drop.id, removed_title: drop.title,
      created_at: new Date().toISOString(), undone_at: null,
    }
    ;(store.tables.game_merge_journal ??= []).push(row)
    MERGE_SNAPSHOTS.set(row.id, { removed: { ...drop }, moved, before: Object.fromEntries(changed.map(k => [k, before[k]])), after: Object.fromEntries(changed.map(k => [k, keep[k]])) })
    return { kept: keep.id, removed: drop.id, moved_platforms: moved.length, took_screenscraper: !before.ss_jeu_id && !!drop.ss_jeu_id, moved_scrape_record: false, took_igdb: before.igdb_id == null && drop.igdb_id != null, journal_id: row.id }
  },
  undo_game_merge: (a, store) => {
    const row = store.rows('game_merge_journal').find(r => r.id === a.p_journal)
    const snap = MERGE_SNAPSHOTS.get(a.p_journal)
    if (!row) return { status: 'refused', reason: 'gone' }
    const who = { kept: row.kept_id, removed: row.removed_id }
    if (row.undone_at || !snap) return { status: 'refused', reason: 'already_undone', ...who }
    const keep = store.rows('games').find(g => g.id === row.kept_id)
    if (!keep) return { status: 'refused', reason: 'kept_gone', ...who }
    const fields = Object.keys(snap.after).filter(k => k !== 'synced_at' && JSON.stringify(keep[k] ?? null) !== JSON.stringify(snap.after[k] ?? null)).sort()
    if (fields.length) return { status: 'refused', reason: 'kept_changed', fields, ...who }
    Object.assign(keep, snap.before)
    store.tables.games.push(snap.removed)
    for (const p of store.rows('game_platforms')) {
      const was = snap.moved.find(m => m.id === p.id)
      if (was) { p.game_id = row.removed_id; p.is_primary_variant = was.primary_before }
    }
    row.undone_at = new Date().toISOString()
    MERGE_SNAPSHOTS.delete(row.id)
    return { status: 'restored', ...who, moved_platforms: snap.moved.length, relinked_tasks: 0 }
  },
}

// The journal's snapshots stay server-side, as in the database (the browser never reads them).
const MERGE_SNAPSHOTS = new Map()
// The app's own merge rules, read from the TypeScript source once (types stripped; its one import is a pure file beside it).
let mergeFieldsFn = null
function mergeFields() {
  if (!mergeFieldsFn) {
    const dir = require('node:path').join(__dirname, '../../src/features/games/test-game')
    const load = name => {
      const { code } = require('sucrase').transform(require('node:fs').readFileSync(require('node:path').join(dir, `${name}.ts`), 'utf8'), { transforms: ['typescript', 'imports'] })
      const mod = { exports: {} }
      new Function('module', 'exports', 'require', code)(mod, mod.exports, id => (id.startsWith('./') ? load(id.slice(2)) : require(id)))
      return mod.exports
    }
    mergeFieldsFn = load('tgMergeModel').mergeFields
  }
  return mergeFieldsFn
}

module.exports = { RPCS }
