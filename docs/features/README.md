# Features

One file per feature: what it does, how it works and why it is built that way, including the bugs that shaped it. The rules to follow while changing a feature are short and live in `.claude/rules/<area>.md`; read both before a change, and update both in the same PR.

| Feature | Route | File | Rules |
|---|---|---|---|
| Home (brief, glance tiles, transit, news) | `/#/home` | [home.md](home.md) | `home.md` |
| Search everything (the search at the top, ⌘K) | every page | [search.md](search.md) | `shell.md`, `database.md` |
| Personal (today, month, tasks, diary; glance board) | `/#/daily` | [daily.md](daily.md) | `tasks.md` |
| Tasks — one table, one model, one action hook | — | [tasks.md](tasks.md) | `tasks.md` |
| Repeat after done, and earlier items while a title is typed | — | [repeat-after-done.md](repeat-after-done.md) | `tasks.md` |
| Planning, schedule, Apple Calendar and Google Tasks | — | [planning-calendar.md](planning-calendar.md) | `planning.md` |
| Calendar plan — Apple first (the owner's wishes and phases) | — | [calendar-plan.md](calendar-plan.md) | `planning.md` |
| iPhone calendars in the app — Phase 4's plan: D1–D12, the data, the function's actions, parts P1–P6 | Settings → Subscriptions | [icloud-import.md](icloud-import.md) | `planning.md`, `database.md`, `edge-functions.md` |
| One item screen (Apple Calendar style) — the plan and its steps | — | [item-screen-plan.md](item-screen-plan.md) | `planning.md` |
| Shop renovation plan — decisions, what is done, the three steps left | — | [shop-plan.md](shop-plan.md) | `shop.md` |
| AI rebuild on Claude — the plan: every use of Gemini today, the new design, the AI page, the phases | — | [ai-plan.md](ai-plan.md) | `ai.md` |
| One delete, with Undo | — | [delete-undo.md](delete-undo.md) | `database.md`, `ui.md` |
| Wishes | `/#/wishes` | [wishes.md](wishes.md) | `wishes.md` |
| Dates (important dates; the deadline warnings; Norway's public holidays) | `/#/dates` | [dates.md](dates.md) | `dates.md` |
| Goals (a year's targets that count themselves; Home's card) | `/#/goals` | [goals.md](goals.md) | `goals.md` |
| Food (diary, plan, recipes, foods, insights) | `/#/recipes` | [food.md](food.md) | `food.md` |
| Supplements (schedules, doses, reminders) | `/#/recipes` (Today) | [supplements.md](supplements.md) | `food.md` |
| Shop (wishlist, quick list, owned, money chains) | `/#/shop` | [shop.md](shop.md) | `shop.md` |
| Media (films, TV, Trakt sync, lists) | `/#/media` | [media.md](media.md) | `media.md` |
| Media alerts (new seasons, start days, trailers, Norwegian cinema dates, streaming in Norway, a film's digital release in Norway; the bookmark) | `/#/notifications`, `/#/media` | [media-alerts.md](media-alerts.md) | `media.md`, `notifications.md`, `database.md` |
| Football (ESPN fixtures, results, tables, clubs; subscribe and Plan it) | `/#/football` | [football.md](football.md) | `football.md` |
| Games (library, Analytics, ScreenScraper, IGDB, Steam, PlayStation) | `/#/games` | [games.md](games.md) · next round: [games-plan.md](games-plan.md) | `games.md` |
| Books and Kobo | `/#/books` | [books.md](books.md) | `books.md` |
| Training (Hevy, Strava, progress engine, coach) | `/#/training` | [training.md](training.md) | `training.md` |
| Health (Apple Health, scale, goal progress) | `/#/health` | [health.md](health.md) | `health.md` |
| Work | `/#/work` | [work.md](work.md) | `tasks.md` |
| Projects | `/#/projects` | [projects.md](projects.md) | — |
| AI assistant (the old Gemini one is gone: `ai-proxy` retired in phase 5; history) | Ask AI panel | [ai.md](ai.md) | `ai.md` |
| Claude layer, app side (phase 1) | Developer → AI, ✨ on the item screen | [ai.md](ai.md), [ai-phase1-contract.md](ai-phase1-contract.md) | `ai.md` |
| iPhone (Shortcuts, Scriptable, Web Push) | — | [iphone.md](iphone.md) | `iphone.md` |
| Dev Requests (the backlog drawer) | Requests button | [dev-requests.md](dev-requests.md) | `dev-requests.md` |
| Developer page (activity, errors, memory) | `/#/developer` | [developer.md](developer.md) | — |
| Settings, connections and subscriptions | `/#/settings` | [settings.md](settings.md) | — |
| Notifications (the center: Unread / Archive, every push a notice first; where each kind goes, push now/morning/weekly) | `/#/notifications` | [notifications.md](notifications.md) | `notifications.md`, `database.md`, `edge-functions.md` |

The shell, routes and iOS platform notes are in `docs/platform-shell.md`; edge functions and secrets in `docs/backend/`.

These files were moved out of CLAUDE.md on 13.10.2026 word for word, so older parts still tell their story in the order it happened ("real bug, fixed", "round 3"). When a feature changes, rewrite its section to describe how it works now; history belongs in git and the PR.
