# ES-DE sync: the Odin 3 → the Games page

How the handheld's EmulationStation-DE (ES-DE) library reaches the Games page: what runs on the
device, when, what it sends, what it never does, and what to do when something goes wrong.
Server contract: [`docs/games/screenscraper-integration.md` §10](games/screenscraper-integration.md#10-the-es-de-import-contract--esde-sync-import_esde_games).
The retired RP6 widgets (September–October 2026): [`archive/rp6-termux-widgets.md`](archive/rp6-termux-widgets.md).

**Device:** AYN Odin 3 (Android 15) · **Termux:** the GitHub build 0.118.3 + Termux:Tasker 0.9.0 ·
**Tasker:** 6.7.9 · **Last device check:** _filled in after the first real run_.

## What the owner asked for (21.12.2026)

- "It should not upload images we can remove that one. Instead on the lascis board it will show me
  that this is not completed" — no picture leaves the device; a game without a cover is listed by
  Needs review as "No cover art".
- Sync when the device goes to sleep, and by hand; a check whether it worked; "If not we need a
  backup!" — a failed run keeps its work and tries again, and the game lists are copied before
  every sync.
- The real copy of the scripts lives on the device; the SD card keeps a copy; no hard-coded card.
- Play Queue on the Odin, favorites, "Last synced", "Continue playing" (games played 30 min+, in
  Analytics only) — the screens come in the next PR; this one starts recording the data.

## Words used here

- **Termux** — a Linux terminal app for Android; the sync is a Python program that runs inside it.
- **Tasker** — an Android automation app; it notices the screen turning off and starts the sync
  through **Termux:Tasker**, a small add-on that lets Tasker run a Termux script and read its answer.
- **Edge function** — a small program on the Supabase server; `esde-sync` receives the device's data.
- **Device secret** — a long password only the Odin and the server know (`ESDE_SYNC_SECRET`); it
  proves a request comes from the Odin. It lives in Termux's private storage and in Supabase's
  function secrets, nowhere else.

## What runs, and when

| When | What starts it | What happens |
|---|---|---|
| The screen turns off | Tasker profile **Board Sync - Screen Off** → task **Board Sync Sleep** → Termux:Tasker → `board-sync sleep` | One full sync (below), then a notification with the result |
| By hand | Tasker task **Board Sync** (run it from Tasker, or add a Tasker task shortcut to the home screen) → `board-sync manual` | The same sync |
| Any time, to look | Termux: `python ~/.local/share/esde-sync/board_sync.py status` (or `doctor`) | Prints the last run, anything queued, failures and the newest backup; `doctor` checks the setup |

The sleep sync runs straight away, while Android still allows network (Doze, Android's deep sleep,
starts about a minute later; Termux and Tasker are on Doze's exception list). The separate
**Odin Sleep Saver** Tasker project turns on airplane mode only after 3 hours asleep, long after
the sync has finished.

### One sync, step by step

1. **Lock** — if a sync is already running, the new one stops at once with
   `Sync skipped: another sync is already running`; two never write at once.
2. **Find the card** — looks for `ES-DE/gamelists` on every mounted card (no card id is stored).
   Android does not let apps list `/storage`, so the cards are read from the system's mount
   list (`/proc/self/mounts`). No card → the run fails with "SD card or ES-DE folder not found";
   nothing is sent. The folder of the last good run is remembered: if a different ES-DE folder
   turns up later, the run stops ("ES-DE folder changed — run with --use-card once to accept")
   instead of sending another library's numbers.
3. **Read** every `gamelist.xml` (ES-DE saves them at once — its *Save metadata* setting
   (`SaveGamelistsMode`) is "always"). Skipped: launcher systems, macOS `._` files, Switch
   updates/DLC, games whose ROM file is gone, games hidden in ES-DE, and a game whose system or
   path is longer than the server accepts (64 / 1,024 characters). Text longer than the server's
   limits (500 characters, a description 20,000) is cut before sending. The run stops if a file changes while it is being read.
4. **Backup** — if the game lists changed since the last copy, all of them are packed into
   `Saves/es-de-gamelists/<date>_<time>.tar.gz` on the Odin's **internal** storage (so a dead SD
   card cannot take the copies with it). The newest 30 are kept (about 2 MB each).
5. **Send what is waiting** — a batch that was saved but never confirmed by the server (a lost
   connection, a crash) is sent first, refreshed with the card's current numbers. If the same
   batch fails three runs in a row, that run and every one after it reports the failure to the board too
   ("same batch failed N runs in a row") while still trying.
6. **Send the changes** — games not yet on the Games page are added (text only: title, description,
   developer, publisher, genre, players, release date, rating); games already there get their play
   count, play time, last played, favorite and "broken" flag, but only when one of those changed.
   Batches of 150. Each batch is saved to disk before it is sent and forgotten only after the
   server confirms it.
7. **Play Queue** — reads the Games page's Play Queue and writes it, in queue order, to
   `ES-DE/collections/custom-Play Queue.cfg` (one `%ROMPATH%/<system>/<file>` line per game). Only
   that file; written only when it changed, and the old file goes into a backup first
   (`…_play-queue.tar.gz` when nothing else changed). ES-DE lists a custom collection in its own
   sort order, so the queue order may not show in ES-DE.
8. **Report** — sends the run's result and the library health counts to the server (the run log,
   below), and writes `last-run.json` and a line in `sync.log` on the device.
