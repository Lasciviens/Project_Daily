# Search everything

The search at the top: the search button in the header, ⌘K / Ctrl+K on a keyboard. Migrations `252_search_words.sql` (one word search for the app) and `257_app_search.sql` (after 254 and 255: it reads their tables). Asked for on 26.12.2026: the owner picked "Search everything" from the lead's list of functions. The lead's words there: "The search at the top finds only tasks and pages today. It would also find films, shows, books, games, recipes, shop things, projects, wishes and your diary, and open them with one tap." The choices below are the builder's unless a line says otherwise.

## What it does

- **Nothing typed:** every page, as before. **"add …":** a quick add, as before (`docs/features/planning-calendar.md`).
- **From two letters on** it finds the owner's things by name, under a heading for each kind: Tasks, Repeats, Movies, Shows, Books, Games, Recipes, Foods, Shop, Projects, Wishes, Diary. Each row has its kind's icon, the name, and one line of facts in the words of the thing's own page: "28.12.2026 20:00 · Personal", "2021 · Completed", "Quick list · Home". The kind with the best fit comes first.
- **Pages** stay in it: first when a page's own name has the words ("trai" → Training), last when only its other search words do ("plan" → Training).
- **One tap, or Enter for the first row** (↑ ↓ go through every group), opens the thing: its own popup, or its page for a project, a food (Food → Foods, with it in the form) and a diary day (that day's Diary). One Back returns to where the search was opened.
- **Nothing found:** "No matches." and **Add as a task**, the same quick add ("Paint the shed tomorrow 17:30" is read as it is after "add").

## How it finds

The words match in any order and by their beginning; capitals, accents, æ / ø / ı and punctuation don't matter ("blabaer" finds "Blåbær"). It is the media library's search (`librarySearch.ts`) in the database: `search_norm(text)` makes a text comparable, `search_fit(text, query)` says how well it fits: 0 it is the name, 1 the name begins with it, 2 every word begins a word, 3 every word is somewhere in it.

`app_search(words)` answers at most 6 of a kind and 40 in all, the best fit first, then the newest; what is over (a done task, an ended repeat, a sold thing, a finished project) comes after what is not. When more than 40 fit, the kinds share the room.

- **By more than the title:** a film or show also by its original title and year, a book by author and series, a game by its year, a wish by its place.
- **Only what has the words.** Without an answer of the database (offline, its first one on the way, nothing found) it shows the tasks this device has, by the same words. A looser match (the letters in this order, as before 27.12.2026) is gone: "tent" had shown six unrelated tasks, and Enter opened the first.
- **One save at a time:** Enter twice on "add …" adds one item.
- **A word in the middle of another** ("har" in "orchard") counts from three letters on: two letters are in the middle of nearly everything.
- **Tasks:** every section, open ones first; cancelled ones are left out. Of a repeat's days (each is a task since 156) only the open one: the repeat itself is found. Of done tasks with one name only the newest.
- **Dates and goals:** an important date by its name, with the next day it falls; a goal of your own words by them (a past year's after the others). A counted goal (books, workouts) has no name to look for: it is on the Goals page.
- **Left out:** one-time recipes, the Kobo's news files, hidden games, the quick list's bought or dropped errands.
- **The diary** is the owner's own words (`diary_entries`; not the AI's day notes). The answer is the day and at most 120 characters around the find (`search_cut`), never the whole text, and it never comes before a thing with that name.

## While it reads

- The database is asked 300 ms after the last key (a thumb needs about 260 ms a letter), and each search is a query of its own: typing on gives the earlier call up, so an older answer never lands over a newer one. The last answer stays on screen while the next is on its way, when it is the same search typed on or corrected (the same first two letters).
- Until the first answer, without a connection, or when the read failed, it finds pages and the tasks this device has (Today and Inbox), as the search did before; it says "No connection. Pages and today's tasks only." or "Couldn't search everything." with Try again.
- A database without 257: the same, with no word about it.
- On a phone the sheet keeps one height, so the field stays where it is while results come and go, above the keyboard; the last rows can be scrolled up over it (`useKeyboardInset`; not yet seen on a device).

## Kept nowhere

No table, no log, no "recent searches", nothing on the device (`app-search` is on `persistRules.NEVER_KEPT`); the words travel in the call's body, never in an address. The function reads as the caller, so row security and the owner lock decide what it sees; the films' and shows' title tables are shared between accounts and are reached only from the caller's own library. No AI, no outside service.

**Speed:** on 2,000 made-up games 26 ms; on about 9,000 rows (3,000 tasks, 1,900 titles, 600 diary days …) about 100 ms. No index: every name is compared once, and none of the tables is large enough for one to pay.

## Files

`supabase/migrations/252…`, `257…` · `src/features/search/` (`searchRules.ts`: the words and what a tap opens, pure; `searchApi.ts`; `useAppSearch.ts`) · `src/shared/components/CommandPalette.tsx` (loaded on demand) · checks: `verify-app-search.cjs`, `verify-db-app-search.mjs` (`scripts/db-tests/app-search/`).
