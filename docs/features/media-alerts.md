# Media alerts (03.12.2026, migration 218; digital release 22.12.2026, migration 242)

> Owner, 03.12.2026: "TV series and movies on my app do not notify me when there is a new trailer, tickets out for sale
> etc.. Tv series that are completed are just completed but when there is a new season coming I would never know.. The
> app should find it somehow and notify me!"

The owner's answers to the plan's questions (03.12.2026):

- **Which titles:** the whole library, Dropped included — "Every show and film in your library: Watching, Completed,
  Wishlist/Upcoming, Paused. Dropped ones are included."
- **Tickets:** no API tells when tickets go on sale. Instead: "Alert when the Norwegian cinema date is announced or
  moves, plus a reminder a set number of days before it (tickets are usually open by then). Free, uses TMDB." Plus:
  "++ a small thing like a bookmark on the movies that are upcoming or not released yet so it adds to batch api weekly
  report." The bookmark is its own mark, not Wishlist.
- **Streaming arrivals in Norway:** "Yes".
- **Delivery:** every alert is a notification row first (`docs/features/notifications.md`, 217); Settings → Notifications
  decides the channel of each kind.

## What the owner gets

Six notification kinds (218's five, and 242's `digital_release` — "Digital release" below), all in the **Films & TV** type group, each opening into its panel in the notification center
(21.12.2026: where to watch in Norway, the cinema status, what's new with the trailer, the title's basics with Open and
Plan — `docs/features/notifications.md`, "A film or TV notice's panel"; before, the title's popup):

| Kind | When | Example | Default |
|---|---|---|---|
| `season_announced` | A show's highest season number grows (its season count, or the season of its next episode) | "Severance: Season 3 announced · Start date not announced yet" | Now |
| `season_premiere` | A show's next episode is a season's first, with a day from today on, and the season or the day is new — also when the day moves | "Severance Season 3 starts 14.03.2027" | Now |
| `title_trailer` | A trailer key the title never had before (one per title and day: the first new one) | "New trailer: Dune: Part Three" | In app |
| `cinema_date` | A film's Norwegian cinema date appears or moves, to a day from today on | "Dune: Part Three in Norwegian cinemas 18.12.2026" | Now |
| `streaming_arrival` | A streaming service in Norway the title was not on before (at most 3 per title and day) | "Dune: Part Two is now on Netflix" | In app |
| `digital_release` (242) | A film not watched yet: its Norwegian digital date appears or moves (ahead), and once when its day has come | "The Quiet Harbour: digital in Norway 14.02.2027", then "The Quiet Harbour: out digitally in Norway" | Now |

A service in Norway is JustWatch's data (through TMDB's watch providers): a push that carries a `streaming_arrival`
ends with "Streaming data: JustWatch" (`noticePush`); in the center the row's credit is NotificationList's own
(`DATA_CREDIT`), so the shared detail line has none.

When a season's start day comes with the news, the premiere notice says it all: no second "announced" notice for the
same season the same day.

### Digital release (22.12.2026, migration 242)

The owner, 22.12.2026: "Also do a check for api and integrations if there some sort of updates or New features we can
use add them and update the files". The check's list (`docs/integrations/tmdb.md`, Log) had this option, whose
description the lead wrote and the owner picked: "Digital release notices — TMDB's release dates per country: tell me
when a film I'm waiting for becomes available to rent or buy digitally in Norway, not only when it reaches a streaming
service."

- **What it reads:** TMDB's release dates for Norway, type 4 ("Digital"), the earliest one — from the answer the daily
  check already asks for each film (no new call; `docs/integrations/tmdb.md`, "Digital release notices"). Fixed logic on
  TMDB's dates in `media_watch_apply`: no model is called.
