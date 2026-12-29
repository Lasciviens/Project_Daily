# Dates: important dates, deadlines, public holidays

Three functions the owner picked on 26.12.2026 from the lead's list; what each choice said is the lead's wording:

- Deadline warnings: "A notice before a subscription renews, a return period ends or a warranty runs out. The app already
  knows these dates but never warns you."
- Important dates: "Birthdays and anniversaries with a countdown, a reminder on your phone some days before, and a gift idea
  you can send to the wishlist."
- Norwegian holidays: "Public holidays show in your month and week, and in the morning line the day before, so you know when
  shops are closed."

All three are fixed rules: no model, no outside service. Everything below that isn't quoted is the lead's brief or the
builder's decision.

## Important dates (`/#/dates`)

`DatesPage` (`src/features/dates/`), in the Life group behind More; its label is **Dates**, because "Important dates" was cut
in the phone's header. One list by what comes next: the emoji (🎂 birthday, 💍 anniversary, ⭐ other), the name, the age or
the years it turns, its next day, and how long until then ("In 12 days"; the last week stands out). A tap opens the popup
(`important-date`, by id; without an id a new one).

- **Stored** in `important_dates` (migration 254): name (≤ 80), kind, month and day, the **year only when known**, the days
  before to remind (any of 0, 1, 3, 7, 14; a new one: 7 and the day itself; none = no reminder), a note (≤ 500). The next
  day, the countdown and the age are worked out (`dateRules.ts`), never stored.
- **29.02** stands without a year or with a leap year, and is kept on **28.02** in the other years.
- **Day, month and year are three fields**, not the date picker: it always takes a whole date, and here the year is optional.
- **Gift idea** (a saved date's popup): prefilled "Gift for Ola Nordmann: …"; **Wishlist** (or Enter) adds it through Shop's
  own wishlist add, with its toast and Undo. The two are tied by the wish's title only: no link column. An idea typed and not
  sent stops Save with a word, so it is never lost.
- **Where a date shows on its day:** a line over the day's plan (`DayDates`, drawn once in `DayAgenda`, so Home's card,
  Personal's day and the Month's picked day all have it; not on Home's today: the brief above it says the same), a **Dates** line and checkbox in Personal → Month (first in the
  day's order), and Home's and the phone's brief on the day and the day before ("Today: Kari Nordmann turns 36"). None of
  them is a row of the plan: no task read, row or count knows about it (NEVER_HIDES).
- **Before 254** (a failed deploy): the page is empty, a save says "Important dates need migration 254, which is not applied
  yet".

## The notices

Four kinds, all in the bell's type **Dates**, each with its channel in Settings → Notifications like every kind. They are
written by `deadlines_daily()` (pg_cron `lascis-deadlines-daily`, 05:42 UTC: after the nightly notices, before the morning
push), once each — the dedupe key holds the thing, the day and which warning.

| Kind | When | Default | Opens |
|---|---|---|---|
| `subscription_renews` | 3 days before; a yearly one also 14 days before. "Netflix renews in 3 days · 27.12.2026 · Standard · 129 NOK" | Morning | the subscription (`subscription` popup) |
| `return_ends` | 3 days before the last day, and on it. "Return period ends today: Camera · Last day 24.12.2026" | Morning | the thing |
| `warranty_ends` | 30 days before the complaint right (`warranty_until`) or the extra warranty (`extra_warranty_until`) ends, each on its own | Morning | the thing |
| `important_date` | on the chosen days before. "Ola Nordmann’s birthday in 7 days · Turns 40 · 31.12.2026" | Now | the date |

- **A renewal whose stored day has passed.** Nothing moves `service_subscriptions.renews_on` on. The next one is worked out
  from the cycle, counted from the stored day (31.01 monthly: 28.02, then 31.03), and the row stays as typed; the
  subscription's popup says "Next one 27.01.2027" under the field, so the two agree. Weekly, monthly and yearly alike; none
  for one paid once, free or switched off.
- **Only things still owned:** bought, and not sold, returned, given away, broken or lost.
- **A missed night** gives the current warning only, never a burst. **A later warning** about the same thing archives the
  earlier one still unread: both would read the same words by then.
- **What is no longer true is archived** by three triggers: the day moved, the subscription was switched off, the thing left,
  the date lost its reminders, or the row was deleted. A new price, name or note keeps the notice. Never deleted. When that is undone
  (the toast's Undo, Activity's, or by hand) the warning comes back unread, without a second push (259); one you archived
  yourself stays away.
- **Shop → Needs a look** keeps its own rows for a closing return and an ending complaint right, so the two Shop kinds are not
  listed there a second time (`SHOP_NOTICE_KINDS`).
- **From the bell** a row opens the thing's popup where you are. **A push** lands on its page with the id
  (`/shop?view=owned&item=…`, `/settings?tab=subscriptions&sub=…`, `/dates?date=…`); the page opens the popup and takes the id
  out of the address (`useNoticeThingLanding`).

**Security.** The browser writes all three tables, so each value is input. No write makes a notice: only the job does, with
the server's rights. `renews_on` and the Shop days have no bounds, so every day is checked (`isfinite`, 2000–2100) before any
arithmetic; each account runs on its own and an error is written to Developer → Errors by its code; at most 50 new notices of
a kind a run. A notice holds codes and ids: names are read when shown, cut, and pass `noticePlain` before a lock screen; a
currency must be three letters and a price a real number. An important date's note is in no notice and no push; like
everything the app shows, Ask AI can read it when the owner asks about it.

## Public holidays

Norway's public holidays are computed (`src/features/shop/norwayHolidays.ts`, Easter included; the file stays in Shop, whose
return rules use it too), never stored.

- **The week strips** (Personal, Home, a phone's Food → Plan) and **Personal → Month**: the day's number is red, as on a Norwegian calendar; the
  month also writes the name beside the number where the grid shows lines. An ordinary Sunday is not marked.
- **The day's own line** (`DayDates`): "Christmas Day · shops closed".
- **The brief and the morning push**, the day before and on the day: "Tomorrow is Christmas Day, most shops are closed". The
  push's line has its own switch, Settings → Notifications → Morning push → Public holidays
  (`notification_morning_lines.holidays`, 254), and is on from the start.
- `push-send` and `phone-gateway` carry copies of the rules (`<dates-shared>`, `scripts/sync-dates-shared.mjs`).

## Checks

`verify-dates` (the day rules, the words, the popup's draft, the morning push run for real on a stand-in database, the
functions' copies, one component on every way to a day) · `verify-db-dates-deadlines` (254 on a database built from every
migration: each warning on its day, the settling, days that are none, a flood, one account's error, the browser's rights, and
the app's day rules against the database's) · `verify-notifications`, `verify-month-lines`, `verify-daily-brief`,
`verify-phone-brief`.
