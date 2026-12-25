# ES-DE sync: the Odin 3 → the Games page

How the handheld's EmulationStation-DE (ES-DE) library reaches the Games page: what runs on the
device, when, what it sends, what it never does, and what to do when something goes wrong.
Server contract: [`docs/games/screenscraper-integration.md` §10](games/screenscraper-integration.md#10-the-es-de-import-contract--esde-sync-import_esde_games).
The retired RP6 widgets (September–October 2026): [`archive/rp6-termux-widgets.md`](archive/rp6-termux-widgets.md).

**Device:** AYN Odin 3 (Android 15) · **Termux:** the GitHub build 0.118.3 + Termux:Tasker 0.9.0 ·
**Tasker:** 6.7.9 · **Last device check:** 21.12.2026 (first real sync, then every widget button and the screen-off sync).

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
- "Add a widget with the syncs we have. And explain me what they are what they do" — the
  **Lascis Board** home-screen widget (below).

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
| The screen turns off | Tasker profile **Board Sync - Screen Off** → task **Board Sync Sleep** → task **Board Tool** → Termux:Tasker → `board-sync sleep` | One sync (below), then a notification with the result, then the widget shows it |
| By hand | The widget's **Sync** button, or the Tasker task **Board Sync** → `board-sync manual` | The same sync |
| The other buttons | The widget (next section) | Full sync, preview, status, setup check |
| In Termux | `python ~/.local/share/esde-sync/board_sync.py sync` (or `status`, `doctor`) | The same commands, with every step printed |

### The home-screen widget

A Tasker widget named **Lascis Board** (3 × 2 cells). Its top line is the last sync: when, what
started it and its result, e.g. `21.12.2026 21:14 (screen off) · Synced · no changes · queue 1`.
It refreshes after every run, the screen-off sync included. While a button's run is going it shows
`Running: <mode> …` and hides the buttons, so a run can't be started twice. Every result also comes
as a **Lascis Board** notification.

| Button | Runs | What it does | Writes to the board? |
|---|---|---|---|
| **Sync** | `board-sync manual` | The normal sync: new games, changed play figures and favorites, the Play Queue, a backup first if the game lists changed. Same as the screen-off sync. | Yes, only what changed (and on the Odin: the Play Queue file and a backup) |
| **Full sync** | `board-sync full` | The same, but sends every game's play figures again, not only the changed ones. For when the board and the Odin may disagree (a restored database). **It replaces play time, launch count and last played that were edited on the Games page with the Odin's numbers** — a normal Sync leaves such an edit alone until the game is played again. There is no "are you sure?" step. | Yes, every game |
| **Preview** | `board-sync preview` | Reads the card and the board and says what a sync would do (`Dry run · 3 to update · 1 new · queue 12 · nothing written`). No backup, no Play Queue file. | No |
| **Status** | `board-sync status` | The last run, a batch waiting to be resent, failed runs since the last good one, the newest backup. | No |
| **Check** | `board-sync check` | The setup check (`doctor`): Python, storage access, the card, the board address, the secret, the backup folder, the Play Queue folder, the Tasker script. Shows only what needs a look, then `Doctor: all checks passed` or how many to fix. | No |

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
   A file that is new but whose game is already in the library — the same title on the same
   system, exactly one such game — is added to that game as one more copy instead of becoming a
   second game (since 24.12.2026, below). The notification still counts it as "new".
   Batches of 150. Each batch is saved to disk before it is sent and forgotten only after the
   server confirms it.
7. **Play Queue** — reads the Games page's Play Queue and writes it, in queue order, to
   `ES-DE/collections/custom-Play Queue.cfg` (one `%ROMPATH%/<system>/<file>` line per game). Only
   that file; written only when it changed, and the old file goes into a backup first
   (`…_play-queue.tar.gz` when nothing else changed). ES-DE lists a custom collection in its own
   sort order, so the queue order may not show in ES-DE.
8. **Report** — sends the run's result and the library health counts to the server (the run log,
   below), and writes `last-run.json` and a line in `sync.log` on the device.