- **One kind, `digital_release`, two moments** (the same switch for both; Settings → Notifications → Films & TV,
  "Digital release"):
  - **Ahead** — the date appears, or moves, to a day after today: "The Quiet Harbour: digital in Norway 14.02.2027"
    (short, so a phone's row keeps the day in sight), second line "Digital release in Norway · 14.02.2027". This
    follows `cinema_date`'s pattern (the watcher already announces a coming cinema date): at most one per film and Oslo
    day, and never a day that was news within 7 days (a date TMDB flips A → B → A).
  - **When the day has come** — once: "The Quiet Harbour: out digitally in Norway", second line "Out digitally in
    Norway · 14.02.2027". Made when the stored date is today or before, later than the date already counted as out for
    the film (`media_title_state.no_digital_out`), and at most 30 days old.
- **A notice's words never change after it was written** (the owner's review, 22.12.2026): the event says which moment
  it is (`media_title_events.ahead`, fixed when it is written), `notification_extra` hands it on as a fixed code
  (`ahead` / `out`), and the registry builds the words from that — never from the reader's day. A notice written ahead
  still reads "digital in Norway 14.02.2027" after that day.
- **The second line carries the whole fact** (what, where, the day), and fits a phone's row: a long film name cuts the
  title at two lines, never the fact.
- **One unread notice per film** (the owner's review, 22.12.2026). Archived means read (217's rule: the notice moves to
  the Archive tab; nothing is deleted):
  - when a new digital release notice is written, the film's earlier unread ones are archived — so on the day, the
    "ahead" notice gives way to the "out" one, and the owner sees one;
  - when the date moves, the notice that named the old day is archived and the new day is announced;
  - a moved date archives the notices it makes false even when no new one is made (a second move the same Oslo day, a
    flip back to a day that was news within 7 days, a film watched meanwhile): an "ahead" notice of another day, and an
    "out" notice when the new date is still to come. An "out" notice stays when TMDB only corrects the date to another
    day that has also come: the film is out. **Known edge:** after a flip back within 7 days (A → B → A) the film has
    no unread notice until its day comes — both are in the Archive.
- **Never twice:** a date that has come is counted as out (`no_digital_out`) whether or not it was told, so the same
  date is never told on a later run. If TMDB moves the date: an earlier day, or a flip back to a day already told, tells
  nothing; a later day is told once when it has come (and announced ahead if it is still to come).
- **Silent baselines — the first run after the deploy tells nothing** (the lead's decision, 22.12.2026, so that run does
  not flood the owner):
  - a film the watcher **already follows** when 242 arrives (`media_title_state.no_digital_seen` false: every row made
    before it): the first time its digital date is compared is a silent baseline, the same way a title's first snapshot
    is one. The date is stored; a date already passed is counted as out; **no "ahead" notice and no "out" notice comes
    from that first sight**, whatever the date. (A `media-watch` not yet redeployed sends no `no_digital_date` key: such
    a run compares nothing and does not use the baseline up.)
  - from then on the normal rules: a date that appears or moves is announced ahead, and the day is told when it comes
    — also for a film whose date was taken silently at the baseline and then arrives (it was not counted as out).
  - a film **added after the deploy** follows the normal rules from the start: its first snapshot is its baseline as
    for every kind (218) — a digital date already passed is stored and counted as out without a notice, one still
    ahead is stored and told on its day.
- **A film from long ago is never announced** (a builder's decision, 22.12.2026): besides the baselines above, a digital
  date first seen more than 30 days after its day is counted as out without a notice (a contributor filling in an old
  date tells nothing).
- **Only a film the owner has not watched yet** (a builder's decision, 22.12.2026, from the option's words "a film I'm
  waiting for"): bookmarked, or in the library and neither Completed nor Dropped — the Settings line says so
  ("A bookmarked film, or a library film not Completed or Dropped, …"). The daily check still reads and stores every
  film's date (218's "Every show and film in your library …" is unchanged); only this one kind is left out for a film
  already watched or given up. **The owner's answer (22.12.2026):** asked whether a Completed or Dropped film should get it too, the
  owner picked "Unwatched only (Recommended)" (an option the lead offered), so it stays as built.
- **"Digitally", not "to rent or buy":** TMDB has one type for every digital release (its own example notes them "VOD",
  "Netflix", "Prime Video"), so the notice says "out digitally". The notice's panel says how: where to watch lists
  Norway's Rent, Buy and Subscription services (JustWatch's data), and a new line, **Digital release in Norway** ("Out
  since 14.02.2027" / "Comes out 14.02.2027"), states the date — on the panel and on the title's popup alike (the one
  `TitleWatchFacts`), only when TMDB lists a Norwegian digital date.
