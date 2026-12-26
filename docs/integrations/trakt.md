# Trakt

Checked: 22.12.2026 against Trakt's developer portal (https://developer.trakt.tv: its OpenAPI spec `openapi.json` and
the guides Authentication, Required Headers, Pagination, Rate Limits, Premium, VIP Methods, User Account Limits, Create
an App and API Use Policy) and Trakt's announcements (https://github.com/trakt/trakt-api/discussions #655, #681, #694,
#775, #808, #943, #1031, #1116) — what was confirmed, what changed and what is new is in the Log's 22.12.2026 entry.
The per-play history below was checked 14.10.2026 against Trakt's own API blueprint (https://trakt.docs.apiary.io, raw
https://jsapi.apiary.io/apis/trakt.apib — marked deprecated since 11.06.2026 but still the detailed reference
with request/response examples) and the current contract behind https://docs.trakt.tv (now https://developer.trakt.tv) in
https://github.com/trakt/trakt-api (`projects/api/src/contracts/sync/index.ts` — the `history` router —,
`sync/schema/request/historyRemoveRequestSchema.ts`, `historyIdsRequestSchema.ts`,
`sync/schema/response/historyResponseSchema.ts`, `historyRemoveResponseSchema.ts`,
`_internal/request/pageQuerySchema.ts`). **No live sample was read**: there is no Trakt token in a development
session, so every field below is as the provider's example and contract show it, and the code checks each
field's shape where it enters (`parseHistory`, `parseTraktNotes`). One fact was confirmed on the live database on
22.12.2026 — a play's `watched_at` is a whole minute (Traps): from the copies the sync stored, not from a raw answer.

This page covers the per-play history added with migration 149 (every watch with its own date) and lists the
older endpoints for completeness. How the feature works: `docs/features/media.md`; the owner's rules and the
`trakt-api` action contract: `docs/trakt/REFERENCE.md` (§1, §6, §12).

## How we authenticate

- OAuth 2 (authorization code). `TRAKT_CLIENT_ID` / `TRAKT_CLIENT_SECRET` are Edge Function secrets of
  `trakt-api` (see `docs/backend/environment.md`); the secret never reaches the browser. Tokens live in
  `trakt_tokens` (service role only), last 7 days and are refreshed when less than 10 minutes remain; a
  refresh token works once, so each refresh stores the new one.
