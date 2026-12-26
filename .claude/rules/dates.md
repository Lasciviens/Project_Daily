---
paths:
  - "src/features/dates/**"
  - "src/features/shop/norwayHolidays.ts"
  - "supabase/migrations/254_*"
  - "scripts/db-tests/dates-deadlines/**"
---
# Dates rules

Background: `docs/features/dates.md`.

- A yearly day's next one, the days left and the years come only from `dateRules.ts` (a 29.02 is kept on 28.02), a renewal's next day only from `subscriptionRules.nextRenewalDay`; the database has its own copies in 254 (`important_date_on` / `important_date_next`, `subscription_next_renewal`): change the two together (`verify-db-dates-deadlines` compares them). `dateRules.ts` and `norwayHolidays.ts` stay import-free; after an edit run `scripts/sync-dates-shared.mjs`.
- A day's holiday and important dates are drawn by the one `DayDates` in `DayAgenda`; they are never a row, a count or a filter of the day's tasks (NEVER_HIDES).
- A deadline's notice is written only by `deadlines_daily()`, never by a trigger on a table the browser writes; a trigger there only archives what is no longer true. A day from such a table is checked with `isfinite` before any arithmetic. Why: one row stamped `infinity` would stop every account's warnings.
- A subscription's stored day is never moved on by the app: the owner typed it.