- **Default: Now (a push)** — the owner's answer (22.12.2026): asked where to be told, the owner picked "Push to phone
  (Recommended)" (an option the lead offered), like the cinema date. It was built as In app first (a builder's decision,
  the rule for a new kind being "what the owner got before it existed"). Its push says the same words and opens the
  center on its row; an archived notice is never pushed; Settings → Notifications changes the channel.
- **No reminder follows it:** 122's release reminder is one per title and follows the cinema date.
- **A film with no Norwegian digital date on TMDB** gets no digital notice (its streaming arrival still comes from the
  watch providers).

**Release reminders follow the dates (122).** A season premiere (new or moved) puts the show's reminder on its start day;
a show without a reminder gets one "on the day" (offset 0). A film's Norwegian cinema date does the same (owner:
"Alert when the Norwegian cinema date is announced or moves, plus a reminder a set number of days before it"): when
the date is news, a film without a reminder gets one with 122's default marks — a week before and on the day
(`{7,0}`) — and its name and poster from the account's own library or bookmark; an existing reminder follows the date
(from the first check on; no notice for that). A moved reminder starts its marks again (`sent_offsets` emptied), the
owner's chosen marks stay. Nothing else makes a reminder: a title gets none unless the owner made one, or a season
start or a cinema date is news (a first snapshot is never news).

**The bookmark** (`media_bookmarks`): a mark on a film that is not out yet. The daily check watches bookmarked films
like library ones, and the weekly report lists them under "Coming up" with their Norwegian cinema date (or the stored
release date) — figures from code, never from the model. Films only; not Wishlist.

## How it works

1. **The daily check** — pg_cron `lascis-media-watch` at 09:00 UTC (10:00 or 11:00 in Oslo, so a Now push comes by day)
   calls the `media-watch` edge function with `x-cron-secret` = Vault's `PUSH_CRON_SECRET` and the body
   `{"trigger": "daily"}` (212's pattern; the function checks it with `sameSecret`).
2. `media-watch` reads `media_watch_targets(user)` — every library title whatever its status, plus bookmarked films;
   the name and poster are the library's (else the bookmark's), cleaned — asks TMDB, and hands the sanitised answers to
   `media_watch_apply(user, items)` in batches of at most 200.
3. `media_watch_apply` compares each item with the stored snapshot (`media_title_state`) and writes the events
   (`media_title_events`), their notices and the new snapshot in one transaction. Each title is locked while it is
   compared, so two runs never both report the same change.
4. A trigger makes each event a notice (`notify_row`, link kind `media_title_event`, dedupe key `<kind>:<event id>`).

**The rules of a change:**

- **The first snapshot of a title is its baseline:** stored, no notice. So the first run, and every title added later,
  is quiet.
- **A null field is unknown, never a change**, and the stored value stays. A list (trailer keys, services) that was
  never known before (null) is that list's baseline; an empty list means "TMDB lists none".
- Trailer keys gather (newest first, at most 50): a key that drops out of TMDB's list and comes back is not news.
  Services are TMDB's list as it is now: a service that leaves and comes back is news again.
- A day in the past is never news, and a reminder never follows one. (One exception, 242: a film's digital date that
  has come is told once — "Digital release" above.)
- **A date that flips** (guardian, 03.12.2026): a season's start day or a cinema date is news at most once per title,
  kind and Oslo day, and a day that was already news for the title within 7 days is not news again (TMDB going
  A → B → A makes no notice for the return). The snapshot and the reminder still follow every move; a reminder's marks
  start again only for a day that was not news within those 7 days (`media_watch_known_day`, `media_watch_news_today`).
- **"Not found":** when TMDB answers 404 for a title, `media-watch` sends `{media_type, tmdb_id, gone: true}` (nothing
  else). That only sets `media_title_state.gone_at` — no notice, the snapshot stays — and `media_watch_targets` leaves the
  title out for 30 days, then it is asked again. Any snapshot clears the mark. A title never snapshotted gets a row with
  no snapshot (`checked_at` null), so its first real snapshot is still its baseline.

### What a batch item is (`media_watch_apply`'s input)