9. **ROM hashes** — up to about a minute on the ROM files not worked out yet, then their hashes are sent (since
   24.12.2026, [below](#the-rom-files-hashes-24122026)).
10. **Notify** — the one line the program prints is the notification text (Tasker's notification
   category **Lascis Board**), e.g.
   `Synced · 3 updated · 1 new · queue 12` or `Sync failed: no network — kept for next time`.
   Progress goes to `sync.log`, not to the notification. Before the first request the sync waits
   up to 60 seconds for the network (Wi-Fi may still be reconnecting).

### The ROM files' hashes (24.12.2026)

A hash is a file's fingerprint: a short code worked out from its content, the same for every copy of that exact file and
different for any other. ScreenScraper keeps the hashes of the ROMs it knows, so with it a game is found by the file
itself, even under another name (`docs/games/screenscraper-integration.md` §16.8; the lead's reading of the owner's
"Do all that will help", 24.12.2026).

- **When:** last of all — after the play figures, the Play Queue and the run log are sent and the run is on record as
  good (`last-run.json`, `sync.log`), so a run stopped in the middle of this loses nothing. It can't fail a sync:
  whatever goes wrong here is one line in `sync.log`, and the next sync goes on. What it does delay is the
  notification and the widget: while files remain, they come up to about a minute later.
- **What is worked out:** the size, CRC32, MD5 and SHA1 of each game's file as it is; for a ZIP with exactly one file
  inside, also that file's size and CRC32, read from the ZIP's own list (nothing is unpacked).
- **Skipped:** files over **128 MB** (nearly every disc image and Switch package, most 3DS games and the biggest DS
  ones; older cartridges are all smaller), empty files, folders, playlists and shortcuts (`.m3u`, `.cue`, `.desktop` …), and a file that
  cannot be read this time.
- **How long:** at most about **60 seconds** a sync: games that are new on the board first, then files that changed
  since the board got their hashes, then the smallest ones. The
  rest follows in the next syncs. A file is worked out once and remembered by path, size and date
  (`~/.local/state/esde-sync/rom-hashes.json`); it is read again only when it changes.
- **What is sent:** each game's hashes once, on their own — never with play figures, so numbers edited on the Games page
  stay. A Full sync sends all known hashes again. The notification does not count them.
- **A replaced file:** the board never keeps hashes that are no longer the file's. When a file changed and its new
  hashes can't be worked out in this sync — it is over the limit now, empty, can't be read, or the minute was over —
  the old ones are cleared on the board; the new ones follow when they are known.
- **Preview** reads no ROM and writes nothing.
- A board that does not take hashes yet (the function from before) gets none; they wait on the Odin.

### No second copy of a game that is already there (24.12.2026)

Owner, 23.12.2026: "If there is a duplicate it should match and merge with the one comes from Odin
syncs". Before, the sync knew a game only by its file (system + path): a game added by hand, kept
from the RP6 under another path, or a renamed ROM came in as a second game. Now the server looks
for the same game first — the same title once region tags, brackets, case and accents are dropped,
on the same system, among the retro games that are not hidden:

- **one found, without a file of the Odin's on that system yet** — the Odin's file becomes one more copy (a "variant") of that game. The game keeps
  its title, texts, pictures, status and rating; it gets the play figures, favorite and "Last
  synced" like any game the sync updates.
- **one found that has a file of the Odin's already** — a new game (since 25.12.2026, see below).
- **none found** — a new game, as before. Two new files of one title in the same sync are two games.
- **several found** — a new game, as before; they are listed in Games → Fix → Duplicates.
- **never matched:** a hack, homebrew, prototype, beta, demo or the like (by the tags in its name),
  and a title in letters the rule cannot read as a–z (Japanese, for one). Those come in as their own
  game.

**Two files the Odin sent stay two games** (owner, 25.12.2026: "News about duplicate. If Odin has sent duplicate it should stay as duplicate and do not merge it."). From 24.12.2026 until then
the sync put a second file into the first one's game, and Merge all merged such copies too. What was
joined in that day is not taken apart by itself. A merge has its Undo for 30 days (Games → Fix →
Duplicates). A file the **sync** put into a game was no merge and has no Undo: delete that version in
the game's popup, and the next sync brings it back as its own game (from reading the code, not tried).
Two side effects. The board cannot tell a renamed or moved ROM from a second one (the sync never says
that a file is gone), so it comes in as its own game and your rating and notes stay on the old one.
And one narrow way to join two remains: a file the RP6 left that the Odin reports for the first time
in a later request than the second file of the same game.

The other copies that already exist are merged there, with one **Merge all** button and Undo
(`docs/features/games.md`). The rule lives on the server; the Odin's program did not change and
needs no reinstall.

**What the board knows about the Odin's files.** A copy counts as "the Odin sent it" when its file
has a favorite flag on the board: only the Odin's program sends that flag (since 21.12.2026), with
every game, so a file the RP6 left behind never has it. The sync never says that a file was
deleted from the card later — it simply stops mentioning it — so the board cannot tell a file that
is gone from one that was not played.

### What it never does

- Upload a picture or a ROM, or delete a game anywhere.
- Change a title, description or anything else you edited on the Games page (only play figures,
  favorite, broken and the file's own hashes change on an existing game; a new file of it is added as one more copy).
- Write to `gamelist.xml` or any ES-DE file other than `custom-Play Queue.cfg`.
- Print, log or store the device secret anywhere but its private file.

## What the server records

- **Play figures** on `game_platforms` / `games` as before (and the Backlog → Playing move after
  30 minutes of recorded play, unchanged).
- **File hashes** — `esde_rom_hashes` on the variant (migration 247): for ScreenScraper's lookups; no list shows it.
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
3. Tasker: import the **Lascis Board Sync** project (below). A reinstall of the scripts keeps it.
4. ES-DE, once, after the first sync has written the file: Main menu → **Game collection
   settings** → **Custom game collections** → tick **Play Queue**. Don't create it with "Create new
   custom collection" and don't add games to it in ES-DE — the next sync replaces its contents with
   the board's queue.

To update: copy the new folder and run `install.sh` again. It keeps the secret and the sync state; Tasker and the
widget need no change. The version of 24.12.2026 (2.1.0) adds the ROM hashes: press **Sync** a few times after it (or
let the screen-off syncs do it) until `sync.log` no longer says "left for the next syncs".
To replace the secret (after setting a new one in Supabase): `bash install.sh --new-secret`.

### The Tasker project (set up 21.12.2026, widget added the same day)

The project is a file in this repo: `scripts/esde-sync/tasker/Lascis_Board_Sync.prj.xml`, exported
from the Odin's Tasker. To set it up on a device: copy it to `Tasker/projects/` on the internal
storage, then in Tasker long-press the house tab at the bottom → **Import Project**. Tasker needs
file access for the import (it asks); it can be taken back afterwards. A change made in Tasker is
exported again (long-press the project tab → Export → XML to Storage) and committed here, so the
file and the device stay the same.

| Item | What it does |
|---|---|
| Task **Board Tool** | Every run. Takes the mode from the widget button (`%mode`) or from Board Sync / Board Sync Sleep (`%par1`; neither → `manual`). Shows `Running: <mode> …` on the widget (not for `sleep`), runs Termux:Tasker `board-sync <mode>` (wait for the result, timeout 1000 s — longer than the script's own 15-minute limit — continue after an error), notifies `Lascis Board` with the result (`Sync failed: Termux did not answer` when there is none; notification category **Lascis Board**), then runs Board Widget. |
| Task **Board Widget** | Runs `board-sync widget` (one line: the last sync) and draws the widget with it and the five buttons (Widget v2, custom layout). Run it by hand once after adding the widget. |
| Task **Board Sync** | Board Tool with `manual` (kept for a Tasker shortcut). |
| Task **Board Sync Sleep** | Board Tool with `sleep`. |
| Profile **Board Sync - Screen Off** | Event → Display → Display Off → Board Sync Sleep. |

To add the widget: long-press the home screen → **Widgets** → Tasker → **Widget v2** → Add → name
it exactly `Lascis Board` → resize it to 3 × 2 → run the task **Board Widget** once in Tasker.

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
| Sync state, waiting batch, failures, ROM hashes, log | `~/.local/state/esde-sync/` |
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
| `Sync skipped: another sync is already running` | Nothing wrong; one sync at a time (it may be working on ROM hashes for up to a minute). |
| `ROM hashes stopped (…)` in `sync.log` | The sync itself went through; the next one goes on with the hashes. |
| `SD card or ES-DE folder not found` | Card missing or Termux lost its storage access: Android Settings → Apps → Termux → Permissions → Files → Allow all. |
| `device secret refused` | The secret on the Odin and in Supabase differ: set a new one in Supabase, then `bash ~/.local/share/esde-sync/install.sh --new-secret`. |
| `ES-DE is still saving` | A game list changed while reading; the next run tries again. |
| `the board refused the data` | Nothing was written for that batch; `sync.log` names the entries. |
| No notification at all | Tasker → is the profile on? `doctor` in Termux; Tasker needs the Termux "Run commands" permission. |
| `Preview failed: …` / `Status failed: …` / `Check failed: …` | The same meanings as the sync lines above, for that button. |
| The widget says `Termux did not answer` | Termux:Tasker returned nothing: open Termux once, then press a button again. |
| The widget stays on `Running: …` | The run is still going (a full sync takes about a minute) or Tasker stopped; it is redrawn by the next run, or by running **Board Widget** in Tasker. |
| The widget shows "Configure contents…" | It isn't named `Lascis Board`, or Board Widget hasn't run yet. |

To restore a game list from a backup: close ES-DE, then in Termux (one system, here `snes`):
`tar -xzf /storage/emulated/0/Saves/es-de-gamelists/<file>.tar.gz -C <card>/ES-DE gamelists/snes/gamelist.xml`
(the archive holds `gamelists/<system>/gamelist.xml`, and `collections/custom-Play Queue.cfg` when
the queue changed).

## Validation

`node scripts/verify-esde-sync-device.cjs` (runs `scripts/esde-sync/test_board_sync.py`),
`node scripts/verify-esde-import-rules.cjs`, `node scripts/verify-esde-sync-edge.cjs` (the server's
handler, with the title matching), `node scripts/verify-esde-title-match.cjs` (the title rule, in
the app's source and in the function's copy), `node scripts/verify-db-esde-sync-v2.mjs` and
`node scripts/verify-db-esde-rom-hashes.mjs` (both need the test Postgres), `bash -n scripts/esde-sync/install.sh`.

## Dated record

- **21.12.2026** — rewrite for the Odin 3 (this guide). Retired: `esde-media-sync` (cover uploads,
  variant deletion), `esde-content-sync` (original images, XML source), the five RP6 widgets and
  their scripts. Termux replaced by the GitHub build (the Play Store build has no way for Tasker to
  start it).
- **21.12.2026** — first real sync on the Odin (1,017 games, 12 new). The Lascis Board widget:
  `board-sync` gained `full`, `preview`, `status`, `check` and `widget`; the Tasker project became
  a file in the repo (`scripts/esde-sync/tasker/`) with one Board Tool task and a notification
  category.
- **24.12.2026** — the server stops making a second copy of a game that is already in the library
  (the same title on the same system); the device program is unchanged.
- **24.12.2026** — program version 2.1.0: the size and hashes of the ROM files, worked out after everything else and
  sent once per file. The Odin needs the update (above); the board takes both versions. Not yet run on the device.
