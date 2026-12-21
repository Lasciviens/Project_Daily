# iPhone calendars in the app — the plan (Phase 4, 07.12.2026)

Phase 4 of `calendar-plan.md`: every event of the iPhone calendars the owner picks comes into the app as an item that
can be edited, and an edit goes back to the iPhone. This file is the contract the parts are built against. It was
rebuilt on 07.12.2026 from the code already merged on the branch (migrations 220 and 221, `icloudImportRules.ts`,
`sync-icloud-shared.mjs`) after a container restart deleted the first copy. Where this file and the code disagree, the
code is checked first and then this file is corrected. Neither is changed quietly.

**Parts:**
- **P1** is migration 220 (the data). Built.
- **P2** is `icloudImportRules.ts` (the pure rules). Built.
- **P3** is the `icloud-calendar` edge function. Built.
- **P4** is migration 221 (the notices) and the notice row. Built.
- **P5** is the Settings card and the series sheet. Built (§7 "As built").
- **P6** is the item screen and the lists. Built (§8 "As built").

## The owner's words (07.12.2026)

- "what i want is take everything from apple calendar, it should be editible. Is it not possible?"
- On repeats: "Leave that to me. If app detects a new repeating thing it should ask me first. comes to notifications. I
  accept or decline."
- His answers to the twelve questions: "1- go back for 6 months. 2- 1 year 3- yes. if deleted we still have/should have
  the log so its fine. 4- yes as suggested 5- yes as suggested 6- yes as suggested 7- agree 8- its just filtering, does
  not should not remove or do something the original event 9- why not import whats the issue? 10- bring them as well
  with different category or something that can be filtered. 11- why read only? bring them. 12- yes"

## Decisions