`p_items` is a JSON array (at most 200) of objects with only these keys; anything else refuses the whole call (22023,
nothing written):

| Key | Allowed |
|---|---|
| `media_type` | `movie` or `tv` (required) |
| `tmdb_id` | a whole number 1 – 2147483647 (required) |
| `tv_status` | null or TMDB's show status: `Returning Series`, `Planned`, `In Production`, `Ended`, `Canceled`, `Pilot` (shows only) |
| `season_count`, `next_season` | null or 0 – 500 (shows only) |
| `next_episode` | null or 0 – 10000 (shows only) |
| `next_air_date` | null or `YYYY-MM-DD`, a real day 1900 – 2100 (shows only) |
| `no_cinema_date` | null or `YYYY-MM-DD`, the same range (films only) |
| `no_digital_date` (242) | null or `YYYY-MM-DD`, the same range (films only): Norway's earliest digital release |
| `trailer_keys` | null or up to 50 strings `^[A-Za-z0-9_-]{4,32}$` (duplicates count once) |
| `gone` | null, `false`, or `true` — then the item has no other non-null key besides `media_type` and `tmdb_id` |
| `providers` | null or up to 50 service names: letters (Latin-1 too, so æ, ø, å stay), digits and ` .:+&'!()-`, 1–60 characters, starting with a letter or digit and ending with one (or `+ ! )`) |

An item for a title that is not the account's (not in its library, not bookmarked) is skipped. The answer is
`{"titles": <titles stored: snapshots and "not found" marks>, "events": <events written>}`.

## Tables (218; 242 added two columns and one event kind)

- `media_title_state` — PK (user_id, media_type, tmdb_id); the last snapshot (`title, poster_path, tv_status,
  season_count, next_season, next_episode, next_air_date, no_cinema_date, no_digital_date, trailer_keys, providers,
  checked_at`, `gone_at`: TMDB's last "not found", cleared by a snapshot, and 242's `no_digital_out` — the digital date
  already counted as out: told, or passed without a notice — and `no_digital_seen`: the film's digital date has been
  compared once; false on a row made before 242, whose first comparison is a silent baseline). Written
  only by `media_watch_apply`; the browser reads its own (the weekly report reads `no_cinema_date`).
