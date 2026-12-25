# Games — plan for the next round (written 23.12.2026; parts 1, 2 and 3 and steps 1 and 2 of part 4 are built)

A plan, not a description: `docs/features/games.md` says how the page works today. Delete this file when its last
part has shipped.

## What the owner asked (23.12.2026)

> "Gaming Page has issues as well. Especially fixing scrapping is not easy. If a game is not scrapped it's not easy to
> just quick button and fix them all by queue. If there is a duplicate it should match and merge with the one comes
> from Odin syncs. See that page and do a performance fix also general experience should be better . Visual as well
> seems like a legacy system"

The owner's answers to the lead's four questions, the same day (the option texts are the lead's):

| Question | The owner picked |
|---|---|
| What may the "fix all" queue save without asking? | "Sure matches only (Recommended)" — a game is saved by itself when ScreenScraper matches its exact file; a name-only match waits in a short list for one tap |
| Where does the queue run? | "In the app (Recommended)" — while the Games page is open, with its progress shown; it pauses when the page is left |
| The same game twice on one platform (one from the Odin sync, one older)? | "List, then one button" — the sure duplicates in a list, one "Merge all" button; the sync stops making new copies |
| The new look? | "Pictures first (Recommended)" — two or three pictures at phone size, the owner picks before anything is built |
| Which of the three looks (24.12.2026)? | "C" — the app's header, tabs and popups with a cover grid like Media's; pictures and notes in `docs/design/games-look/` |
| Wishlist and Completed as choices of the status filter; IGDB and the Steam / PlayStation tabs under a small "More" menu (24.12.2026)? | "Ok" to each |
| Which copy a merge keeps, and Undo (24.12.2026)? | "If Odin has sent a file about that game and it exists then it wins the duplicate merge process. If there are no Odin file than the one that have more data wins. If they are identical just merge them." and "Undone yes" |
| Two copies that both came from the Odin (25.12.2026)? | "News about duplicate. If Odin has sent duplicate it should stay as duplicate and do not merge it." |

Then: "Only easy jobs now. We will continue later" and "Just make a deep plan"; on 24.12.2026, on this plan: "Go".
Parts 1, 2 and 3 were started that day, each on its own branch; Part 4 was built after they had merged, because it
rebuilds the screens they change.

## What the lead checked in the code (main b939ec76) — check again before building

- **Scraping many games today** (`TgScrapeBatch`, `screenscraper-sync`): "Find matches for the next 10" (`find_batch`,
  at most 10), tick, "Save N ticked" (`apply_batch`, at most 5 a call, 60 s deadline). A library is worked through ten
  at a time by hand. A lookup's order is previous id → file name (verified) → name; `EXACT_BASES` in `ssPlan.ts` are
  hash, file name, serial and id. Lookups stop below 300 requests or 50 misses left for the day (the account's
  allowance is shared with the handheld's own scraper). A game ScreenScraper does not know is remembered in the
  journal (`scrape_decisions`, decision `no_match`). Every save has Undo, per game and per run.
- **Why duplicates appear** (`supabase/functions/esde-sync/index.ts`): the sync finds a game only by its variant's key
  (system + path). Anything else is created as a new game. So a game that is already in the library without that
  exact file — added by hand, kept from the old handheld under another path, a renamed ROM — becomes a second copy.
- **Merging today:** Advanced → Duplicates lists games that share a title or a cover (`tgDuplicates.ts`,
  `normalizeTitle`); Compare & merge merges one pair at a time (`merge_games(keep, drop)`, migration 131, the same
  rules in `tgMergeModel.ts`). Only retro games merge. Every variant of the removed copy moves to the kept game, so
  the handheld keeps matching it. The dialog says "This can't be undone."
- **What the library list downloads** (`GAME_LIST_COLUMNS` in `gamesApi.ts`): for every game also `description`,
  `storyline`, `play_notes`, `game_log` and the `media` list — the long texts of the whole library on every start.
  The model's search does not read them. The same pattern as Media's library before PR #701 (2,144 kB → 18 kB there,
  on test data). A start sends three `games` reads (retro, Steam, PlayStation) and the whole `game_platforms` table.
- **The look:** the page has its own design (`testGame.css`, 571 lines; `Tg*` dialogs, the one written exception to
  "every popup renders `ModalShell`"). On a phone the header is two rows of small unlabelled icon buttons and a row of
  section pills that scrolls sideways; Needs review and Duplicates sit under "Advanced"; the Scrape form opens on
  technical words (ROM, hash).
- **Not known** (the live database was not read): how many games are unscraped, how many sure duplicates there are,
  the account's daily ScreenScraper allowance, and what exactly feels slow to the owner.

## Before building: two things from the owner

1. **What feels slow?** Opening the page, scrolling the shelf, opening a game, searching, or Analytics. The fix
   differs, and the test copy has 8 games, so it shows none of them.
2. **Counts**, from this read-only query in the Supabase SQL editor (the title rule is a rough copy of the app's, so
   the duplicate count is approximate):

```sql
with g as (
  select g.id, g.ss_jeu_id, p.system,
         trim(regexp_replace(lower(regexp_replace(g.title, '[\(\[\{][^\)\]\}]*[\)\]\}]', ' ', 'g')), '[^a-z0-9]+', ' ', 'g')) as name
    from public.games g
    left join public.game_platforms p on p.game_id = g.id and p.is_primary_variant
   where g.library = 'retro' and g.play_status <> 'hidden'
)
select 'retro games' as what, count(*) as n from g
union all select 'not scraped yet', count(*) from g where ss_jeu_id is null
union all select 'games in a same-title same-platform group', coalesce(sum(c), 0)
  from (select count(*) as c from g where name <> '' group by name, system having count(*) > 1) d;
```

## The parts — four PRs, in this order (the lead's proposal)

A request this size "may be offered as two PRs" (AGENTS.md); the lead proposes four, because each can be tried on its
own and the look needs the owner's pick first. Parts 1 and 2 share no files and can be built side by side.

### 1. Speed (the safest; the same kind of change as PR #701)

**Built 24.12.2026** (`docs/features/games.md`, "What a list downloads"): a start of `#/games` on a made-up library of
the real size downloads 4.6 MB instead of 6.5 MB (634 kB instead of 1,365 kB compressed), the first shelf comes 0.1–0.6 s
sooner (by the line's speed), the kept copy is 4.6 MB instead of 6.5 MB; the words of the games on screen are read
ahead, so a game opens with its description as fast as before (a game tapped at once after a fast scroll gets it a
moment later). Left for part 4: the wide screen's shelf mounts every card at once.

- Measure first with a made-up library of the real size (about 1,500 games with real-length texts and media lists), a
  phone-sized screen, the processor slowed four times: bytes downloaded, time to the first shelf, long tasks while
  scrolling, time to open a game, the size of the device's kept copy.
- The list reads name only what the shelf, the filters, the sorts and Analytics use. The long texts and the full media
  list are read when a game is opened (the detail already reads its game by id). A column the list uses but does not
  read must fail to compile (as `libraryColumns.ts` does for Media).
- Then, by what the measurement shows: covers (size, lazy loading), the shelf's drawing, the page's reads started
  with the app's first reads, the kept copy.
- Nothing on screen changes; no stored data changes; no migration expected.
- Checks: a verify script that the list never asks for the long columns again; the visible text of every section
  identical before and after.

### 2. "Fix all" — the scrape queue

**Built (24.12.2026)** — how it works is in `games.md` → "Fix all". It runs for the whole Games page, as the owner picked ("In the app (Recommended) — Runs while the Games page is open, and you see the progress. Simple and quick to build. It pauses when you leave and continues when you come back."): it goes on in every section, pauses by itself when Games is left, the app is hidden or the screen locks, and continues by itself on return; a reload waits for Resume (the lead's reading, 24.12.2026); the screen is kept awake while it runs where the browser can. Decided by the builder: a previous match waits for a tap, a match is never replaced without one, a game the owner saves by hand leaves the run, the run pauses while One game is open, one call at a time. `screenscraper-sync` did not change.

- **One button** where unscraped games are counted: Scrape → Many games, and the hand-off from Analytics → Data
  health (every way in).
- **What it does, in the app:** takes the games of the chosen filter in rounds (find 10 → save the sure ones, at most
  5 a call → next), until the list is done, the owner pauses, or the day's allowance is down to the floor.
  - Sure = the exact file was matched (a hash that was asked for, or a verified file name). Saved with the owner's
    "What to save" settings, as "Save N ticked" does today.
  - Not sure = found by name only. It waits in **Needs your pick**: the best candidate with its cover, one tap to
    accept, the other candidates one tap away, "None of these".
  - Not found = remembered (the journal does this already) and not asked again by the next run.
- **What the owner sees:** done / total, saved, waiting for a pick, not found, failed with the reason; Pause and
  Resume; where it stopped and why ("today's ScreenScraper allowance is used — continue tomorrow"); the run's Undo.
- **Leaving the page** pauses it; coming back offers Resume from the same place (the batch state already lives in the
  page's store; the queue's place has to survive a reload).
- **Limits that stay:** the request and miss floor, the 850 MB storage wall (a copy that does not fit is shown online
  and the result says so), owner-only on the server, no credential or ScreenScraper address in the browser.
- **To decide while building** (ask the owner if it changes what is saved): whether a game's previous match counts as
  sure in the "Old matches" filter; how many rounds may run at once (the account has 7 threads).
- No model is needed anywhere (AI last).
- Reviews: `guardian` if `screenscraper-sync` changes; `owner-critic`.

### 3. Duplicates — stop making them, and merge the ones that exist — **built 24.12.2026**

The owner's answers before it was built (24.12.2026), word for word:

- on which copy is kept, and on Undo: "If Odin has sent a file about that game and it exists then it wins the
  duplicate merge process. If there are no Odin file than the one that have more data wins. If they are identical
  just merge them." and "Undone yes";
- on the plan: "Go".

So the lead's earlier proposal for the kept copy ("the copy holding the owner's own work … if neither or both, the
older one") was replaced by the owner's rule above. What was built, and where it is described:

- **The sync stops making copies** (`esde-sync`): a new file of a game the library already has — the same title
  (`normalizeTitle`, one source: `src/features/games/api/esdeTitleMatch.ts`, generated into the function) on the same
  system, exactly one such retro game that is not hidden — becomes a variant of that game. None or several: a new
  game, as before. `docs/esde-sync.md`, `docs/games/screenscraper-integration.md` §10.
- **The sure duplicates in one list** (Advanced → Duplicates, on top): each row says which copy is kept and why and
  what the merge would drop; Keep flips a row, Take out leaves it; one **Merge all (N)** with one question, progress
  and a result. `docs/features/games.md` → Duplicates.
- **Every merge can be undone** (migration 246): the popup's and Merge all's, each merge on its own and a run with
  one press, for 30 days; an undo that would overwrite something newer is refused with the reason.
- Different platforms are never merged automatically; only retro games merge; no model is used anywhere.
- **Decided by the lead, 24.12.2026** (the owner has been told and may change it): a hack, homebrew, aftermarket,
  pirate, unlicensed, prototype, beta, demo or sample is never folded into the original automatically.
- **Decided by the builder, not by the owner** (open to change): "more data" counts the owner's own facts first
  (a status other than Backlog, rating, notes, log, queue place), then all filled facts; identical copies keep the
  older one; a row whose merge drops a rating or status is still part of Merge all (it is marked, and the question
  counts such rows); a merge can be undone for 30 days; an undo is refused once the kept game's merged fields changed,
  new play from the handheld included.
- **Still open:** the board cannot know that a file was deleted from the Odin's card after its last sync (the sync
  only stops mentioning it). If "it exists" must mean "on the card now", the Odin's program has to report its files —
  a device change, not built.

### 4. The look and the everyday use (after the owner picks from pictures)

- **Pictures first:** two or three drawings of the Library, a game's page and the Fix screen at 402×874 (and one at
  laptop width). The directions to draw:
  - **A — the app's own look:** the same cards, buttons and popups as Media and Home; the Games-only design and its
    `Tg*` dialogs go away (ends the written exception).
  - **B — covers first, renewed:** keeps a page of its own built around the covers, with less chrome and labelled
    controls.
  - **C — between the two:** a cover grid like Media's library inside the app's standard header, tabs and popups.
- **Whatever look is picked, the use changes too** (the lead's findings from today's pictures):
  - one **Fix** place with three counters and their buttons: Not scraped → Fix all; Duplicates → Merge all; Needs
    review. Today they are spread over Scrape, Advanced and Analytics → Data health;
  - the phone header: one row, every control with a name;
  - Scrape opens on "Pick a game" and "Fix all"; the ROM and hash fields move under "More ways to search".
- Split by screen if it is large (the owner merges one PR per request; a redesign may be offered in steps).
- **Built 24.12.2026 — the owner picked C**, in three steps, one PR (`games.md` → "The page" describes the result):
  - **the frame and the Library:** the app's header with Library · Queue · Fix · Stats, ⋯ More, Media's cover grid with
    one bar of filters, only the rows around the screen in the page, the app's own scroller, the old addresses and saved
    state carried over;
  - **the opened game:** one popup like Media's on every screen size and from every way in, also a plan's Linked chip on
    any page; the side panel, the phone sheet and the classic record popup are gone;
  - **the Fix tab:** three cards with one button each and the running Fix all under them, as in `C-phone-fix.png`; the
    screens behind them in the app's own cards and dialogs, the picks as your cover beside theirs, the by-hand Find and
    Save in a closed fold, Scrape one opening on "Pick a game".
  - Left in the older look then: the inside of Stats and IGDB. Done on 25.12.2026; `testGame.css` is gone.
- Checks: every screen at 402×874, 874×402, 1469×680 and 2450×1130; the multi-size audit for the screens whose layout
  changes.

## Cost and order

- Parts 1 and 2 first, side by side, then 3, then 4 after the pictures. Each part is about one of the 23.12.2026
  speed PR's parts in size, except the look, which is several.
- Use a fresh session (this plan and the two docs named at the top are all it needs), builders on the session's
  model, one `owner-critic` per PR, `guardian` for parts 2 and 3.
