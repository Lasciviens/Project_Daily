---
paths:
  - "src/features/goals/**"
  - "src/features/home/components/GoalsHomeCard.tsx"
  - "scripts/db-tests/goals/**"
---
# Goals rules

Background: `docs/features/goals.md`.

- A figure is never counted in the app: it comes from `goals_progress` (255), one read a year for the page and for Home, and equals what the page that owns it shows for that year. A page that changes how it counts (books finished, watched, games finished, steps, sleep, distance, weight, a platform's name) changes the SQL in a new migration in the same PR; `verify-db-goals` reads the same made-up rows both ways and fails otherwise.
- The goal weight is Health's one (`day_targets.goal_weight_kg`, through `useDayTargets`): a weight goal's row holds no target, and Goals keeps no second one.
- "On track" is arithmetic (`goalRules.standing`, `verify-goals`): an even pace at the end of today, on track within one step. An average is above or below, never on a pace. No score over all goals, no praise, no blame: behind has no colour, only a reached goal is green.
- An own goal is counted by `goal_count` (one more or one less of what is stored), never by writing the number a screen shows; its count is typed only in its popup.
- No goals, no card on Home, and nothing there moves: the card is its own section just above News (`homeBoard.ts`), its code on demand (`goalsPart.ts`).