9. **Notify** — the one line the program prints is the notification text, e.g.
   `Synced · 3 updated · 1 new · queue 12` or `Sync failed: no network — kept for next time`.
   Progress goes to `sync.log`, not to the notification. Before the first request the sync waits
   up to 60 seconds for the network (Wi-Fi may still be reconnecting).

### What it never does

- Upload a picture or a ROM, or delete a game anywhere.
- Change a title, description or anything else you edited on the Games page (only play figures,
  favorite and broken change on an existing game).
- Write to `gamelist.xml` or any ES-DE file other than `custom-Play Queue.cfg`.
- Print, log or store the device secret anywhere but its private file.

## What the server records

- **Play figures** on `game_platforms` / `games` as before (and the Backlog → Playing move after
  30 minutes of recorded play, unchanged).
- **Favorites** — `esde_favorite` on the variant and on the game (true when any variant is a
  favorite in ES-DE). One direction: ES-DE → the Games page.
- **Play sessions** (`game_play_sessions`, migration 240) — when a sync raises a game's play time or
  launch count, the database writes one row with the difference and the time ES-DE says it was last
  played (never later than now). A sync covers everything since the previous one, so one row can
  hold several real sessions. The difference is measured against a server-only record of what the
  sync last reported (`esde_play_baseline`), never against figures the app lets you edit — so an
  edit on the Games page or an Activity Undo cannot fake or double a session. The record was
  started from the RP6's last figures, so the Odin's first sync records the play since then. A game
  the sync adds starts from the figures it arrives with (play before its first sync is not a
  session); a never-played game's first play counts. A session is capped at the time since the
  last report plus an hour; nothing is written on a decrease, when the same batch arrives twice,
  or for a jump over 240 hours or 100,000 launches (a restored or copied game list). A figure the
  sync did not change keeps its record, whatever the app holds. Deleting a game keeps its sessions
  (unlinked); Undo links them back. After an Undo puts a deleted game back, its next sync records
  no session for that one interval and starts a new record. This is what "hours per week" will be counted from.
- **Run log** (`esde_sync_runs`, migration 240) — one row per run that reached the server: when,
  sleep or manual, ok or failed, counts, the health report, and how many runs failed since the last
  good one (those could not report themselves). Rows older than 180 days are removed.

## Library health report

Counted on every run and sent with the run log: games on the card, games without a cover file,
empty (0-byte) cover files, games ES-DE marks broken, ROMs missing for a listed game, hidden games,
Switch add-ons skipped. The Games page's own checks (Analytics → Health, Needs review) stay as they
are.

## Install or update

Files: `scripts/esde-sync/` in this repo. The device holds an installed copy, not a checkout.

