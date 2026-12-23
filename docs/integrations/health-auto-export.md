# Health Auto Export

Checked: 22.12.2026 against the vendor's Help Center — docs only, no export from a phone:
help.healthyapps.dev/en/health-auto-export/getting-started/supported-data, /export-format, /export-format/health-metrics,
/export-format/state-of-mind, /export-format/medications (each "Last updated: October 31, 2026") and /automations/rest-api
("Last updated: December 9, 2026"); the vendor's example server
(github.com/HealthyApps/health-auto-export-server, `server/src/models/MetricName.ts`); the app's version history on the
App Store (newest: 10.0.10). Apple's own pages for the new metric are named in its section below.

Health Auto Export is an iPhone app that reads Apple Health and posts it to us — the only way Apple Health data reaches
the app (`.claude/rules/health.md`). The automations to import on the iPhone and their settings are in
`docs/health-auto-export/README.md`; how the data is stored and shown is in `docs/features/health.md`. This page is the
contract with the export: what arrives, what we read and what we leave.

## How we authenticate
They call us; we call nothing. Each automation sends `Authorization: Bearer <secret>`; `health-export-webhook` compares it
with the edge-function secret `HEALTH_EXPORT_WEBHOOK_SECRET` in constant time (`sameSecret`). The function is listed in
`supabase/config.toml` (platform JWT verification off: the app cannot send a Supabase sign-in). The vendor documents no
request signing; a bearer token over HTTPS is the only model (`docs/features/health.md`). The rows are stored for the one
user in `HEVY_USER_ID`.

## Endpoints we call
None. The one inbound endpoint:

| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `POST /functions/v1/health-export-webhook`, body `{ "data": { "metrics": [], "workouts": [], … } }` | the six automations in `docs/health-auto-export/` | iOS decides: a cadence is "a desired background cadence, not a guaranteed schedule", and the phone must be unlocked to read health data (the vendor's REST API page) | none of ours; Batch Requests may split one export into several requests, each handled alone |

## Fields we read and write
We write nothing back.

| Field | Shape seen | Where it goes |
|---|---|---|
| `data.metrics[]`: `name`, `units`, `data[]` | `name` snake_case; one group per metric | one `health_metrics` row per point: `metric_name`, `unit`; **any name is stored — there is no allow-list and no value check in the function** |
| a point's `date` | `yyyy-MM-dd HH:mm:ss Z` (local time with offset) | `recorded_at` (UTC) and `date` (the first 10 characters: the local day). A point with no readable date is skipped and counted |
| a point's `source` | device names joined with a pipe, not deduplicated, order varies | `source`, canonicalised (trimmed, deduplicated, sorted) — part of the upsert key |
| the whole point | `{ qty }` for most metrics; `{ Min, Avg, Max }` for `heart_rate`; the sleep object below | `value` (jsonb), read by the app at query time (`healthAggregate.ts`, per `METRIC_AGGREGATION` in `healthMetrics.ts`) |
| `sleep_analysis` point (Summarize Data on) | `totalSleep`, `asleep`, `core`, `deep`, `rem`, `awake`, `sleepStart`, `sleepEnd`, `inBed`, `inBedStart`, `inBedEnd` (hours and dates) | `value`; `recorded_at` is the point's `sleepStart`, so two sessions of one night never collide |
| `data.workouts[]`: `id`, `name`, `start`, `end`, `duration`, `activeEnergyBurned`, `totalEnergy`, `heartRate.avg/min/max` | numbers arrive as a number or as `{ qty, units }` (`numOrQty`) | `health_workouts` columns; the whole workout goes to `raw`, which the app reads for the detail view (`workoutRaw.ts`) |

## Fields we deliberately don't use
- **`data.stateOfMind`, `data.medications`, `data.symptoms`, `data.cycleTracking`, `data.ecg`, `data.heartRateNotifications`:**
  the function reads only `data.metrics` and `data.workouts`; anything else in a body is dropped. Our automations send none
  of them (`includeStateOfMind`, `includeMedications` … are `false`), and the app allows one Data Type per automation
  ("Select one Data Type for this automation"), so each would need its own automation. State of Mind and Medications are
  described below; nothing is built for either.
- **Beat-to-beat HRV readings:** only in exports with Summarize Data off and Heartbeat Series access; ours summarise by hour.
- **The request headers the app adds** (among them `automation-name`, `automation-id`, `automation-aggregation`,
  `automation-period`, `session-id`): not read.

## Recovery HRV (new in iOS 27) — found, not built (22.12.2026)

The owner asked for a check of every integration (22.12.2026: "Also do a check for api and integrations if there some
sort of updates or New features we can use add them and update the files"). The check listed "Recovery HRV" as a new
Apple Health metric. Nothing reads it yet, because two things are not confirmed.

**The owner picked this on 22.12.2026, and it is not built.** From the list that check gave, the owner picked "New
Apple Health data"; the option's text was the lead's, not the owner's: "Recovery HRV as a new metric; State of Mind and
Medications need more work (new tables)." What exists today is this page and the owner's two steps below
(`docs/deploy-checklist.md` has them as a row); no code reads Recovery HRV, State of Mind or Medications.

What the sources say:
- **The export app has it.** The Supported Data page lists, under Cardiovascular: "Heart Rate Variability (SDNN; see
  beat-to-beat readings)" and "Recovery HRV (RMSSD; requires iOS 27.0.1+)". SDNN and RMSSD are two ways to compute heart
  rate variability from the same heartbeats: SDNN is the spread of the gaps between beats over a window, RMSSD compares each
  gap with the next one. The HRV the app shows today (`heart_rate_variability`) is SDNN.
- **Its shape is the common one, by elimination.** The Health Metrics format page gives one common shape (`name`, `units`,
  `data[]` of `{ qty, date, source }`) and lists the metrics that differ; Recovery HRV is not among them. Its only mention
  there: "Summarized exports, CSV exports, and Recovery HRV do not include beat-to-beat readings."
- **Apple:** HealthKit has a new quantity type `HKQuantityTypeIdentifier.heartRateVariabilityRMSSD`, available from iOS 27.0
  and watchOS 27.0 (developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/heartratevariabilityrmssd; the page
  has no description text). Apple's announcement of 09.09.2026
  (apple.com/newsroom/2026/09/apple-advances-health-and-fitness-capabilities-using-apple-intelligence): "Apple Watch
  provides two separate variants of HRV", "Recovery HRV is best to identify daily signals of stress and recovery, while
  overall HRV is best for insights on a user's broader health", and "Overnight vitals now includes Recovery HRV analyzed
  against a user's personal baseline". The same text ties the new measurements to "The new Health Sensing System on Apple
  Watch Series 12 and Apple Watch Ultra 4", with HRV "measured as often as every five minutes".

What is **not** confirmed:
1. **The metric's `name` in the JSON.** No vendor page shows it. The format page's rule is "All metric names in JSON
   exports use snake_case format" ("Walking + Running Distance" becomes "walking_running_distance"), which would give
   `recovery_hrv`. But the vendor's own example server lists names that don't follow the display name (`vo2max` for
   "VO2 Max", `walking_heart_rate` for "Walking Heart Rate Average", `number_of_time_fallen`) where this app reads
   `vo2_max`, `walking_heart_rate_average` and `number_of_times_fallen` — the vendor's two sources disagree — and it has
   no entry for Recovery HRV at all. `recovery_hrv` is a guess until one real export shows it. The unit (ms is expected)
   and whether it arrives once a night or as many samples are not documented either.
2. **Whether the owner's Watch records it.** Apple's support page for Vitals (support.apple.com/en-us/120142, published
   14.09.2026): "If you have Apple Watch Series 12 or Apple Watch Ultra 4, heart rate variability (HRV) replaces sleep
   duration". The Watch here is a Series 11 (`docs/features/health.md`). No Apple page read here says whether an older
   Watch on watchOS 27 writes RMSSD samples; if it doesn't, the metric never arrives from this phone.

How to settle both (owner; nothing to deploy first — the function already stores a metric it has never seen):
1. On the iPhone, in Health Auto Export, open the recurring metrics automation → **Select Health Metrics** and look for
   **Recovery HRV** (it needs iOS 27.0.1 or later and the current app version). If it is not ticked, tick it, save, and
   tap **Run Now**.
2. In the Supabase SQL editor run this look (read only; it shows names, units, field names and counts — no health
   values):
   ```sql
   select m.metric_name, m.unit, k.field, count(*) as points,
          count(distinct m.date) as days, max(m.date) as newest_day
   from health_metrics m, jsonb_object_keys(m.value) as k(field)
   where m.metric_name ~* 'hrv|rmssd|variab|recover'
      or m.metric_name in (select metric_name from health_metrics
                           group by 1 having min(created_at) > now() - interval '14 days')
   group by 1, 2, 3 order by 1, 3;
   ```
   It lists every metric with such a name and every metric that first arrived in the last 14 days. Only
   `heart_rate_variability` and `cardio_recovery` (both known): this Watch does not record Recovery HRV, and there is
   nothing to build. Another name: that is the confirmed name, its unit and its fields; `points` against `days` says
   one value a night or many.

What would be built then (a proposal, not the owner's decision): the name in `METRIC_AGGREGATION` as an average, and
one trend card beside "HRV (SDNN)" on Health → Heart & vitals (`RecoveryTrend`, the same component as its neighbours; it
renders nothing without a value). Not fed into the vitals reading, the hero tile or any advice: the app has "No composite health score and no
invented derived metric", and which HRV the reading should use is a separate decision.

## State of Mind and Medications — documented shapes, nothing built (22.12.2026)

**Not built.** Offered a plan for these two, the owner answered (23.12.2026): "Skip Apple Health. Not interested in
medications". The lead reads that as: don't offer them again. The shapes below stay only as a record of what was found.

Both are their own arrays in the body, not metrics, so neither fits `health_metrics`. Each needs a table (owner-locked),
its own automation on the iPhone (one Data Type per automation) and a place on a screen. Neither has been seen from a real
phone.

- **State of Mind** (`data.stateOfMind[]`, iOS 18.0 or later): `id` (a UUID), `start`, `end` (ISO 8601, e.g.
  `2024-02-06T22:00:00Z` — unlike every other date in the export), `kind` (`daily_mood` or `momentary_emotion`), `labels[]`
  (e.g. `calm`, `anxious`), `associations[]` (e.g. `work`, `family`), `valence` (-1.0 to 1.0), `valenceClassification`
  (`very_unpleasant` … `very_pleasant`), optional `metadata` (string pairs). It would need: a table keyed by the export's
  `id`, with `valence` checked to its range and `kind` / `valenceClassification` checked against the documented lists;
  the local day worked out on the server (the documented example is in UTC, and the app's `date` rule wants the local
  day); and the owner's decision where a mood shows (the Diary's day,
  a Health window) and whether Ask AI may read it.
- **Medications** (`data.medications[]`, iOS 26 or later, "with separate medication access" granted in Apple Health): one
  entry per dose event, with no id — `displayText`, optional `nickname`, `start`, optional `end`, optional `scheduledDate`,
  `status` ("Not Interacted", "Notification Not Sent", "Snoozed", "Taken", "Skipped", "Not Logged", "Unspecified"),
  `isArchived`, optional `dosage` and `scheduledDosage`, `units`, `codings[]` (`code`, `system`, `version`). It would need:
  a table with a key we build ourselves (medication + scheduled time, or + start when unscheduled), because a re-sent
  export must not double a dose; `status` checked against the list; and, before anything is built, the owner's decision
  whether medication names belong in this database at all, and that they never reach the assistant or the phone summary
  without the owner saying so (security before features).

## Traps
- **A metric's JSON name is not always its display name in snake_case** (see Recovery HRV above). Confirm a new name from
  one real export before code reads it.
- **`source` is not stable** between exports of the same hour; the function canonicalises it, or sums double.
- **Summed metrics are re-reported**, and "Since Last Sync" cuts nights: `docs/health-auto-export/README.md` and
  `.claude/rules/health.md`.
- **Summarize Data on + Time Grouping Hours is mandatory** for the metrics automations, and off for the workouts ones
  (`docs/health-auto-export/README.md`).
- **Delivery is best effort:** HealthKit can't be read while the phone is locked, and iOS decides when a background run
  happens. The weekly "Previous 7 Days" automation is the safety net.
- **The automation files are hand-built** from one exported config; the app's import format is not documented.

## Log
### 22.12.2026 — first version of this page; Recovery HRV checked, not built
Written when the integrations check named a new Apple Health metric. Read the vendor's Supported Data, export-format and
REST API pages, its example server's metric list, the App Store version history (no entry names Recovery HRV), and Apple's
HealthKit, Newsroom and Support pages. Result: the export app offers "Recovery HRV (RMSSD; requires iOS 27.0.1+)"; its JSON
name is shown nowhere, and Apple names Apple Watch Series 12 and Ultra 4 for the new HRV, not the Series 11 in use. No code
reads the metric; the section above says how one export settles it. State of Mind and Medications: shapes recorded from
the vendor's pages, nothing built.