- `media_title_events` — the notices' link rows (`id, media_type, tmdb_id, kind, title, poster_path, season, air_date,
  provider, video_key, created_at, seen_at`, and 242's `ahead`), one shape per kind (`digital_release`: a film with its
  day in `air_date` and its moment in `ahead` — written before the day, or once it had come; null for every other kind). Written only by `media_watch_apply`; the browser reads
  its own and sets `seen_at`. `seen_at` and the notice's `read_at` follow each other (212's one "read" for film news); a
  removed event archives its notice (217).
- `media_bookmarks` — `id, user_id, tmdb_id, title, poster_path, created_at`, unique (user_id, tmdb_id); the browser's
  under row level security and the owner lock; audited (Activity's Undo).

The notices' words, second lines and addresses are the registry's (`notificationKinds.ts`, mirrored in `push-send`):
the season ("Season 3") and the service's name come from the event (`notification_extra`); the address is the center,
`/notifications` (`noticeRoute`; a single notice's push adds `notice=<id>`, and the center opens that row — 21.12.2026,
owner: "those should show more info when clicked (takes me to notification center) and in notification center it
self."). In the center a row opens its panel; its **Open** is the title's popup. A push sent before 21.12.2026 carries
`/media?tmdb=<id>&type=<movie|tv>` (from the claim's typed TMDB id and type) and still opens the popup there
(`noticeTitleFromSearch` reads it back on landing).

## When TMDB can't be used

Nothing silently fails: when TMDB refuses the server's read token, or it is missing (`TMDB_READ_TOKEN`), `media-watch`
calls `notify_service_problem(user, 'tmdb')` — a `sign_in_failed` notice with the service `tmdb` (218 added it to every
service allow-list), "TMDB needs a working key · Film and TV alerts are paused · put a working token in
TMDB_READ_TOKEN (Supabase → Edge Functions → Secrets)", at most one per Oslo day and none while one is unread. The next
`media_watch_apply` that stores anything (a snapshot or a "not found") archives it.

## Security (what an attacker controlling each input could do)

- **`p_items`** passes TMDB's answers through our own function — still input. Every key is allow-listed and every
  value an allow-list, a range or a pattern; nothing in it becomes a URL, a path or the target of a write with outside
  credentials. A trailer key and a service name are shown as text; the screen builds a trailer's address on its fixed
  host from a checked key. The tables check the same shapes again (`media_watch_list_ok`), the last line.
- **The title and poster** of an event come from the account's own library or bookmark — browser-written, so cleaned
  (zero-width, bidi format and control characters out, at most 300 characters; a poster only with TMDB's path shape) — never from `p_items`.
- **The browser** can't call `media_watch_apply`, `media_watch_targets` or the claim, can't write a snapshot or an event,
  and of an event changes only `seen_at`. The notice trigger acts only on the server's inserts (an allow-list of roles,
  212's rule). Both functions are SECURITY INVOKER, service role only, `search_path = ''`, every query scoped to
  `p_user`, who must be in the owner lock's list.
- **The timer** reads its secret from Vault inside the job; the Actions log shows no secret.
- Ask AI has no tool that reaches these tables.
- **`no_digital_date` (242)** is one more key of `p_items`, checked like the cinema date (`media_watch_day`: a real
  `YYYY-MM-DD` from 1900 to 2100, else the whole call is refused). It becomes a date column and a notice's `due_on`,
  shown as DD.MM.YYYY: never an address or the target of a write. TMDB's `note` beside it (free text) is never read. A
  forged or vandalised date can at worst make one wrong notice per film and day, and archive that film's own unread
  digital release notices (archived, never deleted: they are in the Archive tab) — the archive step names `p_user`, the
  kind and the film in every statement. The browser's rights are unchanged (no new table, no SECURITY DEFINER, no new
  right; it cannot write `ahead` or `no_digital_seen`).

## Checks

- `scripts/verify-db-media-alerts.mjs` + `scripts/db-tests/media-alerts/` — 218 twice on a throwaway Postgres 16: the
  baseline makes no notice, each kind fires once and a repeat adds nothing, a moved date fires again, a null field is no
  change, bad input is refused and writes nothing, "not found" marks without a notice and is skipped for 30 days, the browser can't call the functions or write the state or events, a
  bookmark is its owner's only, the reminders follow; statically the rights, the owner lock, the timer and the registry
  against 218's kind lists.
- `scripts/verify-notifications.cjs` — the five kinds' words, their address, the landing parser and push-send's claim
  mapping; the digital release's words for each moment (the same on every reader's day), its second line's length,
  its push, its Settings words and its place in Films & TV.
- `scripts/verify-db-digital-release.mjs` + `scripts/db-tests/digital-release/` — 218's setup, then 242 twice: 218's own
  scenarios pass again under 242's `media_watch_apply` (every notice it made is still made), then the baseline (a date
  already passed is never announced), a date ahead appearing, moving and flipping, the day coming (told once), a date
  found already passed, the 30 days, an earlier and a later corrected date, a Completed, a Dropped and a bookmarked
  film, bad input, the browser's rights, the feed and the push's claim; announced ahead and then its day (one unread
  notice, the earlier one archived, nothing deleted), a moved date (the old notice archived), and a film followed
  before 242 (its first comparison silent whatever the date, an old `media-watch` not using the baseline up, then the
  normal rules, its silently taken date told on its day). Statically: no new table, right, delete or SECURITY DEFINER,
  every line of 218's `media_watch_apply` and of 221's `notification_extra` still in 242's, and the registry's words
  never reading the reader's day.
- `scripts/verify-media-watch.cjs` — `media-watch` on TMDB's example shapes: Norway's earliest type 4 day, several
  entries of the type, an entry without a note, hostile values; the keys it sends against `media_watch_apply`'s list.
- `scripts/verify-notice-media-panel.cjs` — `titleFacts.digitalRelease` and its place in `TitleWatchFacts`.

Not tested here: the live TMDB answers (`media-watch`, `docs/integrations/tmdb.md`), the iPhone push; for the digital
release also a real run of the daily check with 242 applied.
