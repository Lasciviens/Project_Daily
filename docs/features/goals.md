# Goals

`/#/goals` → `GoalsPage` (`src/features/goals/`), in the sidebar under Life and in the phone's More sheet. A year's targets, like 12 books or 150 workouts, that count themselves from the data the app already has, and a card on Home that says whether each is on track.

Owner, 26.12.2026: "Moooore functions / Lwts goo!!" From the lead's list the owner picked "Goals for 2027"; the lead's words for it: "Set goals like 12 books, 150 workouts or 78 kg. They count themselves from your data, and Home shows whether you are on track." Everything below is the lead's and the builder's design.

## What a goal is

One row of `goals` (migration 255): a year, a kind, a target, its place in the list. One goal per kind and year; own goals up to 20 a year.

| Kind | Counts | Equals |
|---|---|---|
| Books finished | books (never news issues) by their finish date | Books → Stats, "Finished" |
| Hours read | the Kobo's page events | Books → Stats, "Year in books" |
| Workouts | Hevy workouts by the day they were done | Training's sessions, added up over the year |
| Films watched · Episodes watched | each title or episode once, by its watches (149) | Media → Stats, the year's Movies and Episodes |
| Games finished | Completed, with a finish date in the year, without the platforms left out of the stats | Games → Analytics, This year, Completed |
| Steps a day · Sleep a night | the average of the year's days (without today) and nights | Health's averages |
| On foot | kilometres walked and run | Health → Steps, "km total" |
| Weight | the way from the year's first weigh-in to the goal weight | Health's bodyweight series and goal |
| Your own goal | what the owner taps up with + | itself |

**Kilometres** come from Apple Health's walking and running distance: it holds every day, also a walk nobody recorded. Strava's activities are only the recorded ones, and the Watch reports the same walk to Apple Health, so adding the two would count it twice.

**Weight is not a second goal.** The row says only that the year shows it. The target is Health's goal weight (`day_targets.goal_weight_kg`), and the popup's field reads and saves it through Health's own hook, so a change there is a change here. It has no year: change it and every year's weight goal shows the new one.

## The figures

`goals_progress(p_year)` answers a year's goals with their figures in one read, for the page and for Home, and counts only the kinds that year has a goal of. It runs with the caller's own rights, on the days of the phone's time zone (`x-time-zone`, 183; Oslo without one), as the pages count in the browser. The running year ends today.

Health's rules live in the app (`healthAggregate.ts`, `bodyweight.ts`), and a year of hourly steps is too much to download for a card, so 255 holds SQL copies of them (`goal_day_sums`, `goal_sleep_nights`, `goal_weights`), and of Games' platform names (`goal_platform_key`). `scripts/verify-db-goals.mjs` is what keeps them equal: it draws six sets of made-up rows (readings sent again, a day minute by minute, broken nights, manual ones, garbled times, both edges of a year, both clock changes), reads them with the app's own modules and with the function, for the running year and the one before, and compares every figure.

The year shown is in the address (`?year=2027`; the running year leaves none): a reload keeps it, and Goals in the menu is the running year's again. The Goals page asks again each time it opens, Home once the answer is five minutes old (it opens many times a day); the last answer stands meanwhile; a watch, a workout, a book, a game or the goal weight changed in the app refreshes them at once.

## On track

Plain arithmetic, in `goalRules.ts` (`scripts/verify-goals.cjs`):

- **A count:** an even pace over the year's days, at the end of today. Within one step it is "on track": one book, or one day's share where a day holds more than one (5 km, 3 episodes). Else "3 ahead", "2 behind", in whole steps. "done" once it is reached.
- **An average** has no pace: "214 above", "18m below", "on target".
- **A weight** walks from the year's first weigh-in to the goal weight by 31.12., down or up; within 0.3 kg (Health's own day-to-day swing) it is on track. Already there at the first weigh-in: the goal is to hold it.
- **Before the year:** "starts 01.01.2027". **After it:** "done", or "3 short". Nothing measured yet: "no data yet", never a zero.

The bar shows how far it is; the line on it is where the even pace stands today. No score over all goals, no praise and no blame: behind has no colour, only a reached goal is green.

## The page

‹ 2026 › steps through the years, up to the next one. A card per goal, as many beside each other as fit; a tap opens it (the `goal` popup), a drag or Move up / Move down in ⋯ orders them, Delete has its Undo. An own goal has + on its card and One less in ⋯: both count from what is stored (`goal_count`), so a laptop left open never writes an old number back. From 01.12. the running year's page offers "Goals for 2027": Open, and Copy 2026, which takes over the targets (a kind or a name that year already has stays as it is) and starts every count from zero, with an Undo. An empty year offers the same copy.

## Home

`GoalsHomeCard`, a section of its own just above News at every width, so without goals nothing else on Home moves. A phone shows four goals, a line each: name, figure, words; a wider card up to eight, with their bars. "All · 7" says when there are more. In the last week of December, when the running year has none, next year's goals stand there with their targets. A tap opens Goals. Its code loads on demand; the card keeps the room it took last time.

## Not built

- No push or notice about a goal, and no line in the brief.
- No goal per month or week: `work_weekly_goals` stays Work's own list, the reading goal in minutes a day stays Books'.
- Before 255 has run (a failed deploy) the page is a year without goals, and a save says which migration is missing.