| | Decision |
|---|---|
| D1 | The first import goes 6 months back. An event already past when it is imported arrives closed as done (`completed_at` = the event's end), never overdue or missed. "Past" is the event's end instant against now, never its day (§1, "D1 exactly"). After the import, D5 applies. |
| D2 | It reaches 1 year ahead. The window moves every day. |
| D3 | The newer change wins, field by field: the app's change time (`icloud_outbox.changed_at`) against iCloud's `LAST-MODIFIED`. A stamp in the future counts as now. A delete on either side beats an edit. Every delete on either side is logged in Activity with its title and day (the audit trigger on `tasks` and `time_blocks`). |
| D4 | Events the owner made by hand inside the "Lasci · …" calendars come in like a picked calendar, with that area's category. The app's own files (UID `lasci-…@lasciviens.github.io`) stay with the 2c read-back and are never imported (P2 `isAppOwnUid` → skip `app-own`; 220 `apply_icloud_import` → `own`). |
| D5 | An imported event is a task plus a slot that can be ticked. If its last day passes after the import and it is still unticked, it closes as missed (156's rule; 220 `icloud_import_day_rules`). |
| D6 | The category is chosen per calendar in the picker. The default is Other. Changing the category on one item stays in the app. |
| D7 | A tick stays in the app. It never changes the iPhone event. The same goes for labels and priority. |
| D8 | Unticking a calendar only hides its items and pauses its sync. Nothing is deleted or changed, in the app or on the iPhone. Ticking it again shows them again and resumes from the stored token. |
| D9 | Events over several days come in (`time_blocks.end_date`). An all-day span keeps its last day. A timed event past midnight keeps its end day and time. Lists show such an item on every day it covers. A write-back keeps DTEND as edited. |
| D10 | Shared calendars are offered. Each gets its own category and a "Shared" mark to filter by: the Day plan and the month have one dropdown — All iPhone calendars · Mine (not shared) · Shared only · each calendar · No iPhone events — a view rule like D8's `hidden`, remembered on the device (§8). A read-only calendar (a share or not) comes in read-only (guard IT021: its iPhone fields and its delete; the app's own fields still change). A writable share is editable, and the item says that the person who shared it sees the change (a line on the item screen, not a question at each save). |
| D11 | Events with invitees are editable. Every change or delete first asks: "This event has N invitees. iCloud will send them an update in your name. Send?" Only Yes sets that change's confirmation (`icloud_outbox.invitees_ok_at = requested_at`, through `app_icloud_import_confirm`). The server refuses to write an invited event without it and never writes one on its own. |
| D12 | A new item made in the app still goes to its area's "Lasci · …" calendar. |

## §1 The data (migration 220, P1)

Four tables only the server can reach. Each has REVOKE ALL from anon and authenticated, row level security with no
browser policy, and the owner lock. None is audited (the audit log is readable by the browser, and these tables hold
addresses). The browser and the assistant never see an href, a UID, an ETag or a token.

**`icloud_import_calendars`:** the calendars of the account's iCloud home.
- Keys and address: `id`, `user_id`, `href` (unique per user).
- What the owner sees and picks: `name`, `color` (`#RRGGBB`), `category` (`daily|training|media|games|work|projects|football|other`, default `other`), `picked`, `shared`, `read_only` (any calendar the account can't write — a share or not; guardian review, 07.12.2026), `shared_by`.
- The read's progress: `sync_token`, `first_token`, `window_to`, `last_read_at`, `skipped` (jsonb: skip reason → count), `held_removals`, `last_error` (no URL, no `icloud.com`, no `.ics`).
- The guard trigger allows an href only if it is exactly the stored calendar home (`icloud_credentials.calendar_home_url`) plus one plain segment plus `/`. It compares the whole value it built, never a prefix. It cleans the name and `shared_by` (control and bidi characters out, at most 100 characters), sets the colour to upper case, and refuses an 11th picked calendar (22023, "At most 10 iPhone calendars come into the app").
- `sync_token`: written only when the first import has read every slice. Null means the first import is not done (221 makes one notice per calendar while it is null).
- `first_token`: taken before the first slice, then moved to `sync_token` at the end, then set back to null.
- `window_to`: the first day not read yet ahead (exclusive). During the first import it is the progress through the slices. After that it is moved daily to today + 365.
- `held_removals`: the count of iPhone removals being held (see §2), else null.

**`icloud_import_events`:** one row per iCloud object that became an item.
- Columns: `calendar_id`, `href`, `uid`, `etag`, `entity` (`slot` = a one-off, `plan` = an accepted series), `entity_id`, `task_id` (slot only), `invitees`, `invited` (= invitees > 0), `last_modified`, `state` (`linked|deleted|released`), `deleted_at`, `deleted_by` (`iphone|app`), `last_ics` (≤ 256 KB, kept 30 days after a delete for Undo), `refresh`.
- At most one linked row per href, and per calendar and UID.
- Guard: href = its calendar's href + one `.ics` file name.
- `released`: the item stays in the app and no longer follows the event (a past event deleted on the iPhone, or a repeat whose rule the app can no longer follow).

**`icloud_import_days`:** a day of an accepted series that the iPhone overrides (RECURRENCE-ID), and the slot the app split off for it. Columns: `event_id`, `recurrence_id` (date), `slot_id`.

**`icloud_import_series`:** each repeating object that has been seen.
- Columns: `calendar_id`, `uid`, `href`, `summary` (cleaned, ≤ 200), `rule` (jsonb), `unsupported` (a code), `state` (`asked|accepted|declined|unsupported`), `plan_id`.
- `rule` and `unsupported` are exclusive: exactly one of them is set.
- `rule` is P2's `ImportRule`: the schedule_blocks repeat columns `{repeat_kind, days_of_week, repeat_interval, repeat_unit, effective_from, repeat_until, repeat_count}`. A null value reads as a key left out. It is checked by `icloud_import_rule_ok`.
  - weekly: one or more weekdays.
  - monthly: no weekday, a day ≤ 28.
  - interval: 2–99 days, weeks (with weekdays) or months (day ≤ 28).
  - Until or count, never both. A count is 1–999.
- `unsupported`: a key of P2's `IMPORT_UNSUPPORTED`, or `several-days` (a series whose day lasts more than a day), or `other`.

**Columns added to existing tables:**
- `time_blocks.end_date`: D9. The span is only for `source_type = 'calendar'`, ≤ 366 days. `time_block_span` keeps a timed item's last day.
- On `icloud_outbox`:
  - `import_fields text[]`: what the app changed on an imported item. Any of `title, time, notes, place, alerts, url, show_as, travel, zone, except, delete, restore`. Such a row always has `area` null.
  - `invitees_ok_at`: D11.
  - `held_at` and `held_released`: the 20-an-hour delete guard.

**The queue triggers** (193's and 175's bodies, plus one line each):
- An imported item's change is queued with its fields. It is never queued as an area copy, and never while `app.icloud_readback = 'on'`.
- A delete queues `delete`.
- Undo of a delete queues `restore` while `last_ics` is kept. Undo is recognised only through `app_restore_rows` or `app_undo_steps`, read from the call stack.
- A tick, a category or labels queue nothing (D7).

**D1 exactly** (owner-critic, 07.12.2026; 220 `icloud_import_make_item`, and P2's `arrivesDone` must say the same):
- The event's end instant:
  - timed: its start (`date` + `time`) in its own `timeZone`, plus `minutes`;
  - all-day: the midnight after its last day (`endDate`, else `date`) in Europe/Oslo.
- It arrives done when that end is at or before now (`end <= now()`); otherwise it arrives open. The day is never the
  test: an hour that ended this morning arrives done, not open until the day rules close it as missed.
- `completed_at`: a timed event's end; an all-day event's end minus 1 second (the last second of its last Oslo day,
  so "closed on a day", which reads `tasks.completed_at`, counts that day).
- P2's mirror (`icloudImportRules.ts` `arrivesDone(t, now)`, and the function's generated copy) says the same since
  08.12.2026: `done = end <= now`, `completedAt` = the end (all-day: minus 1 second); `verify-icloud-import` checks an
  hour that ended this morning, an event past midnight, the exact end and an event in another zone.

**The guards** (for every writer; they stand aside under `app.icloud_readback`):

| Code | Refuses |
|---|---|
| IT021 | Any change or delete of an event in a read-only calendar, shared or not. Its words: "This calendar is read-only: change it on the iPhone" |
| IT022 | Changing an accepted series' time, zone or rule in the app ("all days" time edits are refused for now) |
| IT023 | An imported item becoming a Google Task |
| IT024 | Deleting a one-off's slot while its task stays (delete the item instead) |

**RPCs:**

| Function | Caller | What it does |
|---|---|---|
| `apply_icloud_import(p_user, p_event, p_change jsonb, p_etag) → jsonb` | service role only | One change read from iCloud (shapes in §2 and §3). Scoped to the account and its calendar. Rechecks every value (`icloud_import_fields`). Sets `app.icloud_readback`, so nothing is queued back. |
| `app_icloud_import_marks()` | browser | One row per linked item — and per deleted one whose Undo (`restore`) waits to be put back: `entity text, entity_id uuid, task_id uuid, calendar_name text, calendar_color text, read_only boolean, calendar_id uuid, shared boolean, hidden boolean` (= calendar not picked, D8), `invitees integer`, `confirm_needed boolean`, `waiting_entity text` (`slot` \| `plan`), `waiting_id uuid`, `waiting_requested_at timestamptz`. No address. The three `waiting_*` name the queue row waiting for the Send when `confirm_needed` is true (else null): for a series that may be one of its day slots, not the plan; when several wait, the oldest (`requested_at`), and the next shows once it is answered. An Undo of an invited event waiting to be put back shows here too (`confirm_needed`, its `restore` row), so the item screen can ask at Undo time. |
| `app_icloud_import_confirm(p_entity text 'slot'\|'plan', p_id uuid, p_send boolean, p_seen timestamptz) → text` | browser | D11, also for an Undo waiting to be put back. The caller passes the mark's `waiting_entity`, `waiting_id` and `waiting_requested_at` (as `p_seen`). `p_seen` is required: a null is refused with 22023 (guardian review, 08.12.2026 — no call answers for whatever waits now). When `p_seen` is no longer the row's `requested_at` (a newer change merged in since it was shown), it answers `changed` and sets nothing: the UI shows the marks again and asks again. Otherwise it answers `confirmed` (`invitees_ok_at = requested_at`, `next_try_at = now()`: the next drain sends it), `dropped` (an edit is dropped and `refresh` is set, so the iPhone's version comes back on the next read; an Undo not sent leaves the item in the app only — the event row is `released`), `not_needed` or `nothing`. |
| `icloud_import_delete_room(p_user) → int` | service role | How many deletes the app may still send now: the least of 20 minus app deletes in the last hour and 60 minus app deletes since Oslo's midnight (guardian review, 07.12.2026). |
| `icloud_import_release_held(p_user, p_send) → int` | service role | The app's held deletes. Send sets `held_released` (sent past the 20). Keep drops the rows and sets `refresh` (the items come back on the next read). |
| `icloud_import_day_rules(p_user, p_today)` | browser and service role | D5. Scoped to `auth.uid()` when called from the browser. Also clears `last_ics` 30 days after a delete. Runs from `repeat_days_run` (hourly) and `app_repeat_days_today`. |
| `icloud_import_rule_ok(jsonb)` | browser and service role | The rule check. Pure. |

**The 5-minute timer** (`lascis-icloud-calendar`): 176's condition, or a picked import calendar of a connected account.

## §2 Read-in (P3: `importAccount`)

Read-in runs inside the existing drain lease. In `drainAccount` the order is:

1. `readBackAccount`: the 2c read-back of the app's own events.
2. `importAccount`: this part. It has its own budget of about 30 s (`IMPORT_BUDGET_MS`).
3. The queue sends.

`importAccount` runs on every drain with `look: true` (the timer, the app opening). A save's drain runs it only for calendars last read more than 60 s ago. It goes through the account's picked calendars, at most 10.

**First import** (when `sync_token` is null):
1. Take the token first (`syncToken()`) and store it in `first_token`, so nothing that changes during the import is missed.
2. Then read with `calendar-query` (`importCalendarQuery(from, to)`), without expand, one slice at a time from `importSlices(importWindow(today))`. A series stays one object.
3. After each finished slice, store `window_to` = the slice's end. A run that runs out of budget goes on from `window_to` next time.
4. Caps: 2,000 objects per calendar on the first import, and 256 KB and 200 VEVENTs per object (P2 skips anything larger and counts it).
5. When the last slice is done, set `sync_token = first_token`, set `first_token` to null, and set `window_to` = today + 365.

**Incremental read** (when `sync_token` is set):
- Use `sync-collection` with the token, ≤ 120 changed objects per run, then `calendar-multiget` in groups of 40. This is the same as `readBackArea`.
- A token error (403/409/410/412) starts the first-import path again over the window. A token error never infers a deletion.
- The token moves only when every change in the answer was handled.
- The daily window move: when `window_to` < today + 365, run `calendar-query` for `[window_to, today + 365)`, then store `window_to`.

**Each object read** → `readImportObject(ics, now)`:
- A skip: counted in `skipped` by its `IMPORT_SKIPS` key, and not stored.
- A new object is imported only if it touches `[today − 6 months, today + 365]`.
- A **one-off** → `apply_icloud_import(user, eventId | null, change, etag)`. Set `op` to `upsert`, with these fields:

  | Field | Value |
  |---|---|
  | `calendarId` | the calendar row's id |
  | `href` | the resolved URL, as `importObjectUrl` gives it |
  | `uid` | |
  | `title`, `notes` | |
  | `allDay` | |
  | `date` | |
  | `time` | the master's `startTime` |
  | `minutes` | |
  | `endDate` | all-day only |
  | `timeZone` | |
  | `showAs` | |
  | `place` | |
  | `url` | |
  | `alerts` | omitted when null: the iPhone's alerts are kept |
  | `travel` | a number → that number; `'none'` → 0; `'auto'` or null → omitted (the app reads null as automatic) |
  | `invitees` | |
  | `lastModified` | |
  | `ics` | the raw object, kept as `last_ics` |

  `eventId` is the linked row for this calendar and UID, else null. The answers are listed in 220's comment above `apply_icloud_import`:

  | Answer | Meaning |
  |---|---|
  | `new` | a new item was made |
  | `changed` / `same` | the item was updated, or nothing was different |
  | `recreated` | the item was gone without a pending delete, so it was made again |
  | `pending_delete` | the app deleted it and the delete waits: a delete beats an edit |
  | `own` | the app's own event (D4) |
  | `not_picked` | the calendar is not picked |
  | `ignored` + `why` | the change didn't pass the database's checks |
- A **series** → `op: 'series'` with `{calendarId, href, uid, summary: master.title, rule | unsupported}`. The rule is exactly `mapImportRrule`'s `ImportRule`; `unsupported` is its key. Never an item by itself (§3).
- An **accepted series changed** → `op: 'plan'`, with the master's fields as for `upsert`, plus:
  - `rule` (null when it is no longer supported, with `unsupported`);
  - `exdates` = `importExceptions(...).exceptDays`;
  - `days` = each moved day as `{recurrenceId, date, time, minutes, allDay, title, cancelled}`.

  An answer of `released` with `why: 'rule_unsupported'` → call `notify_icloud_import_changed(user, 'rule_unsupported', calendarId, seriesId)`. The repeat is kept as it was.
- **A move between calendars:** the same UID turns up new in another picked calendar while it is linked in this one → `op: 'move'` `{calendarId, href}` on that row, then `upsert`. Within a run, all calendars' changes are collected first, and moves and new objects are applied before removals.
- **A removal** (404 in sync-collection) of a linked href → `op: 'deleted'`. A future item is deleted, and Activity logs it. A past item is `released`.
- **More than 20 linked removals from one calendar in one run:**
  - None of them is applied, and the token stays.
  - `held_removals` = the count.
  - `notify_icloud_held(user, calendarId, count)`.
  - The owner answers through `heldRelease` (§5).
- **A picked calendar gone from the home** (not in the home's PROPFIND):
  - set `picked = false` and `last_error = 'Gone from the iPhone'`;
  - its items stay and are hidden (D8);
  - call `notify_icloud_import_changed(user, 'calendar_gone', calendarId, null)`.
- Events with `refresh = true` (after Don't send, or Keep) are read again with multiget every run until an `upsert` or `plan` clears the flag.
- The "Lasci · …" area calendars (D4) are read by this same path. Objects with a `lasci-` UID are skipped, and the read-back keeps handling them.
- **A whole run that fails** before any calendar is read (the home's listing, the picked calendars' read, a fault in
  the app's code, Apple refusing the app-specific password, iCloud asking the app to wait) is never silent (owner,
  12.12.2026: "the apple calendar is not syncing"): before, it went only into the drain's answer, which the timer
  reduces to counts and the browser ignores. It is kept **per account**, in `icloud_credentials.import_run_problem`
  (migration 228): `importRunFailedText` — "Last read failed DD.MM.YYYY HH:MM — why" on Oslo's clock, the reason the
  app's own text (`importRunReason`: the password and the wait in the import's own words, else `importProblemText`:
  never an address; 228's check refuses an address, a control or bidi character, more than 500). `importList` answers
  it once as `runProblem` while a calendar is picked (not as each calendar's `problem`); the card shows it as one line
  above the list. The next run that gets as far as the calendars (or finds none picked) clears it. **Before 228** (a
  review, 14.12.2026) the line was written over every picked calendar's `last_error` that was empty or already a run's
  line — so a run where every picked calendar had its own problem said nothing, and a refused password or iCloud's
  "wait" reached only the Subscriptions card; that write also built a PostgREST filter from unquoted text. Old calendar
  lines are still read (when the account has none) and cleared by the next run (`verify-icloud-import-function`).

## §3 Repeating events

These are the owner's rule: "ask me first". A series never becomes items on its own.

**Asking:**
1. `op: 'series'` inserts an `icloud_import_series` row: `asked` when the rule maps, `unsupported` when it doesn't.
2. On a conflict the row's state is kept if it is `declined` or `accepted`. The answer is `new` or `known`.
3. **221's trigger makes the notice. P3 calls no producer for it.**
   - While the calendar has no `sync_token` (its first import), there is one `icloud_series_new` notice for the calendar. Its count is read live, and it is linked as `icloud_import_calendar`.
   - After that, one notice per series (`icloud_import_series`), at most 10 per account and Oslo day. Past 10, one notice per calendar and day.
   - A calendar's notice (the first import's, or past 10) has no buttons of its own: "Answer here" under it lists that
     calendar's waiting series, each with Accept / Decline (§7 "As built").
   - The notice route is `/settings?tab=calendar&series=<uuid>` (it was `tab=subscriptions` until the list moved to
     Settings → Calendar on 11.12.2026, §7; Settings opens such an older address on Calendar, `series=` kept), and P5
     reads `series=`.
   - The extra line is the rule in words (`icloud_import_rule_words`, which mirrors `importRuleInWords`; `verify-notifications` checks that they agree). For an unsupported series it is "The app can’t follow this repeat yet", and the row offers only Decline.

**Answers:** `seriesAnswer` (§5).
- **Accept:**
  1. P3 reads the object fresh: GET at the address `importObjectUrl(series.href, calendar.href)`, compared exactly.
  2. It reads the object with `readImportObject` and `importExceptions(ics, now, today)`.
  3. It calls `apply_icloud_import(user, seriesId, {op: 'answer', answer: 'accept', …master fields, rule, exdates, days, ics, lastModified, invitees}, etag)`.
  4. The database makes one schedule_block from the rule: `google_target 'calendar'`, the calendar's category, no area. It also makes today's day task (156) and applies the exceptions from today on (≤ 31).
  5. A series whose day lasts more than a day → `unsupported` / `several-days`.
- **Decline:** remembered for that calendar and UID. The notice is archived by 221's trigger.
- **Ask again** (`answer: 'ask'`, from Settings): a declined series goes back to `asked` (or `unsupported`). It makes no new notice: Settings lists it.

**After acceptance:**
- The rule, time and zone stay the iPhone's (IT022).
- A changed rule that still maps is followed (`repeat_days_follow_rule`).
- A rule that no longer maps lets go: the event is `released`, the plan stays as it was, the series becomes `unsupported`, and the let-go notice is sent.

**Which rules map** (P2's `mapImportRrule`, the allow-list):
- DAILY: every n days, or on picked weekdays every day.
- WEEKLY: every n weeks on weekdays, with no position.
- MONTHLY: every n months on the start's date, day ≤ 28.
- YEARLY: every 12·n months, the same way.
- Each with COUNT ≤ 999 or UNTIL.
- Anything else is unsupported, with a reason from `IMPORT_UNSUPPORTED`.

## §4 Write-back (P3: `drainImport`)

A queue row with `import_fields` not null goes to `drainImport`. Every other row goes to `drainOne`.

`drainOne` must skip, and drop, any slot or plan that has an `icloud_import_events` row, so an imported item is never copied into a Lasci calendar. `queueAreaMove` must leave such items out too: they have area categories.

**For each row:**
1. **The address.** Read the event row (linked; for a slot that is a day of an accepted series, the series' row through `schedule_block_id` or `icloud_import_days`), its calendar row and the credentials. Build the target with `importEventUrl(event, calendar, home)`. Null means refused: the row waits with a reason. The address never comes from a table the browser or the assistant can write.
2. **Read-only shared calendar** → the row is dropped (the database guards make this unreachable).
3. **D11.** If `event.invitees > 0` and `invitees_ok_at` is not `requested_at`, the row waits with `last_error = 'Waiting for your Send'` and is never auto-written. Right before every write (PUT, DELETE, an override, an EXDATE, a restore) the queue row is read again by its id: a change merged into it since the drain read it (`requested_at` moved on) waits for its own Send (guardian review, 07.12.2026). A confirmed row passes `inviteesConfirmed: event.invitees`. An event with only an ORGANIZER passes `inviteesConfirmed: 0`.
4. **GET the object now** and use its ETag. A 404 counts as the object being gone (the next read applies `deleted`).
5. **By field:**

   | Field | What P3 does |
   |---|---|
   | `title, time, zone, notes, place, travel, alerts, url, show_as` | `patchImportObject(ics, fields, patch, {target, now, inviteesConfirmed})`. The patch is built from the item now. `place` and `travel` always go together. For `time` and `zone`, `time` is the item's whole time (`ImportTimeInput`: all day with `endDate`, or timed with `startTime`, `minutes` and `timeZone`). |
   | a day of an accepted series (`time` or `title`) | `upsertImportOverride(ics, occurrenceDay, …)`, then insert the `icloud_import_days` row. |
   | `except` (a plan) | One `addImportExdate(ics, day, …)` for each new day in `except_dates` from today on that the object doesn't already exclude (check with `importExceptions`). |
   | `delete` | A DELETE with `If-Match`. At most 20 per hour and 60 per Oslo day (`icloud_import_delete_room`). Each sent delete asks for the day's notice (`notify_icloud_import_changed(user, 'app_deletes', null, null)`; 221 keeps one per Oslo day). Beyond that, set `held_at` and call `notify_icloud_held(user, null, heldCount)`, unless `held_released`. On success, set the row to `state 'deleted'`, `deleted_by 'app'`, `deleted_at now()` and keep `last_ics`. |
   | `restore` | A PUT of `last_ics` with `If-None-Match: *`, after `importGuard(last_ics, last_ics, {fields: [], target: {recurrenceDay: null}, inviteesConfirmed})`. On success, set `state 'linked'`, clear `deleted_*` and store the new etag. An invited event waits for a new Send: `put_back` resets `invitees_ok_at`. |

6. **PUT with `If-Match: <etag>`.** A 412 means the event changed on the iPhone: the row waits, and the next read applies the newer side (D3).
7. **After a write:** store `etag` (from the answer, else null so it is read again), `last_ics` = the object written, and `last_modified` = now.

Every patch ends in `importGuard`. A refusal throws `IMPORT_GUARD`, which is in `GUARD_REFUSALS`, so the row shows that text rather than "iCloud error".

## §5 The function's actions (P3 ↔ P5)

All of these are browser callers, so the function checks `auth.getUser` + `isAppUser` first, as it does for every action.
- `needsPassword` covers all five, except `importCategory`.
- Picking is by calendar id, never by URL.
- Bad input → 400 `{error}` in the app's own words. A database refusal (22023, for example the 10-calendar cap) → 400 with its message.

| Action | Request | Answer |
|---|---|---|
| `importList` | `{}` | `{ calendars: ImportCalendar[], series: ImportSeries[], held: { out: number }, max: 10 }`. It reads the home (PROPFIND Depth 1: displayname, calendar-color, resourcetype, supported components = VEVENT, current-user-privilege-set, the sharing props) and upserts rows: new rows are `picked: false`, `category: 'other'`; for existing rows the name, colour, shared, read_only and shared_by are updated. A picked calendar that is gone is handled as in §2. The app's area calendars come with `area` set. |
| `importPick` | `{ calendarId, picked: boolean, category? }` | `{ calendar: ImportCalendar }`. Turning a calendar on asks for a fresh sign-in: `signedInAt` within `FRESH_SIGN_IN_MS`, else 400 with `FRESH_SIGN_IN_TEXT`'s wording for picking. Turning one off needs nothing (D8 only hides). P5 then calls the existing `drain` so the first import starts. |
| `importCategory` | `{ calendarId, category }` | `{ calendar }`. For the items brought in from then on. An item already in the app keeps its category (D6). Refused for an area calendar (its category is the area's). |
| `seriesAnswer` | `{ id: uuid, answer: 'accept' \| 'decline' \| 'ask' }` | `{ result: 'accepted' \| 'declined' \| 'asked' \| 'not_asked' \| 'not_picked' \| 'not_ours' \| 'gone' \| 'ignored', planId?, why? }`. `gone`: the object is not on the iPhone any more, and the series row is deleted (221 archives its notice). |
| `heldRelease` | `{ calendarId: uuid \| null, send: boolean }` | `{ count, deleted: uuid[] }`. `deleted` names the app rows this call deleted — each removed event's slot or plan and its task, only for a real delete (a past event `released` keeps its item); empty for Keep and for the app's own deletes. The held Delete's Undo takes back only these. `send: true` asks for a fresh sign-in. Then: <ul><li>`calendarId` null: the app's own deletes, `icloud_import_release_held(user, send)`.</li><li>A calendar with `send`: re-read its changes from the kept token and apply the held removals.</li><li>A calendar with Keep: set each held removal's event to `released` (the item stays), move the token on, and clear `held_removals`.</li><li>In all cases, finish with `notify_icloud_held_settle(user, calendarId)`.</li></ul> |

```ts
interface ImportCalendar {
  id: string; name: string; color: string | null; category: Category; picked: boolean
  shared: boolean; readOnly: boolean; sharedBy: string | null; area: AreaKey | null
  gone: boolean; firstDone: boolean; items: number; lastReadAt: string | null
  problem: string | null; skipped: Partial<Record<ImportSkip, number>>; heldRemovals: number | null
}
interface ImportSeries {
  id: string; calendarId: string; summary: string
  state: 'asked' | 'accepted' | 'declined' | 'unsupported'
  words: string | null          // importRuleInWords(rule), null when unsupported
  unsupported: string | null    // an IMPORT_UNSUPPORTED key, 'several-days' or 'other'
  rule: ImportRule | null       // P2's ImportRule as stored (icloud_import_series.rule), for the sheet's next days (P5, 07.12.2026)
}
```

**As built (P3, 07.12.2026) — where it differs from or adds to the above:**
- `ImportSeries.rule` (added at P5's request). The calendar row carries no multi-day or other per-calendar count beyond `items`, `skipped` and `heldRemovals`.
- `importPick` and `heldRelease` with `send: true` answer 400 with `IMPORT_PICK_SIGN_IN_TEXT` / `IMPORT_SEND_SIGN_IN_TEXT` without a fresh sign-in. `importCategory` is refused for an area calendar ("An app calendar keeps its area's category"). A calendar's own held removals (Send or Keep) run inside the drain's lease: a drain running answers 400 "Apple Calendar is syncing right now — try again in a minute".
- `seriesAnswer` Accept of a series whose rule changed on the iPhone into one the app can't follow: the row is updated (`op: 'series'`) and the answer is `{ result: 'ignored', why: 'rule_unsupported' }`.
- Undo's restore: P2's `importGuard` refuses an empty field list, so the function checks the object with its own `importRestoreGuard` (the import's parser, one UID that isn't the app's own, D11's count rule exactly as `importGuard` counts it).
- A move between calendars is followed only when the old object's removal is in the same run (all calendars' reports are read first, so the iPhone's delete + new object of one move are). The same UID in two calendars otherwise stays two items. A one-off found by its UID at a new address of the same calendar is moved to it (`op: 'move'`).
- The calendar-gone check runs on `look` drains only (the timer, the app's opening) and on `importList`, and only when the home's answer names the home itself and at least one calendar.
- A save's drain gives the import 8 s (`IMPORT_NAMED_BUDGET_MS`), so the save's own rows go soon; the timer and the app's opening give it 30 s.
- The first import counts a skip only in the slice its event starts in (a series or a long event overlaps many slices), and reads each object once per run.
- Queue rows: a held delete (`held_at`) is never picked by the drain; a row waiting for D11's Send gets `next_try_at` + 7 days (`app_icloud_import_confirm` sets it to now). The D11 check compares `invitees_ok_at` with `requested_at` exactly as stored — the shape `app_icloud_import_confirm(p_entity, p_id, p_send, p_seen)` in 220 writes. A Send that lands while a drain which read the row before it is still running is never parked for those 7 days: 220's `trg_icloud_import_send_due` keeps a row whose Send names its stored change due now (it undoes only that park — a failed try keeps its retry time — and the drain still checks the Send before every write).
- A day of an accepted series takes only its time and title to the iPhone (an override); its other fields stay in the app. A day taken out (`except`) never gets an EXDATE where the app split off that day (142 puts it in `except_dates` too) or where the object already has an override.
- A linked object that later reads as a skip (cancelled, too big…) is left as it is (counted only).

## §6 P2's contract (pure rules → the function)

`src/features/calendar/imports/icloudImportRules.ts` is written and verified once (`scripts/verify-icloud-import.cjs`
against `scripts/golden/icloud-import/`), then copied into the function by `scripts/sync-icloud-shared.mjs`.

**Its exports:**

| Group | Exports |
|---|---|
| Caps | `IMPORT_OBJECT_MAX_BYTES`, `IMPORT_MAX_VEVENTS`, `IMPORT_MAX_LINES`, `IMPORT_LINE_MAX`, `IMPORT_MAX_PARAMS`, `IMPORT_RRULE_MAX`, `IMPORT_TITLE_MAX`, `IMPORT_NOTES_MAX`, `IMPORT_UID_MAX`, `IMPORT_SPAN_MAX_DAYS`, `IMPORT_EXCEPTIONS_MAX`, `IMPORT_BACK_MONTHS`, `IMPORT_AHEAD_DAYS` |
| The guard's refusal | `IMPORT_GUARD` |
| Skip reasons | `IMPORT_SKIPS` / `ImportSkip` |
| Reading | `parseIcsObject`, `icsTextValue`, `importCleanText`, `icsTimeOf`, `importInstant`, `icsDurationMinutes`, `readImportObject`, `importExceptions`, `rruleParts` |
| Repeats | `mapImportRrule`, `IMPORT_UNSUPPORTED` / `ImportUnsupported`, `ImportRule`, `importRuleInWords` |
| The window | `importWindow`, `importSlices`, `importRangeStamp`, `importCalendarQuery`, `arrivesDone` |
| Addresses | `isImportICloudUrl`, `importCalendarUrl`, `importObjectUrl`, `importEventUrl`, `IMPORT_FILE_NAME` |
| Writing back | `IMPORT_FIELDS` / `ImportField`, `ImportTimeInput`, `ImportPatch`, `ImportTarget`, `patchImportObject`, `ImportGuardOptions`, `importGuard`, `addImportExdate`, `upsertImportOverride` |
| Other | `isAppOwnUid` |

**P3's steps with the generated block:**
1. Place the markers `// <icloud-import-shared>` and `// </icloud-import-shared>`, each on a line of its own, directly after `// </icloud-shared>` in `supabase/functions/icloud-calendar/index.ts`.
2. Run `node scripts/sync-icloud-shared.mjs`.
3. In the same change, set `IMPORT_REGION_REQUIRED = true` in that script.
4. Add `IMPORT_GUARD` to `GUARD_REFUSALS`.

The region may import only from the first region's files, and its names may not clash with the function's (the script checks both).

**Rules P2 already follows (keep them):**
- It has its own `importTimeLine`, because `timeLine` in `areas/icloudEvents.ts` is not exported.
- ATTACH lines are never new or changed. They are kept byte for byte, not refused.
- An event with only an ORGANIZER needs `inviteesConfirmed: 0`.
- Place and travel are patched together.

## §7 P5: Settings card and series sheet

Files: `src/features/calendar/imports/` (`importApi.ts`, `useImport.ts`, `useHeldDelete.ts`, `useSeriesAnswer.ts`,
`useImportMarks.ts`, `ImportCalendarsCard.tsx`, `SeriesSheet.tsx`), `src/features/settings/components/CalendarTab.tsx` (where
the card shows), `src/features/calendar/icloud/ICloudCard.tsx` (the line that links to it), and the `series=` param on the
Settings page. Any new query keys go in `qk.icloud`.

**Where it lives (11.12.2026).** The owner sent a screenshot of Settings → Calendar (the app's calendars, six "Calendar
ready" rows and **Update Apple Calendar**) with "there are nothing here..". The lead proposed moving the "iPhone calendars"
list to the Calendar tab, and the owner chose "Move it to Calendar (Recommended)" (11.12.2026). Its description:
the list moves to Settings → Calendar, under "The app's calendars"; the Apple Calendar card in Subscriptions keeps
connect, disconnect and status, plus one line linking to the list; "Update Apple Calendar" also gets a tooltip that
says what it does. As built:
- `ImportCalendarsCard` is its own card on Settings → Calendar (`CalendarTab`, board section `iphone`: on a phone between
  the app's calendars and the item screen, from the laptop step on beside them), with its header "iPhone calendars" — "Your iPhone's calendars to bring into the
  app." — and the "N of 10 in" count at the right. It shows only while iCloud is connected; not connected, the tab
  shows no list and the app's calendars card keeps its "iCloud not connected … Settings → Subscriptions" line. While
  the connection is read, the card keeps its room if it showed last time (`useRememberedFlag`), reading nothing yet
  (`waiting`); its list keeps the room it took last time while it is read (`KeepRoom`). One component, rendered once
  (`verify-icloud-import-card`).
- Subscriptions' Apple Calendar card keeps connect, disconnect, status, Read, the check and the new password, and one
  line where the list was: "iPhone calendars · N of 10 in · Settings → Calendar" (a link). The count shows only when
  the list was already read in this visit (a cache-only read): the list reads the iCloud home, so the line never reads
  it.
- The notices go there: `icloud_series_new` to `/settings?tab=calendar&series=<uuid>` (a calendar's: `/settings?tab=calendar`),
  `icloud_held` and `icloud_import_changed` to `/settings?tab=calendar`, each named in `noticeRoute` (the sign-in and
  key kinds stay on Subscriptions); "+N more in Settings" (Settings → Calendar) under a grouped notice; the reason a held app delete waits
  with (`IMPORT_HELD`, in `icloud-calendar`) says "Send or Keep in Settings → Calendar". A push or notice sent before carries
  `tab=subscriptions&series=<uuid>`: `SettingsPage` opens it on Calendar and replaces the address (`series=` kept,
  after the shell has taken `notice=` out), so its sheet still opens. An older push of a calendar's grouped series
  notice, a held delete or an import change carries `tab=subscriptions&notice=<id>` with no `series=`: Settings keeps
  the id as it lands, reads that notice's kind by id (`useNoticeKind`), and only for those three kinds moves to
  Calendar, once per id (`movedNoticeTab`; review, 14.12.2026) — a sign-in or key notice stays on Subscriptions.
- The Calendar tab's main button has a tooltip per label saying what it does — for **Update** ("Update Apple Calendar: …",
  the label shortened on 14.12.2026): it puts the names and colours on the app's own calendars on the iPhone, and the
  events still waiting go next; it doesn't bring iPhone events in — that's the iPhone calendars card (the owner's Dev Request of 07.12.2026, point 5: "“Update
  Apple Calendar” [9] what does it do?").

- **`importApi.ts`** calls `call(action, body)` from `icloudApi.ts` for the five actions, and the
  `app_icloud_import_marks` / `app_icloud_import_confirm` RPCs. It is the only file that touches supabase.
- **`useSeriesAnswer.ts`** replaces P4's stub. It keeps `useSeriesAnswer().mutate({ id, answer })` →
  `call('seriesAnswer', { id, answer })` (it may add `'ask'`). Invalidations: notifications, icloud, schedule, tasks.
- **`useImportMarks()`:** the marks by `entity:id` and by `task_id`, for P6 and the lists.
- **`ImportCalendarsCard`** (its own card on Settings → Calendar since 11.12.2026, see above; first built inside the
  Apple Calendar card on Settings → Subscriptions):
  - Each calendar shows its colour dot, name, "Shared" (and "Read-only", "by X"), a category picker (default Other), a tick, item counts and skip counts, its last read and its problem.
  - The tick is limited to 10. Ticking asks for a fresh sign-in, using the same component the connect flow uses.
  - **The fresh sign-in, asked in place** (owner, 12.12.2026: "also this shit is not working... it asks me to sign out
    and in all the time"): the card reads the session's token at the tap (`useFreshNow`, never the 30-second copy).
    Without a password entry in the last 10 minutes, `FreshSignInNote` asks for the password the owner signs in to the
    app with — a Supabase `signInWithPassword` with the account's own email (`confirmPassword`; its wrong-password code
    reads "Wrong password", its rate limit as Supabase words it; `logPayload: false` and `gcTime: 0`, never kept; the
    form carries the email as a hidden username so the iPhone's Keychain offers the saved password) — and the tap runs
    again once it is confirmed, reporting its own result; where nothing runs again (connect, a new Apple password) the
    toast says "Password confirmed". Before,
    the only way through was Settings menu → Sign out (which also signed out every other device) and back, within 10
    minutes of every pick, Delete or Send. The server's check is unchanged. The same component asks for connect, a new
    Apple password and the invite test's Send, Rewrite and Remove guest (asked at the tap too, then run again).
  - Unticking says "Hidden; nothing is deleted".
  - The held deletes, both ways, with Send / Keep (`heldRelease`).
  - The series waiting, then the declined ones with "Ask again".
- **`SeriesSheet`** (a `SideDrawer` or `ModalShell`): the series' summary, its calendar, the rule in words (or why it
  can't be followed), and Accept / Decline (Decline only, when unsupported). It opens from `?series=<uuid>`. The uuid is checked against `NOTICE_UUID` and must be among `importList`'s series, else nothing opens.

**As built (P5, and the review fixes of 07.12.2026):**
- **Held deletes** (owner-critic #6): the buttons say what they do.
  - The app's own deletes held past 20 an hour: **Send** (asks "Delete N events on the iPhone?", which "can't be undone",
    then `heldRelease` with `send: true`) or **Keep**.
  - A calendar's removals on the iPhone held at once: **Delete** (the items go from the app too) or **Keep**. Delete goes
    through the one delete flow (`confirmDelete`): "Delete N items in the app?", then "N deleted · Undo". The server
    deletes each item in its own save (`apply_icloud_import` `deleted`, audited), so the Undo is Activity's "Undo this
    save" for those saves (`useHeldDelete.ts`): the rows `heldRelease` names in `deleted` (never a guess from the marks
    before and after — a mark that left at the same moment for another reason isn't this delete's; guardian review,
    08.12.2026), the server's (`actor = 'service'`) DELETE rows of exactly those rows in the activity log
    (`logsApi.fetchServerDeleteSaves`), then for each save the trial run and the run with that plan's fingerprint. A
    save changed since (a conflict) is left alone and the toast says Developer → Activity can undo it. The items come
    back in the app and the queue puts their events back on the iPhone (220's `restore`; an invited one waits for its
    Send). A past item stays as a record (`released`): "N deleted · M past kept as records".
  - Both need a recent sign-in, asked in place with the connect flow's `FreshSignInNote` (the password, then the tap again).
- **The card's lines** (owner-critic #11): no line under the list ("Turning one off only hides…" is the switch's
  tooltip, and the toast says it) and none under each read-only calendar ("Read-only · change its events on the
  iPhone" is the Read-only pill's tooltip). The pills: Shared (`info`), Read-only (any calendar the account can't
  write; `neutral` — a fact, not something that needs attention), "by X", and **App calendar** for the app's own
  "Lasci · …" calendars (its tooltip says its category is its area's). The small line under a calendar wraps between
  its facts, never inside one ("read 08.12.2026 00:45" stays whole; design pass 08.12.2026).
- **Repeats answered in notifications** (owner-critic #4): a calendar's grouped notice (§3) has "Answer here" under it
  (`NotificationList`'s `CalendarSeriesList`). Opened, it reads `importList` (it reads the iCloud home, so only then,
  never in the background) and lists that calendar's waiting series (`seriesGroups(...).waiting`), at most 10, each with
  the same Accept / Decline (`useSeriesAnswer`; Decline only when the app can't follow it). An answered one leaves the
  list at once; the rest are "+N more in Settings", opening Settings → Calendar (Subscriptions until 11.12.2026). The notice's second line is "Accept or decline each one" (also
  the push's). No new SQL.

## §8 P6: item screen and lists

Files (as built): `src/shared/components/plan-modal/*` (`ItemForm`, `TimeSection`, `OptionsSection`, `UnifiedPlanModal`,
`itemScreenRules`, `planForm`, `useItemAutosave`), `src/features/items/itemRules.ts`, the Day plan (`DayAgenda.tsx`,
`DayAgendaRows.tsx`, `dayItems.ts`, `daySchedule.ts`, `scheduleApi.ts`), the month and week counts (`useCalendarTasks.ts`,
`monthLines.ts` — `WeekStrip` and `MonthWidget` themselves are not changed), `ToDoItem.tsx`, `taskRules.ts` (Someday and
overdue), Needs a decision, `useTaskActions.ts`, and Work's card and list.

**The item screen** for an imported item (from `useImportMarks`):
- It shows the calendar's name and colour.
- Read-only: the iPhone's fields (`PHONE_FIELDS`) and Delete are locked; the heading's second line says "Shared read-only ·
  change it on the iPhone" (once — no line under the title). The category, labels, priority and a category's add-on
  fields (Work's Where/In/Out) stay editable and save by themselves (D6/D7; IT021 allows them).
- A writable share: one line under the title, "Shared · the person who shared it sees changes".
- An accepted series: "All days" time and repeat fields are refused (IT022), and "This day" edits are allowed.
- Spans: an all-day item takes an end day (`endDate` in `app_save_item`); a timed one may run past 24 hours.
- **Read-only** is any calendar the account can't write, a share or not; the line says "Read-only · change it on the iPhone"
  for a calendar that isn't shared.
- **D11:** when `invitees > 0`, the save (and a delete, through `confirmDelete`) first asks "This event has N invitees.
  iCloud will send them an update in your name. Send?" Yes → save, then `app_icloud_import_confirm(entity, id, true, seen)`.
  No → nothing is saved. When the marks say `confirm_needed` (for example an Undo restore waiting — 220's marks and
  confirm read that deleted row too), the item shows a Send / Don't send line; Don't send on an Undo keeps the item in the
  app only.
- IT021–IT024 come back as the database's own words (`itemApi.rpcError` already reads `IT\d{3}`). Deletes go through
  `useRowsDelete`, which must show the same text.

**The lists:**
- A span shows on every day from `date` through its last day (`end_date`, or the last minute's day for a timed item).
- It is never overdue or in Someday while today ≤ its last day.
- Past imports arrive done (D1).
- Items whose mark says `hidden` (D8) are left out **in the view** from the marks, never in a query (NEVER_HIDES: no
  filter in `fetchTasksForDay`, `fetchAllTasks`, `fetchTasksByWeek`, the brief, `phone-gateway`, `push-send`). A query
  may add the rows of spans that cover a day (that only adds rows).
- "Shared" and the calendar name are filterable (D10): the Day plan's and the month's iPhone dropdown (§8, "The filter").

**As built (P6, 07.12.2026):**
- **One mark:** `calendar/imports/ImportMark.tsx` (`ImportBadge`, `ItemImportMark`). In a list it is only Apple's logo
  (in the muted text colour, so it stays quieter than the title; design pass 08.12.2026) and the calendar's colour dot,
  beside the title like a repeat's icon (a row stays one line on a phone); the calendar,
  Shared and Read-only are its tooltip and accessible name (`itemRules.importMarkWords`). On the item screen's Calendar
  row it is one pill: Apple, the dot, the calendar's name and "· Shared". It is on the Day plan's rows (task rows, an
  accepted repeat's day, a span's later day), Upcoming, Work's card and list, and the item screen. Which item is which event comes only from the marks (`itemRules.importMarkOf`: the slot, the task, then
  the repeat), never from a row the browser can write.
  The calendar's colour dot stays beside a row's own dots (owner, 11.12.2026, asked whether to drop the second
  calendar-colour dot on iPhone-event rows: "No, multiple dots are better to see how busy i am").
- **The item screen** (`itemScreenRules.phoneScreen`): the Calendar row is the named mark (no area choice, no Google
  list). A read-only calendar's event (review fix, 08.12.2026 — owner-critic #3/#8): its iPhone fields — title, Location,
  Time, Alerts, Show As, URL, Notes — are disabled fieldsets, there is no ✨ and no Delete, and the heading's second line
  says "Shared read-only · change it on the iPhone" / "Read-only · change it on the iPhone" in place of "Changes save by
  themselves"; the category, its add-on fields, labels and priority save by themselves. A writable share says "Shared ·
  the person who shared it sees changes". An accepted series' All days has its Time group disabled with IT022's words.
  The Date switch is gone for an iPhone event (IT024). No red dot (it is never an area copy). The field marks
  (`fieldGoes`, `iphone`): every iPhone field goes to Apple; the category, labels and priority stay in the app.
- **The save of an iPhone event** (`planForm.inputFromForm`, `iphone`): the zone, the place and the calendar fields
  go only when changed on the screen, so a category or priority change (D7) queues nothing to the iPhone.
- **D11 on the item screen:** with invitees, a change of the iPhone's fields (`itemScreenRules.PHONE_FIELDS`) is held
  until the screen closes (its line: "Asks before sending · when you close it" — never a question per keystroke); closing
  asks "Send this change?" with the owner's words. Don't send (or Back): nothing is saved, and a toast says "Not sent ·
  nothing changed on the iPhone". The delete asks the same question with Send as its button. A change still waiting
  (`confirm_needed`, e.g. an Undo's put-back or a change made elsewhere) shows "Waiting for your Send" with Send / Don't
  send (the invitees are in Send's question).
- **D11 on every way in — the Send is for what the owner was shown** (guardian review, 08.12.2026; `useImportSend` in
  `useImportMarks.ts`): the item screen's close, its delete and a repeat's delete, the Waiting line, and a list row's
  delete, Move to today / pick a day (`useTaskActions.moveToDay`), Skip this day (`cancel`, `RepeatRow`) and a slot's 30
  minutes later / next day (`SlotRow`) all read the marks again (never the cached copy) before they ask. A change already
  waiting adds "An earlier change made elsewhere waits too and is sent with this one." to the question. After the change,
  the marks are read again and the confirm names the row they name (`waiting_entity`, `waiting_id` — a series' day slot,
  say) with `p_seen` = its `waiting_requested_at`; it confirms as many rows as the question covered (1, or 2 with the
  earlier one; any after stays waiting with its line). `changed` is said ("It changed again elsewhere after you were
  asked · nothing sent yet.") and asked again; Don't send then leaves it waiting. The Waiting line confirms only the row it
  showed, and a line drawn without a waiting row confirms nothing. A failed marks read confirms nothing ("Not sent yet ·
  the item shows it with Send") and never asks from the cached copy (guardian review, 08.12.2026: the question's
  earlier change and its row count would be stale): the item screen's close then saves without the question and leaves
  the change to the Waiting line; its delete, a repeat's delete, a row's delete and a list change of an invited event —
  or any row change while the marks were never read — are refused ("Couldn't check what waits · nothing changed · try
  again").
- **Read-only on the lists** (IT021): no Move to today (ToDoItem, Work's card and list), no Skip this day, a slot only
  Edit…, and Needs a decision says "Read-only · change it on the iPhone" instead of its answers; a delete from a row is
  refused with those words.
- **Undo of an invited event** (owner-critic #5): the Undo flow (`confirmDelete`'s `afterUndo`, through `useRowsDelete`,
  `useDeleteItem`, `useSheetDelete`) asks "Put it back on the iPhone?" with the owner's question at that moment; Send
  confirms the put-back, Don't send keeps the item in the app only. "Restored" is said after the answer.
- **Spans (D9):** `itemRules.spanLastDay` / `spanDay` (220's `icloud_import_last_day`). The Day plan reads the spans
  that started before the day with a read of its own (`scheduleApi.fetchSpanBlocks`, `useSpanBlocks` — only adds rows)
  and shows each later day as the item's own row ("Day 2 of 5", tickable — D5); its first day is never "On today". A
  task of a span still on is never overdue, carried, offered Move to today or a Needs-a-decision row (`lastDay` in
  `taskRules.isOverdueOn` / `carriedToToday` / `movesToToday` / `taskGroups`, `needsDecision`; the rows read the last
  days through `useSpanLastDays` — Work too: its counts, Overdue strip, columns, list order and status, To today and the
  week text); a row away from the Day plan (and Work's due chip) says "Until DD.MM.YYYY" instead of its due. The item
  screen gives an all-day span an Ends day (`withSpanEnd`, ≤ 366 days; a new start keeps its length — `withSpanStart`)
  and lets a timed one end past 24 hours (`lengthToEnd`'s span limit, `clampSpanMinutes`).
- **The month and the week (decided, P6):** #674's rule stays — a calendar day counts only items with a time. A
  timed span counts on every day it covers (as "00:00", and Upcoming says "Day 2" for its later days); an **all-day span
  counts on no day**, like "Every task without a time" — it is the Day plan's Anytime row on each day it covers (the
  all-day row of the calendar). The range read adds the spans that started before the month (`fetchTimeBlocksRange`).
- **D5 / D1 in the lists:** an imported one-off closed as missed reads "Missed" (dayItems' state, ToDoItem's pill), a
  past import arrives done and reads Done.
- **D8:** the marks' `hidden` leaves an item out of the Day plan (`buildDayRows`' `hidden`) and its header's counts, the
  month and week counts and Upcoming (`useCalendarTasks`), the task rows (`ToDoItem`), the Tasks tab's groups and their
  counts (`TasksPanel`), all of Work (the page filters its read in the view: counts, columns, list, week), the item
  screen's day ribbon (`DayTimeline`, which now also shows the spans that cover the day) and Home's overview
  (`useTodayOverview`: its counts and what's next) — in the view only; no task read changed (`verify-item-screen-import`
  checks the reads, `phone-gateway` and `push-send`).
- **The filter (D10, review fix 08.12.2026):** `ImportFilterPicker` (its own file, loaded on its own so Daily stays in
  its bundle budget) — one compact `FieldSelect` with Apple's logo (in the button's text colour) and the choice's short word ("All", "Mine", "Shared",
  a calendar, "None"), in the Day plan's header beside Add and in the month's header beside its count; it shows only when
  a picked calendar has items. The choices (`importCardRules.importFilterChoices`): All iPhone calendars · Mine (not
  shared) and Shared only (when a shared calendar is in) · each calendar with its dot · No iPhone events. It narrows only
  iPhone events — the app's own items always show. A view rule with D8 (`useImportView`): the Day plan's rows and header
  counts, the month's and the week's counts and Upcoming; never a task read (NEVER_HIDES). One choice per device
  (`lasci.daily.iphoneFilter`, cleared at sign-out in `accountState.ts`), shared by both places; a calendar no longer
  among the marks falls back to All.
- **Not built here:** the brief, `phone-gateway` and `push-send` still include hidden or filtered items (NEVER_HIDES);
  the brief shows a span on its first day only; Home's overview counts an accepted repeat's day of a hidden calendar
  that nobody acted on yet (`repeatsToDoOn` reads the rules, not the marks); a slot with no task of an invited event
  deletes from the Day plan's row without D11's question (an imported event always has its task, so the row is a task
  row).

## §9 Security rules (every part)

- Everything iCloud holds is input: someone else's invitation, a shared calendar, another client's file. Caps come
  first, then one allow-list parser, then cleaned text, and the database checks every value again
  (`icloud_import_fields`, `icloud_import_rule_ok`, the table checks).
- **Addresses:**
  - They live only in the four server-only tables.
  - They are checked where they enter (the database guards: the exact home + one segment, the calendar + one `.ics` name).
  - They are checked again at the moment of use (`importEventUrl`: built and compared exactly, never `startsWith`).
  - They are never in an answer, a notice, a log or an error.
- A write changes only the fields named. Every other line is kept byte for byte, and `importGuard` is the last refusal.
  No ATTENDEE, ORGANIZER, ATTACH, RRULE or X- line is ever added or changed.
- **D11:** the server never writes an invited event without the owner's Send for exactly that change — read again right
  before each write, so a change merged in after the drain's read never goes under the earlier Send.
- **Input in the browser-writable rows:** a "This day" override goes only on a day the accepted series' rule has (or one
  `icloud_import_days` names), never just because a slot's `schedule_block_id` / `occurrence_date` say so. Undo puts back
  only an object whose UID is the event row's own.
- **Hostile objects:** nothing scans a whole raw object with a backtracking regex: a skipped object's start day is read
  from its capped head with `indexOf` (`importStartDay`; a 322 KB object of 23,000 `BEGIN:VEVENT` lines is a golden test).
- **Deletes:**
  - The app sends at most 20 an hour and 60 an Oslo day, and the rest are held (Send needs a fresh sign-in). The first
    app delete of each Oslo day makes an In app notice (`icloud_import_changed`, reason `app_deletes`), so steady deletes
    under the caps are never silent.
  - Of the iPhone's removals, more than 20 at once are held.
  - Undo recreates only from `last_ics` (≤ 30 days), with `If-None-Match: *`.
- Picking a calendar, and Send for held deletes, need a fresh sign-in, as connecting does: a password entry in the token's `amr` in the last 10 minutes. The card gets one by asking for the password in place (a stolen session has no password, so it gets no fresh entry).
- `apply_icloud_import`, the release, the delete room and the producers are service role only. SECURITY DEFINER
  functions have `search_path = ''` and every query names the row's user. The browser gets only `app_icloud_import_marks`,
  `app_icloud_import_confirm`, `icloud_import_day_rules` (scoped to `auth.uid()`) and `icloud_import_rule_ok`.
- The assistant never names these tables (`verify-db-icloud-import` checks it). The new columns are not links to an outside account, so they are not in `AI_NO_WRITE`. The link lives only server-side.
- Imported items never become Google Tasks (IT023) and never get an area copy.
- Before reporting, P3 runs the `guardian` review (credentials, an outside service, new tables). Done 07.12.2026: its
  should-fix and cheap points are in (the D11 re-read, the linear start day, the Undo's Send, the restore UID, the
  series day, read-only for any calendar, the daily delete cap and notice).

## §10 Parts and files

| Part | Files | State |
|---|---|---|
| P1 | `supabase/migrations/220_icloud_import.sql`, `scripts/db-tests/icloud-import/`, `scripts/verify-db-icloud-import.mjs` | built |
| P2 | `src/features/calendar/imports/icloudImportRules.ts`, `scripts/sync-icloud-shared.mjs`, `scripts/verify-icloud-import.cjs`, `scripts/golden/icloud-import/` | built |
| P3 | `supabase/functions/icloud-calendar/index.ts`, `docs/integrations/icloud-caldav.md`, `docs/backend/edge-functions.md`, `scripts/verify-icloud-import-function.cjs` | built |
| P4 | `supabase/migrations/221_icloud_import_notices.sql`, the notification kinds, `NotificationList` Accept / Decline, the `useSeriesAnswer` stub, `scripts/db-tests/icloud-import-notices/`, `scripts/verify-db-icloud-import-notices.mjs` | built |
| P5 | §7's files | built |
| P6 | §8's files, `ImportMark.tsx`, `scripts/verify-item-screen-import.cjs`, the harness's two marks RPCs | built |
| Lead | `calendar-plan.md`, this file, `planning-calendar.md`, `tasks.md`, `delete-undo.md`, the rules, `docs/deploy-checklist.md` | — |

**Checks:** `verify-db-icloud-import` runs 220 on the live item chain, then 221 on top (with the notification chain).
`verify-db-icloud-import-notices` runs 221 on its own setup. Both are steps in `pr-check.yml`. `verify-icloud-import`
and `verify-notifications` run in every PR's verify job.

## §11 To confirm live, or still to decide

- How iCloud marks shared calendars and their privileges: the props `importList` reads for `shared`, `read_only` and `shared_by`.
- Whether every iPhone edit stamps `LAST-MODIFIED`. D3 depends on it. Without a stamp, the change counts as now.
- How iCloud shows a move between calendars: a delete plus a new object with the same UID, or something else.
- Changing a series' time together with its exceptions. "All days" time edits are refused for now (IT022).
- Whether an EXDATE on a day that also has an override VEVENT hides that day on the iPhone.
- The 150 s function limit with read-back (25 s), import (30 s) and sends (20 s) in one run, plus the first import's slices.
- **Later (guardian review, 07.12.2026):**
  - A per-calendar cap on items a shared calendar can bring in after the first import (a share flooded with events
    becomes that many items; the first import stops at 2,000, the incremental read has no cap yet).
  - Measure the function's time and CPU live (the budgets above are estimates and mock runs).
- **For the lead:**
  - The area calendars (D4) count towards the 10 picked calendars.
  - D8's hiding is a view filter, while the brief, `phone-gateway` and `push-send` still include hidden items (NEVER_HIDES).
  - Whether a calendar's new category should also re-categorise items already brought in.
