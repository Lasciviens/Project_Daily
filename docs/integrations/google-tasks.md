# Google Tasks

Checked: 22.12.2026 (first check 13.10.2026) against Google's own pages — the reference (developers.google.com/workspace/tasks/reference/rest: the `Task` and `TaskList` resources, `tasks.list` / `insert` / `move` / `clear`, `tasklists.list` / `insert`), the release notes (…/tasks/release-notes), the limits page (…/tasks/limits), the scopes page (…/tasks/auth) and Google's OAuth pages (refresh-token expiry, revoking a token, OAuth client deletion — see the Log). Not read again on 22.12.2026: `tasks.get` / `patch` / `update` / `delete`, `tasklists.get` / `patch` / `delete`. No live sample: there are no credentials in a development session.

How the sync works in the app (outbox, cron, background run, Sync now): `docs/features/planning-calendar.md` → Google Tasks sync.

## How we authenticate

- One Google sign-in, for Tasks only since Google Calendar went (25.11.2026): `GOOGLE_SCOPES` in `src/features/calendar/googleScopes.ts` asks for `https://www.googleapis.com/auth/tasks` (read and write) alone, with `include_granted_scopes: false` (an earlier grant's Calendar scopes are never folded back in).
- **Disconnect revokes at Google** (checked 25.11.2026 against Google's OAuth 2.0 for web server apps → "Revoking a token"): `calendar-disconnect` reads the refresh token from `user_calendar_tokens` (service role only — never from the browser), POSTs it to `https://oauth2.googleapis.com/revoke` as `application/x-www-form-urlencoded` `token=…` (in the body, never the URL; no redirect followed), and only on 200 — or 400 `invalid_token`, a grant already revoked or expired — deletes the row. Revoking the refresh token ends the whole grant (every scope, the access tokens too). Any other answer keeps the row and says "Google didn't confirm the disconnect — try again"; the Settings card stays connected and shows it. The token is never logged or returned. Google's consent screen lets the person untick Tasks: every Tasks call then answers 403 `insufficientPermissions` / `ACCESS_TOKEN_SCOPE_INSUFFICIENT`, which the app shows as "Google Tasks access was not granted: reconnect Google … and allow Tasks".
- `calendar-oauth` stores the refresh token in `user_calendar_tokens` (service role only). The browser gets short-lived access tokens from `calendar-token` (`ensureValidCalendarToken()` refreshes one that is past its hour); `google-tasks-sync` refreshes its own.
- The cron calls `google-tasks-sync` with `x-sync-secret` = `GOOGLE_TASKS_SYNC_SECRET` (Vault for the cron job, Edge Function secret for the function) and acts as `HEVY_USER_ID`; the app calls it with the user's JWT (`isAppUser` owner check).
- The Google Cloud project behind `GOOGLE_CLIENT_ID` must have the **Google Tasks API** turned on (403 `accessNotConfigured` / `SERVICE_DISABLED` otherwise) and its consent screen published to **Production** (in Testing a refresh token dies after 7 days: `invalid_grant`).
- **What else ends the sign-in** (Google's OAuth pages, checked 22.12.2026): a refresh token "has not been used for six months"; the account passes "a limit of 100 refresh tokens per Google Account per OAuth 2.0 client ID" ("creating a new refresh token automatically invalidates the oldest refresh token without warning"); or Google deletes the OAuth client itself — "OAuth 2.0 clients that have been inactive for six months are automatically deleted" (no token request and no settings change in that time; an email 30 days before; restorable for 30 days). The cron asks Google for a token on its runs, so none of these applies while the sync runs; they matter only if Google stays disconnected for half a year. The client secret is shown only when it is made ("it will not be visible or accessible again"): a lost `GOOGLE_CLIENT_SECRET` is replaced by adding a second secret to the client, never read back.

## Endpoints we call

Base `https://www.googleapis.com/tasks/v1`, token in the `Authorization` header.

| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET /users/@me/lists` (`maxResults=100`, `pageToken`) | `google-tasks-sync` | every run | 2,000 lists per user; page max 1,000 |
| `GET /users/@me/lists/@default` | `google-tasks-sync` | every run (which list is the default — the resource has no flag) | |
| `POST /users/@me/lists`, `PATCH /users/@me/lists/{id}`, `DELETE /users/@me/lists/{id}` | browser (`googleTaskListsApi.ts`) | Lists sheet; a new list name typed in the plan editor | title ≤ 1,024 chars |
| `GET /lists/{list}/tasks` (`showCompleted`, `showHidden`, `showDeleted` = true, `maxResults=100`, `pageToken`, `updatedMin` when incremental) | `google-tasks-sync` | every run; full once a day / Sync now / a new list | 20,000 non-hidden tasks per list, 100,000 per user; page max 100 |
| `GET /lists/{list}/tasks/{id}` | both outbox drains | before a move (skip a move already done) | |
| `POST /lists/{list}/tasks` (`parent`) | both outbox drains | a task created or reopened here | |
| `PATCH /lists/{list}/tasks/{id}` | both outbox drains | title, notes, due; status done/reopened | |
| `POST /lists/{list}/tasks/{id}/move` (`parent`, `destinationTasklist`) | both outbox drains | parent or list changed here | 2,000 subtasks per task; recurring tasks can't change list |
| `DELETE /lists/{list}/tasks/{id}` | both outbox drains | deleted, cancelled or opted out here | |

The outbox is drained by the browser right after a save (`googleTasksOutbox.ts`) and by the cron (`google-tasks-sync`); the pull (Google → app) runs only in `google-tasks-sync`.

## Fields we read and write

| Field | Shape (Google's reference) | Where it goes |
|---|---|---|
| `id` | string | `tasks.google_task_id` (unique per user) |
| `title` | string ≤ 1,024 | `tasks.title` both ways; a task without one is imported with `''` |
| `notes` | string ≤ 8,192 | `tasks.description` both ways |
| `status` | `needsAction` \| `completed` | `done` ↔ `completed`; open/in progress/waiting all ↔ `needsAction`; `cancelled` = deleted on Google |
| `due` | RFC 3339; "Scheduled date for the task … the day that the task should be done, or that the task is visible on the calendar grid. It doesn't represent the deadline of the task; use `deadline` for that. Only date information is recorded; the time portion of the timestamp is discarded when setting this field" (wording read 22.12.2026) | `tasks.due_date`: read the date part, write `YYYY-MM-DDT00:00:00.000Z` (`googleTasksRules.ts`). `due_time` never reaches Google. In the app `due_date` is the deadline (`docs/features/tasks.md`), which Google now keeps in `deadline` — an open question, see the Log (22.12.2026) |
| `completed` | RFC 3339, omitted while open | `tasks.completed_at` for a task completed on Google; a task already done here keeps its own time (145) |
| `deleted` | boolean | `tasks.google_deleted`; true cancels the task here; false again (restored on Google) reopens it (145) |
| `hidden` | boolean, read-only (completed when the list was cleared, or completed in Google's own apps) | `tasks.google_hidden`; never changes status; a hidden task we never saw is not imported |
| `parent` | string, read-only (set with `move`) | `tasks.parent_task_id` (resolved through the linked-id map) |
| `position` | string, read-only | `tasks.google_position` (stored, not used for order) |
| `links[]` | `{ type, description, link }`, read-only | `tasks.google_links` (145); shown as "Open email" / "Open link" on the task row |
| `webViewLink` | string, read-only | `tasks.google_web_view_link`; "Open in Google Tasks" on the task row |
| `updated` | RFC 3339, read-only | `tasks.google_updated_at` |
| `etag` | string | `tasks.google_etag` (stored, not sent) |
| TaskList `id`, `title`, `etag`, `updated` | | `google_task_lists` |

## Feature comparison (13.10.2026)

| Feature | Google | Us | Gap |
|---|---|---|---|
| Lists: list, create, rename, delete | yes | yes (Lists sheet, plan editor) | — |
| Several lists with one name | yes | yes since 145 (076's unique index refused them and broke the pull) | the pickers show both with the same name |
| Tasks: create, edit title/notes/due, complete, reopen, delete | yes | yes, through the outbox | — |
| Due date | date only | date only | a task's time (`due_time`) stays in the app |
| Subtasks (`parent`, `move`) | one level, 2,000 per task | yes | — |
| Manual order (`position`, `previous` on insert/move) | yes | stored, not used | **order isn't mirrored** — the app sorts by its own `sort_order`; a new task lands first among its siblings on Google |
| Move between lists (`destinationTasklist`) | yes (not for recurring tasks) | yes ("Move to list…") | a recurring Google task can't move: its outbox row keeps failing |
| Completed / hidden / deleted in reads | `showCompleted`/`showHidden`/`showDeleted` | all three | — |
| Incremental reads (`updatedMin`) | yes | yes, plus a full read once a day | — |
| Clear completed (`tasks.clear`) | yes | no | small; not asked for |
| Links (`links[]`, Gmail) | read-only | shown since 145 | — |
| Open in Google Tasks (`webViewLink`) | read-only | yes | — |
| Assigned tasks (Docs / Chat, `showAssigned`, `assignmentInfo`) | read-only-ish: no notes, can't be parents, deleting one deletes it in Docs/Chat | **not read** | importing them needs a read-only marker in `tasks` so the app never edits, nests or deletes them — owner decision |
| Repeating tasks | made in Google's apps; the API has no recurrence field | read as single tasks | the app can't create or see the repeat rule |
| Conditional writes (`etag` / If-Match) | ETags exist | not used | a Google-side edit between our read and our PATCH is overwritten (local edit wins while an outbox row waits) |
| Push notifications / webhooks | none (polling only) | cron every 20 min + app open/resume | — |
| Scope `tasks.readonly` | yes | no (we write) | — |
| Deadline (`deadline.date`: year, month, day — no time, no zone; added 22.12.2026) | yes since 16.12.2026; not on recurring tasks; `{}` clears it | **not read or written** | Google now has two dates — `due` is the day to do the task, `deadline` the day it must be done by. The app sends its deadline (`due_date`) as `due`. Mapping an item's slot day to `due` and its deadline to `deadline` is an owner decision |
| Starred tasks, an email attached to a task (added 22.12.2026) | only through Google's Tasks MCP server (made for AI agents); the REST `Task` resource has neither field | no | not reachable with the calls the sync makes |

## Fields we deliberately don't use

- `selfLink`, `kind`: nothing to do with them.
- `assignmentInfo` and `showAssigned`: see the table — writing to an assigned task can fail (no notes allowed) or delete it in Docs/Chat, so they stay out until the app can hold them read-only.
- `completed` on writes: Google stamps it when a task is marked completed; sending our own time was not checked against a live account.
- `dueMin`/`dueMax`/`completedMin`/`completedMax`: the pull mirrors everything; filtering would hide changes.
- `deadline` (new 16.12.2026): not read or written yet. Not a decision — the field is newer than the sync; see the Log (22.12.2026).

## Traps

- `due` is a date in a timestamp's clothes. Converting it to a local time read the day before west of UTC; writing "local noon" became the next day east of UTC+12.
- Tasks completed in Google's own apps come back only with `showHidden=true`.
- Google allows duplicate list names — the mirror must too (076 → 145).
- `parent` and `position` are read-only on insert/patch: only `insert`'s query parameters and `move` set them.
- A deleted task stays readable as a tombstone (`deleted: true`) for a while; re-reading it must not change a task that is already cancelled.
- Error bodies: `{ error: { code, message, errors: [{ reason }], details: [{ reason }] } }` — classify by status and reason (`googleTasksFailureKind`), never by the message text.
- **An id is checked before it joins an address** (24.12.2026): list, task and parent ids come from rows the browser can write (`google_tasks_outbox`, `tasks.google_task_id`, `google_task_lists.google_id`), and the call carries the owner's sign-in, so an id like `../../drive/v3/files/…` reached any Google address. `googleId` lets only `[A-Za-z0-9_@=-]`, 1 to 200 characters, through; `listAt`, `tasksOf` and `taskAt` are the only places an address is built (`verify-google-tasks`). A bad id is an error on its own row or list.
- `@default` and the default list's own id are one list: going from one to the other is no move.
- `tasks.insert` takes no client id, so a create sent twice is two tasks. The outbox checkpoints the created task in its own row (079), and since 24.12.2026 it writes what it is about to send (`payload.create_sent`: when, the list, title, notes, day, parent) **before** the POST. When no answer comes, the next try reads that list's tasks changed since then (`updatedMin`, five minutes earlier for the clocks) and links the one with the same words, day and parent that no task here is linked to; only when there is none, and the POST is more than 2 minutes old, does it send again, and a look that fails sends nothing. The look comes before the question whether the task is still wanted: deleted, cancelled or taken off Google here since, the one on Google is deleted — only when it was last changed within 2 minutes of the POST (`isSurelyOurs`); else it may be one the owner typed there, and the next pull brings it in. A create Google refused (4xx) leaves no `create_sent`, so the next try says Google's reason. Moved here since: moved there too. `create_sent` is written only while the drain's claim on the row (`claimed_at`) stands: a tab that slept past the claim's 5 minutes stops instead of sending a second one. The pull skips a task such a row (or a checkpoint) still has to link. A task with the same words made by hand in the same minutes would be linked instead of doubled.
- A list with nothing in it has no `items` field, only `kind` and `etag` (Google's habit, not seen live here): an answer with neither is not a list. An error page read as "no lists" would have detached every task from Google; a list missing from the answer is now asked about by its own id, and only its 404 lets it go; any other answer (400, 403, 410) is reported for that list alone, like a single task's failure: the others are read and the run still counts as the last good one.
- **Google's rules for AI tools start 01.02.2027** (the Workspace AI Tools Addendum, workspace.google.com/terms/ai-tools, read 22.12.2026). Any software that reads user data through a Workspace API is a "GWS Access Tool"; one that "is or is driven by an AI Agent, an AI Harness or an AI model, or systematically retrieves user data for indexing, embedding, or querying by an AI model" must use Google's MCP server instead of the REST API, and none may "Retain any user data obtained via GWS Access Tools … after you have disconnected the GWS Access Tool or revoked its access". The sync itself is fixed code with no model, but the tasks it copies are rows Ask AI reads, and Disconnect removes no copied task — whether either rule touches the app is **not decided** (the Log, 22.12.2026).

## Log

### 24.12.2026 — limits, and what a lost answer does
- Every call has a limit (20 s, a run's calls 120 s), a read is tried once more, and an outage is said as one, not as "reconnect": `limits.md`. In the app, `ensureValidCalendarToken()` answers "no sign-in" only when there is none or Google refused it; before, any failure read "Google sign-in expired".
- A lost create, a lost move to another list and a broken list of lists: the two Traps above, and `limits.md`. A move whose answer was lost used to fail for good on a 404 in the old list.
- New calls, all reads: `GET /users/@me/lists/{id}` (only for a list the answer left out) and `GET /lists/{list}/tasks` with `updatedMin` from the browser too (only after an unanswered create). Not tried on a live account.

### 22.12.2026 — re-checked against the provider
- **Owner's decision on the Workspace AI Tools Addendum (22.12.2026): "Leave Google as is. Nothing for us to do."** Nothing changes: Ask AI keeps reading the tasks table, and tasks that came from Google stay after Disconnect.

- **Confirmed, no change:** the endpoints and limits in the table above — `tasks.list` "The default is 20 (max allowed: 100)", `tasklists.list` "The default is 1000 (max allowed: 1000)", "up to 2000 lists", "up to 20,000 non-hidden tasks per list and up to 100,000 tasks in total", "up to 2,000 subtasks per task"; `parent` / `position` output only; `showAssigned` default False; the two scopes (`tasks`, `tasks.readonly`); "a courtesy limit of 50,000 queries per day"; revoke answers 200, or 400 on an error. Sources: developers.google.com/workspace/tasks/reference/rest/v1/tasks, …/tasks/list, …/tasks/insert, …/tasks/move, …/tasklists, developers.google.com/workspace/tasks/limits, developers.google.com/workspace/tasks/auth, developers.google.com/identity/protocols/oauth2/web-server.
- **Still no push from Google Tasks:** the Workspace Events API covers Chat, Drive and Meet, not Tasks, so polling (cron + app open) stays the only way. Source: developers.google.com/workspace/events.
- **New, unused — `deadline`** (16.12.2026): "You can now read and set task deadlines in the Google Tasks API with the new `deadline` field on the Task resource. You can't set deadlines on recurring tasks." `deadline.date` is `{ year, month, day }`; in `tasks.update` "omitting `deadline` leaves an existing deadline unchanged; to clear it, pass an empty deadline object (`{}`)". `tasks.list` has no deadline filter. Source: developers.google.com/workspace/tasks/release-notes, …/reference/rest/v1/tasks.
- **Changed — what `due` means:** Google now words `due` as the scheduled date ("It doesn't represent the deadline of the task; use `deadline` for that"). The app writes its deadline (`tasks.due_date`) there. Nothing breaks — the field's shape is the same — but a deadline set in the app shows in Google as the day to do the task, and a deadline set in Google never reaches the app. Open: an owner decision (the feature table). Source: …/reference/rest/v1/tasks.
- **New, unused — `links[].type`** examples are now "email", "generic", "chat_message", "keep_note"; the app shows any type that isn't `email` as "Open link" (or the link's own description), so nothing to change. Source: …/reference/rest/v1/tasks.
- **New, not for us — the Tasks MCP server** (generally available 24.11.2026; more tools and fields 15.12.2026: starring, a task's position, an attached Gmail email, source links). It is Google's door for AI agents; the REST API the sync calls has none of those fields. Source: developers.google.com/workspace/tasks/release-notes.
- **Usage tiers (24.11.2026) don't reach the Tasks REST API yet:** "For REST APIs, tiering applies only to the Gmail API, Calendar API, and Drive API at this time" (billing and limits enforced from 01.04.2027); the Tasks *MCP server* is capped at 5,000 requests a day. Google says more APIs follow "over time" — look again before 01.04.2027. Source: developers.google.com/workspace/guides/quota-usage-tiers.
- **To decide before 01.02.2027 — the Workspace AI Tools Addendum** (last modified 21.12.2026; the Traps bullet quotes it; Google Tasks is one of the "Core Services" it covers). Facts: `google-tasks-sync` is fixed code and calls no model; Ask AI (the `claude` function) reads `tasks` rows, and tasks pulled from Google are among them; Disconnect revokes the grant and deletes the stored token only. Google's tiers page gives one consequence for REST callers it counts as AI tools: they "are limited to Standard Tier quotas, regardless of the tier selected" (the Tasks REST API has no tier yet; its limit is the courtesy 50,000 a day). Whether the app must change (keep Google-made tasks out of what Ask AI reads, or remove them on Disconnect) is the owner's decision; this note is not a legal reading. Sources: workspace.google.com/terms/ai-tools, workspace.google.com/intl/en/terms/user_features/, developers.google.com/workspace/guides/quota-usage-tiers.
- **Sign-in rules checked** (How we authenticate → What else ends the sign-in). Sources: developers.google.com/identity/protocols/oauth2 (Refresh token expiration), support.google.com/cloud/answer/15549257 (Unused Client Deletion; Client Secret Handling and Visibility).
- **Not verified:** whether Google's consent screen treats the `tasks` scope as sensitive (the scopes page doesn't say); anything on a live account.

- 13.10.2026 — last check against Google's Tasks reference (see Checked above).
- 15.10.2026 — migration 156: a repeat on Google Tasks ("Google Tasks · one per day", `schedule_blocks.google_target 'tasks'` or `'both'`). Google's API has no repeat field, so nothing repeats on Google's side: each day's task, made on its day by the hourly job (or the app when it opens), is an ordinary Google Task through the same outbox (071) with that day as `due`; ticking it in Google ticks the day (the pull, unchanged). A day that passed unticked is closed in the app as missed — cancelled, which removes its Google Task (the existing cancelled = deleted rule), so the widget never carries a day over. No new endpoint or field. The day's tasks go to the default list (a repeat stores no list yet).