- Every sign-in request — `/oauth/authorize`, `/oauth/token` (code and refresh), `/oauth/revoke` — goes to
  `https://auth.trakt.tv`, never `api.trakt.tv` (Trakt's OpenAPI: "Use the https://auth.trakt.tv hostname for
  all OAuth requests ... Do not use the API hostname for these requests."). The data calls stay on
  `api.trakt.tv`.
- Every request sends `trakt-api-version: 2`, `trakt-api-key: <client id>` and `Authorization: Bearer <token>`.
- The cron calls `trakt-api` with `x-sync-secret` = `TRAKT_SYNC_SECRET` (Vault for the job, the function's env)
  and acts as `HEVY_USER_ID`; the app calls it with the user's JWT (`isAppUser`).

## Endpoints we call

| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET /sync/history/movies` (paged) | `trakt-api` `syncWatches` | a whole-history read: first sync after 149, after a reconnect, Sync now, a progress reset, more than 25 differing titles | page size clamped by Trakt ("often 250"); more than 200 pages is an error, never partial data |
| `GET /sync/history/shows/{trakt id}` (paged) | `syncWatches`, `playIdsToRemove`, `addsOnTrakt` | a show whose plays differ from the summary; a whole-history read, title by title (resumable: `trakt_sync_state.history_cursor`); a single-play remove without a play id; before a done episode plan's watch is sent (216): does Trakt already have a play of it that day? | GET: 500 calls / 5 min |
| `GET /sync/history/movies/{trakt id}` (paged) | `syncWatches`, `playIdsToRemove`, `addsOnTrakt` | the same, for a movie; and before a done movie plan's watch is sent (216): does Trakt already have a play of it that day? | |
| `POST /sync/history` `{movies, shows: [{ids, seasons: [{number, episodes: [{number, watched_at}]}]}]}` | outbox drain (`history_add`), import push | a watch added here — on the Media page, or by a done movie or episode plan (216: the database writes the watch, 149's trigger queues it; the drain sends it like any other) | POST: one per second; Trakt does not check duplicates |
| `POST /sync/history/remove` `{ids: [history id, …]}` | outbox drain (`history_remove_play`) | a watch removed or re-dated here — that one play | |
| `POST /sync/history/remove` `{movies \| shows: [{ids, seasons…}]}` | outbox drain (`history_remove`) | an item unmarked entirely ("Not watched", Wishlist, removed from the library) — every play of it | |
| `GET /search/tmdb/{tmdb id}?type=movie\|show` | `traktIdOf` | a title the catalogue has no Trakt id for, before a lookup in its history | |
| `GET /sync/watched/movies`, `/sync/watched/shows?extended=progress` | `snapshot` | every pull (the watched summary: plays and last date per item) | paginated since 03.07.2026 |
| `GET /sync/last_activities` | `runSync` | every sync | |
| ratings, watchlist, favorites, hidden/dropped, playback, calendar, lists, notes | `trakt-api` | see `docs/trakt/REFERENCE.md` §2 and §12 | **after 01.02.2027 ratings and playback are always paged** (100 without a `limit`, 250 at most; Traps) |
| `GET /users/me/lists`; `GET /users/me/lists/{id}/items/movie` (paged; items `{rank, id, listed_at, type, movie: {ids}}`); `POST /users/me/lists/{id}/items/remove` `{movies: [{ids: {tmdb}}]}` → `{deleted, not_found}` | `sweepQueue` (207) | every sync: every film Completed in the library leaves the Queue (reads `movie.ids.tmdb`; `listed_at`, `notes` and `rank` unused here) | checked against the API blueprint ("List Items", "Remove List Items") on 24.11.2026 |
| `POST /users/me/lists/{id}/items/reorder` `{rank: [list item id, …]}` → `{updated, skipped_ids, list}` | `list_reorder` | the Queue's new order — the whole order every time, one call at a time: a move made while one is on its way waits, and only the newest order is sent next (reads `skipped_ids`, said as "Trakt skipped N titles"; `updated` passed on unused; `list` unused). A refused call puts back the last order Trakt took on screen | blueprint ("Reorder List Items") checked 25.11.2026 |
| `DELETE /users/me/lists/{id}` → 204 | `list_delete` | never for the Queue or any marked id (207: 403 `queue_protected`). Trakt itself has no way to lock a list: deleting it on trakt.tv can't be stopped from here — the app then makes a new Queue on the next "+ Queue" and marks it too | blueprint, 24.11.2026 |

Not called: `POST /shows/{id}/progress/watched/reset` (and its `DELETE`) — **VIP only** (426 for other
accounts) and it only changes Trakt's progress view (`reset_at`); rewatch rounds stay in the app
(`rewatch_round`, `rewatch_started_at`).

## Fields we read and write

| Field | Shape (Trakt's example / contract) | Where it goes |
|---|---|---|
| history row `id` | 64-bit integer, one play ("can be used to remove individual events") | `media_watches.trakt_history_id` (unique per user; only the sync writes it) |
| history row `watched_at` | ISO datetime with `.000Z`; **whole minutes since 01.03.2026** — Trakt zeroes the seconds and milliseconds of stored and of newly sent plays (announcement #694; confirmed 22.12.2026 on the live database: every one of the 2,905 linked watches with a time is on a whole minute); the epoch = "unknown date" | `media_watches.watched_at`, a whole minute here too (241; an unknown movie date = NULL, an unknown episode date = the epoch) |
| history row `type` | `movie` \| `episode` | which item the play belongs to |
| history row `movie.ids.tmdb` / `show.ids.tmdb` + `episode.season` + `episode.number` | integers | the item key (`movie:<tmdb>`, `ep:<show tmdb>:<season>:<episode>`); a row without a TMDB id, a valid id or date is counted and skipped, never guessed |
| `POST /sync/history` item `watched_at` | UTC datetime, `unknown` or the epoch for no date | each watch's own date — a whole minute, as the database stores it (241) and as Trakt keeps it (#694) |
| `POST /sync/history/remove` `ids` | array of 64-bit integers | the removed watches' plays |
| remove/add answer `deleted` / `added` / `not_found` (incl. `not_found.ids`) | counts and arrays | counted in the sync result (`notFound`) |
| `/search/tmdb` row `{type, movie \| show: {ids: {trakt}}}` | | `movies.trakt_id` / `tv_series.trakt_id` (kept for next time) |
| watched summary `plays`, `last_watched_at` per movie / episode | integer, ISO datetime | which titles to read (`historyTargets`), and the library's status/counts (`traktSyncPlan.ts`) |

## Titles Trakt has no TMDB id for

`trakt_unmatched` (116) lists them; the owner's pick (migration 200, `trakt_manual_matches`: Trakt id → TMDB id, per kind) is read by `trakt-api` right after the snapshot and fills only a missing `ids.tmdb`. A per-title history read (`GET /sync/history/shows|movies/{trakt id}`) returns the show/movie with the Trakt id only for such a title (the contract's shape — not seen live), so the function fills the TMDB id from the used picks before `parseHistory`. TMDB's side: `docs/integrations/tmdb.md`.

## Fields we deliberately don't use

- History `action` (`scrobble` \| `checkin` \| `watch`): every play counts the same here.
- History rows' extended data (`?extended=full`, images): titles come from TMDB.
- `start_at` / `end_at` on `/sync/history`: they filter on the play's own `watched_at` (the contract documents
  "YYYY-MM-DD"), so a play added later with an older date — like the owner's 14.10.2026 repair of 73 Game of
  Thrones episodes — would be missed. Reads go per title instead.
- `watched_at: "released"` on an add: the app sends its own date (Release date is resolved here first).
- The history add answer's `updated`: not needed (a new play is linked to its watch on the next pull).
- Seasons in add/remove bodies: the app always names single episodes.

## Traps

- **Trakt keeps whole minutes, and so does the app (found and fixed 22.12.2026; migration 241).** Trakt announced on
  29.01.2026 (#694, complete by 01.03.2026) that every `watched_at` — stored and newly sent — has its seconds and
  milliseconds set to zero: a play sent as `09:28:53` is kept as `09:28:00`. The rules here were written on 14.10.2026
  from the blueprint and the contract, without a live sample, and matched a watch to its play **by the second**.
  - **Confirmed on the live database (22.12.2026).** Asked how to confirm it, the owner answered "Check your self. I
    can log in to supabase on your client if you need", then ran a read-only count and sent its result: 2,976 watches
    are linked to a Trakt play; the 2,905 of them with a time are all on a whole minute (0 carry seconds); the other
    71 have no time; 0 watches are unlinked. So Trakt returns whole minutes, and nothing was stuck (as the code
    read, a watch added here was linked by the pull's last step, date order, which also moved it to Trakt's minute).
  - **What went wrong, as the code read** (each shown by a check: `verify-trakt-watch-plan`'s "Trakt keeps whole
    minutes" block, and `scripts/db-tests/watch-minute/before.sql` on migration 216 alone). (1) *Matching:* a watch
    added here with seconds could not match "the same second"; it was linked only in date order — and with two
    unlinked watches of one item and one play, the play went to the older watch and the one just sent was removed.
    (2) *`linkOnly`* (a title whose single-play remove waits for its ids): such a watch was not linked at all.
    (3) *Removing:* `playToRemove` found no play "at that exact second" for a watch added here and removed before a
    pull linked it, answered "gone already" and sent nothing — the play stayed on Trakt and the next pull brought it
    back. (4) *A done plan's untick (216):* the pull moved the tick's watch to Trakt's minute, so the untick no longer
    found "the watch the tick wrote, still at its date" — the watch and its Trakt play stayed after the plan was
    reopened.
  - **What changed: one rule — a watch's time is a whole minute.** `traktWatchPlan.ts` (generated into `trakt-api`)
    compares by the minute everywhere a watch here meets a Trakt play: `matchItem` (also `linkOnly`), the date order,
    the latest-date comparison that picks the titles to read, `playToRemove`, the outbox's remove + add pair, and the
    drain's "the tick's own watch". Migration 241: `media_watches`' before trigger stores every writer's watch at its
    whole minute (UTC), and a new date inside the same minute is no new date (nothing queued for Trakt); 216's tick
    dates its watch at the minute and its untick compares by the minute — also for a ledger row from before 241,
    which holds seconds; a watch closing its plan reads "not from before the plan was made" by the minute (a film
    marked watched seconds after its plan was made is stored at the start of that minute). No existing row was
    changed: re-dating a watch would drop its Trakt link, and the count says none needs it. A watch written before
    241 that still carries seconds is matched by its minute, and the pull's link moves it to the minute.
  - **`playToRemove` is as safe as it was:** it names at most one play per removed watch; never a play a watch left
    here is linked to; an unlinked watch left here in that minute keeps one play there; when it cannot tell, it waits
    and removes nothing. A forged watch time reaches no play it could not reach before: Trakt keeps every play at
    `:00`, so "that exact second" and "that minute" name the same plays.
  - **Deploy order:** migrations run before functions; the `trakt-api` from before this change matches by the second,
    which a watch stored at `:00` satisfies.
  - **Not seen live:** a raw history row from Trakt's API (no Trakt token in a development session) — the count
    above reads the copies the sync stored. No call to Trakt was made for this change.
- **Does Trakt check duplicates now? Not settled.** Trakt's reference still says (22.12.2026, `POST /sync/history`):
  "We don't verify the `item` + `watched_at` to ensure it's unique". In #694 the maintainer wrote (06.02.2026) that the
  point of the whole-minute change is "to be able to naturally deduplicate `item` + `watched_at`", and another developer
  reported that a second add of the same item at the same minute was refused. Two watches of one item inside the same
  minute may therefore arrive as one play. Not seen live. As the code reads, if Trakt keeps them as one play: the
  next pull links one of the two watches to it and removes the other here (a pull's removal, under the mass-removal
  guard), and a remove of one of them waits for that link and then finds its play gone already — Trakt keeps the
  play for the watch that stays.
- **Ratings and playback are paged for everyone after 01.02.2027** (#1116, 14.12.2026): `GET /sync/ratings/{type}`,
  `/users/{id}/ratings/{type}` and `/sync/playback/{type}` answer only the first page (100 items) when no `page` /
  `limit` is sent; `limit` is clamped to 250. Today (22.12.2026) paging is optional there and an unpaged call returns
  everything with no `X-Pagination-*` headers. `trakt-api` already read ratings page by page (`getAll`); until
  22.12.2026 it read `/sync/playback`, `/sync/playback/movies` and `/sync/playback/episodes` with one unpaged `get` —
  more than 100 paused items would have been cut after that date. `GET /users/me/lists` was also one unpaged `get`, and
  Trakt's reference lists `page` and `limit` for it ("a low default limit is applied (often 10)" in the shared
  parameter text; whether this address really pages was not seen live). **Since 22.12.2026 all four go through
  `getAll`** (`page=1&limit=250`, then every further page `X-Pagination-Page-Count` names; an answer without that
  header is one page, all of it, so the read is whole whether the address pages or not; more than 200 pages or a
  failed page is an error, never a part of the list). `scripts/verify-trakt-paging.cjs` runs the function's own `get`
  and `getAll` against a stand-in Trakt, paged and unpaged. Not seen live: a paged playback answer.
- **An add returns no play ids.** A watch added here is linked to its Trakt play by the next pull (same item,
  same minute). Until then its removal can only be matched by that minute.
- **Never guess a play to remove.** A remove without a play id removes a play in that same minute only when
  Trakt has more plays there than the watches left here account for (until 241 the rule said "at that exact second";
  the plays it can reach are the same, because Trakt keeps every play at `:00` — the exact second of a play and its
  minute are one thing — what changed is that a watch written here with seconds now finds its own play); with no play there at all it is gone
  already (nothing sent). Otherwise it waits ("waiting for Trakt's play ids", retried every 30 minutes): the
  next pull still reads that title and links its watches by id and same minute (no date moved, nothing added
  or removed), so the remove can then name its play; one that still can't is dropped after 7 days with a
  message on the Trakt card. Before the first whole-history read has finished (`history_synced_at` NULL), no
  unlinked remove is sent at all. The backfilled placeholders (one kept date per play) are locked in the
  database until then — no writer but the sync may re-date or delete them ("This watch waits for Trakt's
  dates — try again after the next Trakt sync"); when the read finishes, the ones it didn't link become
  ordinary watches.
- **Trakt doesn't check duplicates** on add; a watch added and removed (or deleted and put back by Undo)
  before the drain cancels out in the outbox instead of being sent twice. **An add whose answer never came** (24.12.2026):
  the row's `attempts` is raised before the add goes out, and an add with attempts is looked up in the title's history
  first — a play in its minute that no other watch here accounts for means Trakt has it (`sentAddOnTrakt`), and it is not
  sent again. When that look fails, nothing is sent and the outbox waits. Such a row is never cancelled with its remove:
  the play is found and removed instead.
- **What waits for what** (24.12.2026; `mustFollow`, `supersededRows` in `traktWatchPlan.ts`): while a watch that went out
  before waits for its next try, only what follows it waits: a change of that same watch, or of every play of the item. A
  remove sent ahead of its add removed nothing, and the add's next try put the play back. An add the owner has taken back
  since, and that Trakt never got, is dropped instead of sent. Of a rating, a place on the watch list, a dropped show and a
  heart only the last change is sent. Two families never wait for each other: a `watchlist_add` Trakt refuses for good (420,
  the account's limit) once held up the film's watch for ever.
- **A refusal stops only itself.** A 4xx that is not about the sign-in or the pace (400, 404, 405, 409, 412, 420, 422): the
  bundle is halved until the refused change stands alone; after a 420 every waiting row of that kind waits. The rest of the
  run goes on, and the card names what was refused (`stuckChanges`). Down, busy or a lost answer still ends the drain.
- **A new note is remembered before it goes out** (24.12.2026): its text in `trakt_note_text`, no `trakt_note_id` yet
  (`isUnanswered`). Trakt holding exactly that text took it.
- **A done movie or episode plan's watch (216).** The database writes it when a movie plan, a plan of one episode, or
  a plan of a whole show (its next episode) is ticked (no new endpoint: the outbox's `history_add`, an episode in the shows / seasons / episodes shape). Two
  duplicates are guarded. (1) The film or episode already has a watch on the tick's day here (marked on the Media page,
  or on Trakt and pulled): no watch is written. (2) Marked on Trakt and not pulled yet: before the
  drain sends an add, `addsOnTrakt` (until 24.12.2026 `tickAddsOnTrakt`) checks whether it is a tick's watch — from the ledger `task_link_effects`
  (`effect` `movie_watched` / `episode_watched`, `after.watch_id`), which only the database's trigger writes, never
  from the payload — and if so reads `GET /sync/history/movies/{trakt id}` (an episode: `/sync/history/shows/{trakt id}`,
  that episode's plays); when Trakt has a play of the item on that Oslo day that no
  other watch here accounts for (`tickPlayOnTrakt`: their linked play ids, one each for the unlinked ones that day),
  the add is not sent (counted as `alreadyOnTrakt`, said on the Trakt card's sync result). The next pull then links
  the tick's watch to that play (same item; Trakt's date wins), so an untick keeps it — it is the owner's Trakt watch.
  The echo of a play we pushed is linked by the same minute. An untick finds the tick's watch by its id and its minute
  (241 — so the pull's move to Trakt's minute, or a ledger row from before 241, no longer hides it) and removes the
  play by the id only the sync writes (`trakt_history_id`), else the play in that minute — never a value the browser
  can write. Ticked first and marked
  on Trakt afterwards is the owner's own second play; nothing here removes it.
  The drain reads each title's history once per run, counts those reads in its call budget, checks nothing after the
  run's deadline (those adds wait in the outbox for the next run), and sends an add as before when its title's read
  fails (only a dead sign-in stops the run).
- **New with 241 — marked on Trakt and ticked in the same minute, then unticked: the owner's own Trakt play goes.**
  The case: the owner marks a film or episode watched on Trakt, and ticks its plan here in the same clock minute,
  before a pull has brought that play in. The tick's add is not sent (Trakt already has a play of it that day), and
  the next pull links the tick's watch to the owner's own Trakt play — the same minute, so its date does not move.
  The ledger therefore still sees "the watch the tick wrote", and an untick deletes it and removes that play on Trakt
  by its id. **Before 241 that play stayed** (unless the tick happened to fall on second `:00`): the watch carried the
  tick's seconds, the pull moved it to Trakt's minute, and the untick no longer recognised it — the same miss that
  left a tick's own play on Trakt (the trap above) also protected the owner's. Now the two cannot be told apart: a
  tick and a Trakt play in one minute are one watch, and unticking it removes it. In any other minute Trakt's date
  wins, the watch is the owner's, and an untick keeps it and its play (`verify-db-watch-minute` T7).
  The second edge of a held-back add is the same minute: unticked before any pull, the add was never sent, so the
  untick's single-play remove has no id; the drain removes a play only in that same minute when no watch here
  accounts for it — the owner's play in another minute is "gone already" and stays, one in the tick's minute would
  go (until 241 only when the tick fell on second `:00`).
- **A Trakt play in the minute a rewatch round starts (known limit; not new with 241, not changed by it).** A round
  starts to the second (149, 161) and counts a watch that is dated since then — or, for a watch added in the app,
  added since then. Trakt keeps a play at the start of its minute, so a play scrobbled seconds after a round began is
  dated before the round's start second and is not of the round; the app's own watch stored at that minute still is
  (it counts by when it was added). Found by 149's scenario "a play scrobbled on Trakt finishes a movie's round",
  which wrote the play with seconds; `verify-db-watch-minute` runs it with the round started on a whole minute.
- **Page counts.** `getList` reads `X-Pagination-Page-Count` (the latest one: a list can grow meanwhile) and compares the
  different rows that came with `X-Pagination-Item-Count`; a limit above the endpoint's maximum is clamped,
  not refused. More than 200 pages throws (a mirror reading half a list would remove the other half). A list that may not
  be whole removes nothing here (`limits.md`); `getAll` is the same read for lists that never remove anything.
- **Unknown dates** come back as the epoch; movies store NULL, episodes keep the epoch (NULL there means not
  watched).
- **Mass removals**: a pull never removes more than max(10, 10 %) of the watches it reads by itself; the rest
  waits for **Review** on the Trakt card (`yes`: the mark of the question, for the ids it was about; `limits.md` → What
  counts as an answer).
- **The deploy order.** Migrations run before functions: 149 queues `history_remove_play` with
  `next_retry_at` 7 days ahead so the trakt-api from before 149 (which deletes an op it doesn't know
  without sending it) can't drop it; the current trakt-api sends a never-tried one at once.
- **429 / 5xx / no answer** (24.12.2026, `limits.md`): a read is tried once more (a 5xx or a lost connection after 1.5 s, a
  429 after `Retry-After` when that is at most 10 s — before, any wait Trakt named was sat out); a write only after such a
  429, which did nothing; writes are paced at one per second.

## Log

### 25.12.2026 — a change Trakt fails on, and an import that stopped early
- A bundle of the outbox that got a 5xx (or no answer) twice goes one by one from then on, so one change Trakt breaks on no
  longer holds up the others: `limits.md`. Those go last, the fewest tries first (`tries` in `drainOutbox`; the security
  review's point): in front, seven of them stopped every run before a newer change had its turn. No new endpoint; the same bodies, with fewer items in one.
- The first import leaves plays unsent on purpose when it can't tell whether Trakt has them (`withoutPlaysOnTrakt`). Its
  words stay in `last_error`; when they are all there is to say, the run's own report carries them too
  (`last_result.stoppedEarly`), and `status` answers `importStopped` while the two are the same. The card then says that
  the import is not finished and what to press, instead of "The last sync failed." A run that fails after it has left its
  own error, so it is a failure again. (The mark is the builder's choice; nothing else that is stored changed.)
- Since 26.12.2026 the import also keeps those words as `last_result.importLeft`, and every sync carries them on (`status`:
  `importLeft`): the ask to import again stays on the card until an import has finished (an older row's `stoppedEarly` counts as them). A good sync still clears `last_error`.

### 24.12.2026 — limits, lost answers, and an empty answer
- Limits, second tries, the sign-in (asked once, its save repeated; two renewals at the same moment; a wrong client
  secret; a refused code at Connect) and what a lost answer does to each write: `limits.md`.
- An answer that is no list, or a page Trakt counts that comes back empty, is an error. An empty list, or one that stopped
  early, holds its removals and rating clears back for **Review** on the Trakt card (`holdBack` in `traktSyncPlan.ts`,
  `limits.md`). Until now ten removals or fewer went through, an empty ratings answer cleared every rating, and
  completed films that were also on the watch list went back to it with their dates and plays gone. A held-back question
  stayed about 30 minutes: the next sync with nothing new on Trakt cleared it.
- A TMDB answer without the title's own id decides nothing (a show's aired count of 0 moved a Completed show to Watching).
- Not seen live: any of it. `X-Pagination-Page-Count` and `X-Pagination-Item-Count` on an endpoint filtered by type are
  taken to count that type's pages and rows.

### 22.12.2026 — re-checked against the provider

No live call (no Trakt token in a development session). Two findings were fixed in code the same day (the playback
and lists reads page now; a watch's time is a whole minute); the rest is a check with no code change. Read: the developer portal's OpenAPI spec and
guides, and the announcements, all on 22.12.2026.

- **Confirmed — headers:** `trakt-api-version: 2`, `trakt-api-key`, `Content-Type` and a `User-Agent` naming the app and
  version (we send `LascisBoard/1.0`); Trakt may block requests without a proper one
  (https://developer.trakt.tv/docs/required-headers, https://github.com/trakt/trakt-api/discussions/655).
- **Confirmed — sign-in:** every OAuth route is on `https://auth.trakt.tv`; access tokens last 7 days; refresh tokens
  are single-use (https://developer.trakt.tv/docs/authentication-oauth, updated 27.11.2026). Discussion #1031 could be
  opened this time: from **01.02.2027** apps that still sign in through `api.trakt.tv` or `trakt.tv` may no longer be
  able to sign users in — ours moved on 26.10.2026 (https://github.com/trakt/trakt-api/discussions/1031).
- **Confirmed — limits:** 500 GET calls per 5 minutes and 1 POST/PUT/DELETE per second per signed-in user; a 429 may come
  without `Retry-After` or `X-Ratelimit` (https://developer.trakt.tv/docs/rate-limiting, updated 13.10.2026).
- **Confirmed — paging:** `/sync/watched/*` is paged since 03.07.2026, 100 without a `limit`, `extended=progress` at most
  100 a page (https://github.com/trakt/trakt-api/discussions/775); for lists, watchlist, favorites and collection the
  250-a-page maximum was announced for 15.06.2026 (https://github.com/trakt/trakt-api/discussions/681); a `limit`
  above the maximum is clamped, not refused (https://developer.trakt.tv/docs/pagination, updated 18.11.2026). Only
  `/sync/progress/up_next` and `/sync/progress/up_next_nitro` report placeholder page counts — none of the addresses
  `getAll` reads.
- **Confirmed:** `POST` / `DELETE /shows/{id}/progress/watched/reset` is still VIP Only (426); the blueprint at
  apiary is deprecated since 11.06.2026 with no removal date (https://github.com/trakt/trakt-api/discussions/808).
  `docs.trakt.tv` did not resolve from the development session (the host, or the session's network — not known).
- **Changed, owner step — GitHub verification by 01.01.2027:** an app whose owner has not linked a GitHub account on
  My Apps becomes unapproved and its users are signed out (#1031, 19.10.2026). The step is in
  `docs/deploy-checklist.md` ("Trakt, before 01.01.2027"). **Done (22.12.2026):** the owner's My Apps page (https://developer.trakt.tv/apps) shows the developer as Verified, with GitHub linked since 30.09.2026, so the checklist row is deleted.
- **Changed, done the same day — ratings and playback paged after 01.02.2027**
  (https://github.com/trakt/trakt-api/discussions/1116, 14.12.2026): see Traps; the three `/sync/playback` reads and
  `/users/me/lists` were single unpaged calls and now read every page (`getAll`).
- **Changed, was missed on 14.10.2026, fixed the same day — whole-minute `watched_at` since 01.03.2026**
  (https://github.com/trakt/trakt-api/discussions/694): confirmed by the owner's read-only count on the live database
  (2,905 of 2,905 linked watches with a time are on a whole minute), and the app now keeps and compares a watch's time
  by the minute (migration 241, `traktWatchPlan.ts`) — see Traps and the fields table. Trakt's Dates guide still shows
  seconds (https://developer.trakt.tv/docs/dates, last updated 22.05.2025), so the announcement and that count are
  the sources.
- **New, read only:** Trakt deletes an API app after 30 days in a row without use; "a personal tool in regular use
  counts as an active app, even if it serves only one person" — the cron calls it twice an hour
  (https://developer.trakt.tv/docs/api-use-policy, updated 20.10.2026). Apps are now Development (the owner and up to
  16 invited people, any redirect address) or Production (reviewed; no `localhost` redirect; "Apps get no Client Secret
  by default") — "Apps for yourself or a few people stay on Development"
  (https://developer.trakt.tv/docs/create-an-app). How Trakt classed our existing app, and whether it keeps its
  Client Secret, was not verified: only the owner's My Apps page shows it.
- **New, unused — Developer Premium:** 149 USD a month (#1031), host `apiz.trakt.tv`, higher limits and the Limited
  Access addresses (for example `/movies/{id}/watchnow/{country}`); separate from a user's VIP
  (https://developer.trakt.tv/docs/premium). Not needed here.
- **New, unused — data:** `GET /sync/progress/up_next` (the next episode of every show in progress, paged until an
  empty page — its page counts are placeholders); `GET /sync/progress/watched`; calendars beside the one we call:
  `/calendars/my/movies|streaming|dvd|media/{start_date}/{days}` (at most 33 days, UTC). The app works out the next
  episode itself and reads release dates from TMDB, so none is called.
- **No webhooks:** the OpenAPI spec (309 paths) has none; changes are still found by polling `last_activities`.

### Earlier entries

- 28.11.2026 — no new endpoint: a done movie or episode plan's watch (216) goes through `POST /sync/history` like any
  watch added here; the drain's same-day check reuses `GET /sync/history/movies|shows/{trakt id}` and the row shape above
  (`id`, `watched_at`, `type`, `movie.ids.tmdb`) as `parseHistory` already reads it. No live sample (no Trakt token
  in a development session).

- 26.10.2026 (later) — `auth.trakt.tv` answers a refresh token it no longer knows with HTTP 400
  `{"error":"invalid_grant","error_description":"session not found"}` (seen live with a made-up token), not 401.
  The refresh now reads that as a dead sign-in: `trakt_sync_state.last_error` gets the "connect again" text
  (also from a cron run), `status` returns `needsReconnect`, and the card shows **Connect again**, which
  re-runs the sign-in and keeps `trakt_outbox` (Disconnect would empty it).
- 26.10.2026 — sign-in host, limits and token life checked against Trakt's developer portal: the OpenAPI
  spec (https://developer.trakt.tv/openapi.json — every `/oauth/*` path has the server
  `https://auth.trakt.tv`), the PKCE guide (authorize at `https://auth.trakt.tv/oauth/authorize`), the
  rate-limit guide (`AUTHED_API_GET_LIMIT`: 500 calls every 5 minutes; POST: 1 call per second) and the
  OAuth guide ("The `access_token` is valid for **7 days**"; refresh tokens are single-use) — the last two
  from https://github.com/trakt/trakt-api `projects/developer/src/lib/guides/`. `trakt-api` now sends
  authorize, token and revoke to `auth.trakt.tv`. Discussion #1031 (the 01.02.2027 date after which the API
  host refuses sign-in requests) could not be opened from the development session; the date is as reported.
- 14.10.2026 — last check against Trakt's API blueprint and contract (see Checked above).