1. Copy the `scripts/esde-sync/` folder to the Odin (any folder; the SD card's `Download` works).
2. In Termux: `bash <that folder>/install.sh`. On the first install it asks for the device secret at
   a hidden prompt (nothing shows while typing). It copies the program to
   `~/.local/share/esde-sync/`, writes `~/.config/esde-sync/config.json` (the server address only),
   installs `~/.termux/tasker/board-sync`, keeps a copy on the card in `ES-DE/scripts/esde-sync/`,
   then runs `doctor` and a dry run (reads everything, sends nothing).
3. Tasker: the **Lascis Board Sync** project (below). It is set up by hand once; a reinstall of
   the scripts keeps it.
4. ES-DE, once, after the first sync has written the file: Main menu → **Game collection
   settings** → **Custom game collections** → tick **Play Queue**. Don't create it with "Create new
   custom collection" and don't add games to it in ES-DE — the next sync replaces its contents with
   the board's queue.

To update: copy the new folder and run `install.sh` again. It keeps the secret and the sync state.
To replace the secret (after setting a new one in Supabase): `bash install.sh --new-secret`.

### The Tasker project (set up 21.12.2026)

Project **Lascis Board Sync**, two tasks and one profile:

| Item | Setting |
|---|---|
| Task **Board Sync** | 1. Plugin → Termux:Tasker: executable `board-sync`, arguments `manual`, "Execute in a terminal session" off, "Wait for result for commands" on; Timeout 1000 s (longer than the script's own 15-minute limit); Continue Task After Error on. 2. Notify: title `Lascis Board`, text `%stdout`, if `%stdout` is set. 3. Notify: title `Lascis Board`, text `Sync failed: Termux did not answer`, if `%stdout` isn't set. |
| Task **Board Sync Sleep** | A copy of Board Sync with the argument `sleep`. |
| Profile **Board Sync - Screen Off** | Event → Display → Display Off → Board Sync Sleep. |

Tasker holds `com.termux.permission.RUN_COMMAND` (granted over USB), and Termux and Tasker are both
on Doze's exception list (`dumpsys deviceidle whitelist`), which is what Android shows as battery
"Unrestricted". Tested 21.12.2026 with a stand-in script: screen off → the notification arrived
from the dozing device.

### Where things live on the Odin

| What | Where |
|---|---|
| Program | `~/.local/share/esde-sync/` (Termux private) |
| Server address | `~/.config/esde-sync/config.json` |
| Device secret | `~/.config/esde-sync/secret` (mode 600) |
| Sync state, waiting batch, failures, log | `~/.local/state/esde-sync/` |
| Termux:Tasker script | `~/.termux/tasker/board-sync` |
| Game list backups | `/storage/emulated/0/Saves/es-de-gamelists/` |
| Copy of the program | `<card>/ES-DE/scripts/esde-sync/` |
| Play Queue collection | `<card>/ES-DE/collections/custom-Play Queue.cfg` |

## Troubleshooting

| Notification / output | Meaning and next step |
|---|---|
| `Synced · …` | Worked. |
| `Sync failed: no network — kept for next time` | The work stays queued; the next sleep or a manual sync sends it. ("kept for next time" appears only when a batch is waiting.) |
| `… — same batch failed N runs in a row` | The same waiting batch keeps failing: `python ~/.local/share/esde-sync/board_sync.py status` and `sync.log` show why (the Games page shows the run log after the next PR). To give that batch up, delete `~/.local/state/esde-sync/pending.json`; the next run rebuilds what is still needed. |
| `Sync failed: stopped unexpectedly (exit N)` / `Sync failed: Termux did not answer` | The program crashed or Termux did not run it; `doctor` in Termux, and `sync.log`. |
| `Sync failed: took over 15 minutes` | Stopped by the time limit; the next run continues. |
| `ES-DE folder changed — run with --use-card once to accept` | Another card or ES-DE folder was found. If it is the right one: `python ~/.local/share/esde-sync/board_sync.py sync --use-card`. |
| `Synced, but the run log could not be saved` | The games went through; only "Last synced" missed this run. |
| `Sync done, but the board refused the run log (too many runs today)` | More than 100 runs in a day reached the server; the cap protects the database. |
| `Sync skipped: another sync is already running` | Nothing wrong; one sync at a time. |
| `SD card or ES-DE folder not found` | Card missing or Termux lost its storage access: Android Settings → Apps → Termux → Permissions → Files → Allow all. |
| `device secret refused` | The secret on the Odin and in Supabase differ: set a new one in Supabase, then `bash ~/.local/share/esde-sync/install.sh --new-secret`. |
| `ES-DE is still saving` | A game list changed while reading; the next run tries again. |
| `the board refused the data` | Nothing was written for that batch; `sync.log` names the entries. |
| No notification at all | Tasker → is the profile on? `doctor` in Termux; Tasker needs the Termux "Run commands" permission. |

To restore a game list from a backup: close ES-DE, then in Termux (one system, here `snes`):
`tar -xzf /storage/emulated/0/Saves/es-de-gamelists/<file>.tar.gz -C <card>/ES-DE gamelists/snes/gamelist.xml`
(the archive holds `gamelists/<system>/gamelist.xml`, and `collections/custom-Play Queue.cfg` when
the queue changed).

## Validation

`node scripts/verify-esde-sync-device.cjs` (runs `scripts/esde-sync/test_board_sync.py`),
`node scripts/verify-esde-import-rules.cjs`, `node scripts/verify-db-esde-sync-v2.mjs` (needs the
test Postgres), `bash -n scripts/esde-sync/install.sh`.

## Dated record

- **21.12.2026** — rewrite for the Odin 3 (this guide). Retired: `esde-media-sync` (cover uploads,
  variant deletion), `esde-content-sync` (original images, XML source), the five RP6 widgets and
  their scripts. Termux replaced by the GitHub build (the Play Store build has no way for Tasker to
  start it).
