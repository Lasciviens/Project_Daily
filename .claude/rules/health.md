---
paths:
  - "src/features/health/**"
  - "supabase/functions/health-export-webhook/**"
---
# Health rules

Background: `docs/features/health.md`.

- Apple Health (through Health Auto Export) is the only health source. Every point is stored as its own row; aggregation happens at query time per `METRIC_AGGREGATION`.
- Raw points are read whole through `health_metric_points` (245; `healthApi.ts` only), by pages when it can't answer. It returns the table's rows as they are: never add counting or duplicate rules to it — `healthAggregate.ts` is their one place. A column the app starts reading joins the function, `metricPoints.ts` and `METRIC_COLUMNS` together (`verify-db-health-points`).
- Summed metrics (steps, energy, exercise time) collapse to one reading per hour before summing — the export re-reports the same hour. Any new consumer of `health_metrics` sums needs the same collapse (the client's `healthAggregate.ts` and the `claude` function's `week-facts.ts` each have one).
- The three sleep merges (client, `claude`'s `week-facts`, `phone-gateway`) follow one contract — change them together.
- Goals' year figures are SQL copies of this page's rules (255: `goal_day_sums`, `goal_sleep_nights`, `goal_weights`): a change to the hourly collapse, the sleep contract or the bodyweight order takes a new migration in the same PR (`verify-db-goals` compares them row by row).
- "Last night" is only the night filed under the selected day; never show an older night as last night.
- A night the owner confirmed complete (`sleep_night_confirmations`, 164) is never flagged as incomplete and counts in the baseline — pass the confirmations to every `findIncompleteNights` caller.
- One bodyweight series, scale first (`bodyweight.ts`); body fat and lean mass come only from the scale in use.
- A body change smaller than its measurement noise reads "steady" and gets no colour (`weeklyBodyChanges.ts`, `bodyGoal.GOAL_NOISE`); the scale's body score is shown, never judged.
- An average week divides by the days since the first reading (`recordedDays`), never by the whole period; the kilos to a goal are from the newest weigh-in, never a period's average.
- No composite health score and no invented derived metric. Aims agree with their band (`aimGuidance.ts`).
- Charts: hover shows values; only explicit links inside a tooltip navigate; a bar click never does.
- One date and period control for the whole page (`HealthRangeBar`), and every widget follows it: a day shows that day's value, a longer period its average (exercise: its weekly total) against the period before. Labels say "average" / "total" / "Change", never the period's length. Only a reading that can't be averaged (VO₂ max, a Hevy entry) shows the latest value with its date. No fixed 7-day windows, and no second period control on a card.
- `date` is computed from the export's own local time, never from the UTC timestamp.
- A workout is a Hevy session only by `hevy_workout_id` (211, the database's); Other workouts leaves out a Training session's Apple row and keeps a Watch-only workout. Never show or store the Watch's device name (`raw.source.name` is dropped on write; the app reads `raw.source.identifier` only).
