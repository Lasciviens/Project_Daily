# Hevy

Checked: 22.12.2026 against Hevy's own pages — docs only, no call with a key: the published OpenAPI
(https://developers.hevy.com/openapi.json, shown at https://developers.hevy.com/docs, where
https://api.hevyapp.com/docs/ now redirects; version "0.0.1", 28 operations) and the developer site's
Authentication, Rate limits, "API key & webhooks" and Developer terms pages. The code was last brought in line
with the spec on 14.10.2026 (22 operations then). Of what the 22.12.2026 check found, three things are built
since that day: the webhook's delivery rule (`hevy-sync` answers 200 first), the **pinned notes** of an exercise
and the **pictures of a workout** (migration 243 — "Pinned notes and workout pictures" below); the rest is in the
Log and is not built — a body measurement's progress picture by the owner's decision (same section). **No live
sample was read for the fields added on 14.10.2026 or on 22.12.2026**: a development session has no Hevy key, so
`thumbnail_url`, user info, the workout count, exercise history, the custom-exercise and folder writes, the pinned
notes and `media` are coded to
the spec's types and checked where they enter (the shared Hevy block's `clean…` helpers, hevy-api's
`cleanHistoryEntry` / `cleanFolder`). The older
calls were live-tested when they were built (the body-measurement PUT, the workout and routine payloads —
`docs/features/training.md`).

Our log of Hevy's public API: every endpoint, what we send and read, and what bit us. How the features work:
`docs/features/training.md`; the payload rules: `.claude/rules/training.md`. The spec's own warning, as read on
14.10.2026: the API is "only available to Hevy Pro users" and "we make no guarantees that we won't completely
change the structure or abandon the project entirely". On 22.12.2026 the spec's `info` holds only a title and a
version; the developer site says "The API key and webhooks need Hevy Pro."

## How we authenticate

- **API key** in the `api-key` request header (the spec's `apiKey` security scheme on 22.12.2026; a header
  parameter typed `uuid` before) — never in a URL,
  never logged (`scripts/verify-hevy-api.cjs` checks all four functions). The key is made at
  https://developers.hevy.com/api-key (Hevy Pro only; https://hevy.com/settings?developer redirects there,
  22.12.2026) and stored as the Edge Function secret **`HEVY_API_KEY`**
  (`docs/backend/environment.md`); `hevy-api`, `hevy-initial-sync`, `hevy-incremental-sync` and `hevy-sync`
  read it with `Deno.env.get('HEVY_API_KEY')` and fail closed without it.
- **Webhook** (not in the OpenAPI; set up on the same page, "API key & webhooks"): Hevy calls `hevy-sync` with
  `Authorization: Bearer <HEVY_WEBHOOK_SECRET>` and `{ "workoutId": "…" }` "every time you save a new workout".
  `hevy-sync` is in `supabase/config.toml` with JWT verification off. Hevy's delivery rules, and how `hevy-sync`
  meets them (200 first, the work after), are in Traps.
- **OAuth exists since the 22.12.2026 check and is not used.** The spec's second security scheme is a bearer
  token for "apps other Hevy users connect to their accounts" (https://developers.hevy.com/authentication). We
  stay on the personal key: one account, and Hevy's Developer terms "do not apply to personal API keys that only
  access data in the account that generated them" (https://developers.hevy.com/terms).
- **Who may call**: one Hevy account sits behind one key, so the browser-called functions (`hevy-api`,
  `hevy-initial-sync`, `hevy-incremental-sync`) check the caller with `auth.getUser` and then accept only
  **`HEVY_USER_ID`** (stricter than `isAppUser`; `verify-owner-lock` lists them as own-owner-check functions).
  `hevy-sync` writes as `HEVY_USER_ID`. The assistant's `create_hevy_routine` / `update_hevy_routine` forward to
  `hevy-api` with the owner's JWT (the update only after the Confirm card).
- **A stored workout can't be changed from the browser** (182, 02.11.2026 — the security review of #593): every
  workout is an Apple Calendar event since 179, so only the syncs (service role) and icloud-calendar update
  `hevy_workouts`. The browser keeps SELECT, and DELETE + INSERT for Developer → Connections → Check workouts with
  Hevy (it deletes the workouts Hevy no longer has through `app_delete_rows`, and Undo puts them back); an insert
  can't aim at another workout's event (`icloud_key` is generated from the row's id). A database rule that touches a
  workout (166's `training_workout_relink`) is SECURITY DEFINER. `verify-db-hevy-no-update`.

## Endpoints we call

21 of the spec's 28 operations are called (one only through an action no screen uses yet). The two single-item
GETs that would add nothing, and the five operations new on 22.12.2026 that are not called, are listed at the end.

| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET /v1/workouts` (`page`, `pageSize`) | `hevy-initial-sync` `syncWorkouts`; `hevy-api` `sync_missing_workouts` | Import all; the Hevy card's count-check button (**Fetch missing workouts** / **Check workouts with Hevy**) | pageSize ≤ 10 |
| `POST /v1/workouts` | `hevy-api` `create_workout` | Log a workout here (`LogHevyWorkoutModal`) | answers 201 `{ workout: [Workout] }` |
| `GET /v1/workouts/count` | `refreshHevyAccount` (shared block) in both syncs and `sync_missing_workouts` | after every Sync / Import all / missing pass | |
| `GET /v1/workouts/events` (`page`, `pageSize`, `since`) | `hevy-incremental-sync` | Sync | pageSize ≤ 10; newest first |
| `GET /v1/workouts/{workoutId}` | `hevy-sync` | each webhook call | |
| `PUT /v1/workouts/{workoutId}` | `hevy-api` `update_workout` | the action exists; no screen calls it today (workouts are edited in the Hevy app) | replaces the workout |
| `GET /v1/user/info` | `refreshHevyAccount` | after every Sync / Import all / missing pass | 404 "User not found" |
| `GET /v1/routines` (`page`, `pageSize`) | `hevy-initial-sync` `syncRoutines`; `hevy-incremental-sync` `refreshRoutines` (prunes routines Hevy no longer lists, only after a complete listing) | Import all; Sync | pageSize ≤ 10 |
| `POST /v1/routines` | `hevy-api` `create_routine` (also the assistant's `create_hevy_routine`) | New routine | 403 "Routine limit exceeded" |
| `PUT /v1/routines/{routineId}` | `hevy-api` `update_routine` (also the assistant's `update_hevy_routine`) | Edit routine | replaces the routine; no `folder_id` |
| `GET /v1/routines/{routineId}`, then `PUT` | `hevy-api` `send_targets` | Send to Hevy (Today, a planned session, the workout just done) | only the working sets' `weight_kg` changes; see "Weights into a routine" |
| `GET /v1/routines/{routineId}`, then `PUT` | `hevy-api` `change_routine` | one change to a routine, on a tap: a rest, an exercise's place, a set more, and its Undo | everything else goes back as read; see "One change to a routine" |
| `GET /v1/routines/{routineId}`, then `PUT` (or `POST /v1/routines`) | `hevy-api` `send_short` | Short version → Send to Hevy (Today, a planned session) | reads the real routine, writes only the short one; see "A short version of a session" |
| `GET /v1/exercise_templates` (`page`, `pageSize`) | `syncAllExerciseTemplates` (shared block) in both syncs | Import all; **every Sync since 14.10.2026** (new custom exercises, pictures) | pageSize ≤ 100 |
| `POST /v1/exercise_templates` | `hevy-api` `create_exercise_template` | Training → Library → Exercises → **New exercise** | 403 `exceeds-custom-exercise-limit` |
| `GET /v1/exercise_templates/{exerciseTemplateId}` | `ensureExerciseTemplates` (shared block): `hevy-sync`, both syncs, `hevy-api` after a workout save and the missing pass; `create_exercise_template`'s read-back | a workout names a template not stored here; after creating one | 404 = skipped |
| `GET /v1/routine_folders` (`page`, `pageSize`) | `syncAllRoutineFolders` (shared block) in both syncs | Import all; Sync | pageSize ≤ 10, **every page** (since 14.10.2026) |
| `POST /v1/routine_folders` | `hevy-api` `create_routine_folder` | Training → Library → Routines → **New folder** | new folder goes to index 0 |
| `GET /v1/routine_folders/{folderId}` | `create_routine_folder`'s read-back | after creating one | |
| `GET /v1/exercise_history/{exerciseTemplateId}` (`start_date`) | `hevy-api` `exercise_history` | the exercise popup's **History from Hevy**, when opened (3 months / 1 year / All) | `start_date`/`end_date` optional, ISO date-time |
| `GET /v1/body_measurements` (`page`, `pageSize`) | `hevy-initial-sync`; `hevy-incremental-sync` `refreshBodyMeasurements` | Import all; Sync | pageSize ≤ 10; 404 "Page not found" |
| `POST /v1/body_measurements` | `hevy-api` `upsert_body_measurement` | only when the PUT answers 404 (no entry for that date) | 409 when the date exists; 201 empty body |
| `PUT /v1/body_measurements/{date}` | `hevy-api` `upsert_body_measurement` | saving a measurement (Health → Body) | overwrites every field; 200 empty body |
| `GET /v1/pinned_notes` (`page`, `pageSize`) | `syncAllPinnedNotes` (shared block) in both syncs and in `hevy-sync` after a workout is stored | Import all; Sync; each webhook call (best effort) | pageSize ≤ 100; "oldest first"; 400 "Invalid page or pageSize" |

Not called, deliberately:

- `GET /v1/body_measurements/{date}` — the save merges with the stored day here, which every Sync refreshes
  from the full list; a second live read of one day hasn't been needed.

New in the spec on 22.12.2026 and not called:

- `POST /v1/workouts/{workoutId}/images` — adds a picture to a workout: JPEG, PNG or WebP as the raw body, at
  most 10 MB (413), and a workout holds 3 images and videos in total (400). The app only **shows** pictures
  (read from the workout's `media`); it uploads none.
- `PUT /v1/body_measurements/{date}/image` — the progress picture of a measurement that exists (404 without
  one); the same formats and size. Not called: the app has nothing to do with progress pictures (the owner's
  decision, 22.12.2026 — below).
- `POST /v1/pinned_notes`, `PUT` / `DELETE /v1/pinned_notes/{noteId}` — pinned notes are read-only here: they are
  written, changed and deleted in the Hevy app. `GET /v1/pinned_notes`'s `exercise_template_id` filter is not
  used either (the whole list is read, so a deleted note can be told from one that is still there).

## Fields we read and write

| Field | Shape (spec) | Where it goes |
|---|---|---|
| Workout `id`, `title`, `routine_id`, `description`, `start_time`, `end_time`, `updated_at`, `created_at` | strings (`routine_id`, `description` nullable) | `hevy_workouts` (`updated_at` → `hevy_updated_at`, `created_at` → `hevy_created_at`) |
| Workout `exercises[]`: `index`, `title`, `notes`, `exercise_template_id`, `superset_id` | `superset_id` number \| null | `hevy_workout_exercises` (`supersets_id`; an older `supersets_id` key is still read) |
| Workout set: `index`, `type`, `weight_kg`, `reps`, `distance_meters`, `duration_seconds`, `rpe`, `custom_metric` | numbers \| null; `type` warmup / normal / failure / dropset | `hevy_sets` |
| Workout write (POST/PUT `{ workout }`): `title`, `description`, `start_time`, `end_time`, `is_private`, `exercises[{exercise_template_id, superset_id, notes, sets[{type, weight_kg, reps, distance_meters, duration_seconds, custom_metric, rpe}]}]` | rpe one of 6 … 10 in halves | `hevy-api` `sanitizeWorkoutBody` (a whitelist; anything else is a 400) |
| Event `type`, `workout` / `id` | `updated` embeds the full workout, `deleted` carries `id` | upsert / delete in `hevy_workouts` |
| Routine `id`, `title`, `folder_id`, `updated_at`, `created_at`, `notes` | `folder_id` number \| null; `notes` is not in the spec's Routine response — read when present, else NULL | `hevy_routines` |
| Routine exercise `index`, `title`, `rest_seconds`, `notes`, `exercise_template_id`, `superset_id`; set `index`, `type`, `weight_kg`, `reps`, `rep_range{start,end}`, `distance_meters`, `duration_seconds`, `custom_metric` | `rep_range` object | `hevy_routine_exercises`, `hevy_routine_sets` (`rep_range_start/end`) |
| Routine write (POST/PUT `{ routine }`): `title`, `folder_id` (POST only), `notes`, `exercises[{exercise_template_id, superset_id, rest_seconds, notes, sets[{type, weight_kg, reps, rep_range, distance_meters, duration_seconds, custom_metric}]}]` | | `routineForm.formToPayload`, `hevy-api` |
| ExerciseTemplate `id`, `title`, `type`, `primary_muscle_group`, `secondary_muscle_groups`, `is_custom` | strings, array of strings, boolean | `hevy_exercise_templates`, `hevy_exercise_template_muscles` |
| ExerciseTemplate **`thumbnail_url`** | string \| null ("URL of the exercise's thumbnail image, or null if the exercise has none") | `hevy_exercise_templates.thumbnail_url` (154): only an `http(s)` URL without spaces, ≤ 2,048 characters, else NULL (the column's CHECK says the same); shown first by `ExerciseThumb` |
| Create exercise (POST `{ exercise }`): `title`, `exercise_type`, `equipment_category`, `muscle_group`, `other_muscles` | enums `CustomExerciseType` (8), `EquipmentCategory` (9), `MuscleGroup` (20) | from the New exercise form (`hevyEnums.ts`; `hevy-api` checks the same lists) |
| Create exercise answer `id` | integer in the spec's example | read back with `GET /v1/exercise_templates/{id}` (as text) |
| RoutineFolder `id`, `title` | number, string | `hevy_routine_folders` |
| Create folder (POST `{ routine_folder: { title } }`) | | from the New folder form |
| UserInfo (`{ data: UserInfo }`) `username`, `weight_unit`, `distance_unit`, `is_pro` | `kg`\|`lbs`, `kilometers`\|`miles`, boolean | `hevy_account` (154); the Hevy card on Settings → Subscriptions ("@lasci · Hevy Pro · kg · km") |
| `workout_count` | integer | `hevy_account.hevy_workout_count` + `count_checked_at` |
| ExerciseHistoryEntry `workout_id`, `workout_title`, `workout_start_time`, `workout_end_time`, `exercise_template_id`, `weight_kg`, `reps`, `distance_meters`, `duration_seconds`, `rpe`, `custom_metric`, `set_type` | numbers nullable; `set_type` string | shown only (never stored): grouped by workout, date `DD.MM.YYYY`, each set with its type |
| BodyMeasurement `date`, `weight_kg`, `lean_mass_kg`, `fat_percent`, `neck_cm`, `shoulder_cm`, `chest_cm`, `left/right_bicep_cm`, `left/right_forearm_cm` | numbers \| null | `hevy_body_measurements` |
| BodyMeasurement `abdomen`, `waist`, `hips`, `left_thigh`, `right_thigh`, `left_calf`, `right_calf` (no `_cm` in the spec) | numbers \| null | read as `m.waist ?? m.waist_cm` (either name) into `abdomen_cm` … `right_calf_cm`; written to Hevy under the spec's names |
| PinnedNote `id`, `exercise_template_id`, `content`, `created_at` (list answer `{ page, page_count, pinned_notes }`) | `id` string (uuid), `exercise_template_id` string ("79D0BB3A"), `content` string (the write side caps it at 10,000), `created_at` ISO 8601 | `hevy_pinned_notes` (243; `created_at` → `hevy_created_at`). `content` is the owner's own words, stored as typed — never trimmed, cut or translated; a note without an id, an exercise id or words is skipped |
| Workout **`media[]`**: `type`, `url`, `thumbnail_url` | `type` `image` \| `video` (required), `url` string (required), `thumbnail_url` string ("Only present for videos"); "in display order" | `hevy_workout_pictures` (243, **service role only**), one row per picture: an image's `url`, a video's `thumbnail_url` (its still); only an https address on Hevy's picture host (below), at most 10. `hevy_workouts.media_kinds` holds only the kinds in order (`image` / `video`) — no address |
| Paging `page_count` | integer | when to stop |

## Fields we deliberately don't use

- UserInfo `id`, `name`, `url`: the card shows the username; Hevy's own user id is not our user id, and
  nothing links to the public profile.
- ExerciseTemplate `equipment`: nothing filters by it; the demo-GIF matcher reads the equipment from the
  title's parentheses ("Bench Press (Barbell)"). It is sent on create (`equipment_category`).
- RoutineFolder `index`, `updated_at`, `created_at`: folders are listed by title here.
- DeletedWorkout `deleted_at`: the delete is applied when seen.
- ExerciseHistoryEntry `workout_end_time` is passed on but not shown; `exercise_template_id` is only used to
  drop an entry for another exercise.
- Paging `page` (an echo of the request).
- A video's own `url` in Workout `media[]`: only its still (`thumbnail_url`) is stored and shown; the video plays
  in the Hevy app. A video without a `thumbnail_url` is left out.
- The exercises' `pinned_notes[]` (`id`, `content`, `created_at`) inside workouts and routines: per the spec they
  are "The notes on this exercise in this workout", with ids that "change every time the workout is updated". The
  popup shows the notes pinned to the exercise **template** (`GET /v1/pinned_notes`); a workout's or a routine's
  exercise still stores the deprecated joined `notes` (Traps: "Exercise `notes` is deprecated").
- PinnedNote: nothing left out.
- BodyMeasurement **`picture_url`** (string | null, read-only: "URL of the progress picture. Upload one with PUT
  /v1/body_measurements/{date}/image."): **not read, by the owner's decision (22.12.2026).** Asked about this
  work's pictures, the owner answered "No hevy body pics"; asked which pictures to take out, the owner answered "No
  progress pics". So no function reads the field off a measurement, nothing stores it, and Health → Body shows a
  measurement's values only. (It was built and taken out again the same day, before anything shipped: a table for
  the address that only the service role could read, a mark on the measurement row, a camera button and a read
  through `hevy-api` — none of it is left; `verify-hevy-notes-pictures` checks that.)

## Weights into a routine (`send_targets`, 25.12.2026)

Read in the spec (https://developers.hevy.com/openapi.json, 25.12.2026); no live sample. `PUT` replaces the whole routine, so the server reads it fresh and builds the body from that answer:

- **Kept as read:** the title, the exercises' order, `superset_id`, `rest_seconds`, set `type`, `reps`, `rep_range`, `distance_meters`, `duration_seconds`, `custom_metric`. A set with a rep range goes back with `reps: null` beside it, and one without has no `rep_range` key (Hevy refuses `null`): the shape Edit routine sends.
- **Notes:** `pinned_notes: [{ content }]` when the answer has the list (an empty list removes them, so it is sent as it was), else the deprecated `notes`. The joined text is never sent beside the list.
- **The routine's own note** (`notes`) is not in the answer (the spec's Routine has no such field), so it is left out of the body, never sent as `null`. What Hevy does with a `PUT` that leaves it out is **not stated and not tested**. `folder_id` is left out as Edit routine does.
- **Changed:** `weight_kg` of the working sets (`normal`, `failure`), when their number is still the one the app planned for. An exercise that is in the routine twice, gone, or has another number of sets is left as it is and named. Never `reps` (`docs/features/training.md`). **Undo** sends the weights it expects to find (`expect`): what was changed in Hevy since stays. When the routine has a set or more than the app has targets for, and those are all one weight (the review's "one more set"), the new sets get it too (`weightsFor`, 26.12.2026).
- **An answer that lacks a part** (an exercise without its `sets`) is never written back. A lost answer to the `PUT` says that the weights may be there and to press Sync.
- **After a workout** Hevy updates a routine's values by itself, except where the exercise has a rep range (https://help.hevyapp.com/hc/en-us/articles/34105442929943, 08.12.2026): there the weight stays old until someone changes it.

## A short version of a session (`send_short`, 26.12.2026)

One routine in Hevy, "<the routine's title> · short", holds every short session; the real routine is only read. Read in the same spec (`PostRoutinesRequestBody`, `PutRoutinesRequestBody`), no live sample.

- **What goes in:** `{ id, exercises: [{ exercise_template_id, sets, weights }] }`: the real routine's id, and for each kept exercise how many working sets and their weights (`null` leaves the routine's own). The server reads the routine fresh and takes the rest from it: order, rest, rep ranges, reps, notes.
- **Sets:** the first `sets` working sets (`normal`, `failure`). The **warm-ups** before them stay (the weight is the same, so is the warm-up). A **drop set** stays or goes with the working set it follows; the sheet counts working sets only and does not name it.
- **Supersets:** a partner left alone gets `superset_id: null`.
- **Left out and named:** an exercise that is gone from the routine in Hevy, or in it twice.
- **Made once, then written over:** `POST` the first time (`folder_id: null`, "My Routines"; Hevy takes a folder only then), `PUT` after that. The routine is read before it is written over: a 404 (deleted in the Hevy app) makes it again, and one that no longer ends in " · short" is the owner's own by now, so nothing is written and the message names it. The id of the `POST` is kept only when the answer carries the title that was sent. Hevy has no `DELETE` for routines, so it stays between short sessions. **What the owner changes in it by hand is gone with the next short version.**
- **`training_short_sends` (249)** keeps, per send, the short routine's id, the real one's and the time Hevy was asked. A workout from the short routine names only that routine (`routine_id`), so the database turns it into the real one by the newest send at or before its start, and marks it `is_short`. The service role alone writes the table: its newest row is also the routine the next `PUT` goes to.
- **A lost answer:** to the `POST`, the routine may be there under an id nobody knows, so the owner is asked to delete it in Hevy and send again (sent again by itself it would be a second one); to the `PUT`, to send again before starting it. The note in `training_short_sends` is tried four times; if it never lands, the error says so before a workout is done from the routine.
- **Not stored here:** the short routine itself comes with the next Sync, marked `hevy_routines.is_short`, and is in no list of the app.

## One change to a routine (`change_routine`, 26.12.2026)

`{ id, change }`, with one of: `{ kind: 'rest', exercise_template_id, seconds (30–600), expect? }` · `{ kind: 'move', exercise_template_id, to, expect? }` (a place from 0) · `{ kind: 'add_set', exercise_template_id, expect? }` (a copy of the last working set, right after it; `expect` = the working sets it must still have, so a second tap after a lost answer adds none) · `{ kind: 'drop_last_set', exercise_template_id, expect_sets }` (its Undo, only while the exercise has that many). Read fresh, everything else back as read, stored from Hevy's answer: the rules of "Weights into a routine".

The answer is `{ changed, before, why? }`: `before` is the old rest, the old place or the old number of working sets. Nothing is written, with the reason, when the exercise is `gone`, is in the routine `twice`, is not what the caller expected any more (`changed`; also a place the routine no longer has), is in a `superset` (nor is anything moved between two partners), or is so already (`same`).

## Pinned notes and workout pictures (migration 243, 22.12.2026)

The owner's words (22.12.2026): "Also do a check for api and integrations if there some sort of updates or New
features we can use add them and update the files". From the list that check gave, the owner picked "Hevy notes +
pictures" (the option's wording was the lead's) and later said: "You can go for rest." The same day the owner took
progress pictures out again: asked about this work's pictures, "No hevy body pics"; asked which pictures to take
out, "No progress pics". **So pinned notes and workout pictures are built; progress pictures are not.** Everything
below this line that reads as a choice is the builder's or the lead's, not an owner rule.

- **Pinned notes** — the cues pinned to an exercise in Hevy. Every sync reads the whole list (`syncAllPinnedNotes`,
  100 a page) into `hevy_pinned_notes`; the exercise popup shows an exercise's notes, oldest first like Hevy, from
  the database. **Read-only:** the browser may only select its own rows, and no function calls the three write
  operations. **A note deleted in Hevy leaves here with the next sync** — but only after a complete listing (every
  page in the spec's shape); an incomplete one stores what it read and deletes nothing. The webhook reads them too
  (a cue is often written during the workout that was just saved): after the workout is stored, only while the
  worker's time allows, and a failure there fails nothing.
- **A workout picture's address is behind a wall.** A picture can show the owner's body, and its address opens it
  for anyone who holds it, so the address is kept **out of the browser's database rights**: `hevy_workout_pictures`
  has no grant and no policy for the browser. The reason is the assistant: its read query (`ask_database` →
  `ai_run_read_query`) runs with the browser's own rights, so any column the app could select, the assistant could
  read — and the AI call log would keep, and the device copy of answers would hold. **This is the lead's decision
  (22.12.2026), by the owner's rule "Security > Feature": when a choice trades safety for convenience, pick
  safety** — the first build kept the addresses on the workout row (no request to draw them), the owner review and
  the security review both asked for the wall. What the browser, and so the assistant, can know:
  `hevy_workouts.media_kinds` (how many pictures a workout has and which are video stills). Where an address never
  goes: the assistant's tools and the AI call log (no right on the table; `verify-db-hevy-notes-pictures` asks the
  real read query), the activity log (no audit trigger; the read is a query, not a logged action), the function
  logs (counts and error codes only), the device copy of answers (`hevy-workout-pictures` is in `NEVER_KEPT`, and
  the hook drops the answer when the popup closes, `gcTime: 0`), a cache on the way (`hevy-api` answers it with
  `Cache-Control: no-store`). It does sit in the browser's own picture cache once shown, like any picture.
- **A workout's pictures** — `media[]` is read from the workout answers the functions already get (the webhook's
  `GET /v1/workouts/{id}`, the events feed, the workout list, the answers to our own workout writes): no extra
  request to Hevy. An answer that carries no `media` list leaves the stored pictures alone; an empty list clears
  them. The session popup draws the frames at once from `media_kinds` (fixed squares, so nothing moves) and asks
  `hevy-api`'s `workout_pictures` action for that one workout's addresses — only for a workout that has pictures,
  never for one without. Storing the addresses never fails a workout: if it fails, the row is set back to "never
  read" (no frames for pictures that are not there) and the next read of the workout tries again — a Sync reads only
  what changed in Hevy since the last one, so that is when the workout changes there, or Import all. Each address is
  written over its own place and the places past the last are then deleted (23.12.2026): deleting first and
  inserting after failed when the webhook and a Sync stored one workout at once, and hid its pictures.
- **The `workout_pictures` action** takes the owner's token and `HEVY_USER_ID` and one workout id of the id
  pattern, reads only the caller's own rows, passes each address through `cleanHevyPictureUrl` again on its way
  out, never calls Hevy and logs nothing.
- **One rule for a picture address**, in three places that must say the same (`verify-hevy-notes-pictures`
  compares them): `cleanHevyPictureUrl` (the shared block, where it enters and again on its way out of `hevy-api`),
  `hevy_picture_url_ok()` (243's check on the picture table) and
  `hevyPictureUrl` (`hevyPictures.ts`, right before an `<img>` is drawn). No address sits in a column the browser
  can write: the workout row it may insert (182, Check workouts with Hevy's Undo) carries only the kinds, so a
  forged insert can draw empty frames and nothing else. Only **https** on
  **`d2l9nsnmtah87f.cloudfront.net`**, plain URL characters, at most 2,048; the address is taken apart, rebuilt and
  compared whole — never a prefix test. Pictures are drawn with a plain `<img referrerPolicy="no-referrer"
  loading="lazy">` in a box of a fixed size; no function ever fetches a picture.

## Traps

- **The picture host is the spec's example, not a promise (22.12.2026).** Every example of `media.url` and
  `media.thumbnail_url` in the spec is on `d2l9nsnmtah87f.cloudfront.net`; nothing in the spec or
  on the developer site names the hosts Hevy serves pictures from. The allow-list holds that one host, so **if real
  pictures come from another host, none is stored or shown** — nothing breaks: the Sync toast says "N pictures not
  stored (not on Hevy's picture host)" and the functions log the count (never an address). The fix is then a new
  migration for `hevy_picture_url_ok()` plus the two constants, after reading a real address.
- **Older workouts get their pictures with Import all.** Sync reads only the workouts changed since the last
  sync (the events feed) and the webhook only the saved one, so a workout stored before 243 has `media_kinds`
  NULL and no stored picture until it changes in Hevy or **Import all** reads every workout again. Pinned notes
  come with any Sync (their list is read whole).
- **Saving a measurement here may remove its progress picture in Hevy — not stated, not tested.** `PUT
  /v1/body_measurements/{date}` says "All fields are overwritten; omitted fields are set to null", `picture_url`
  is read-only (it cannot be sent), and the spec does not say whether the PUT keeps the picture. If it does not,
  the picture is probably gone for good. This risk is as old as the app's measurement save (it is not new with
  243, and 243 does not change it). **The app cannot warn:** it reads nothing about pictures (the owner's decision
  above), so it does not know which entries have one. Until someone tries it with a throwaway entry and a
  throwaway picture, an entry whose picture matters is safer edited in the Hevy app.
- **A picture's address is most likely a link that needs no sign-in and never expires — not confirmed with a real
  picture.** The spec's example is a plain address on a public picture host, with no signature in it. The security
  review (22.12.2026) asked that host, without signing in, for a file that does not exist and got the storage's own
  "AccessDenied" through the picture host — not a refusal of a signed link. So anyone who gets an address can most
  likely open the picture for as long as it exists, which is why a workout picture's address is kept where neither
  the browser's database rights nor the assistant reach (above).
- **Undo of "Check workouts with Hevy" does not bring a workout's pictures back.** The delete runs as the browser,
  which has no right on `hevy_workout_pictures`: the pictures go with their workout (ON DELETE CASCADE) and the
  Undo toast says "Not brought back: hevy workout pictures" — for any workout, with or without pictures, since the
  browser cannot see which. Those are workouts Hevy no longer has, so no sync brings the pictures back either; the
  restored row may still say it has pictures (`media_kinds`), and the popup then shows the frames while it asks and
  closes the row when none comes.
- **An account with no pinned notes — unverified.** The spec shows an empty `pinned_notes` list for it. If Hevy
  answers 404 instead (as `GET /v1/body_measurements` does past its last page), the read fails, nothing is pruned
  and the Sync toast says "pinned notes not read" every time; `hevyListAll` treats a 404 as the end of a list only
  after page 1. To be checked at the first real Sync (deploy checklist).
- **Pinned notes have no "changed since".** The list has no `updated_at` and no event feed, so every sync reads all
  of it (100 a page) and compares ids; an edited note keeps its id and replaces the stored words.

- **Exercise `notes` is deprecated (spec, 22.12.2026) — and it is the field we read and write.** In a workout's
  and a routine's exercises `notes` is now "All of the exercise's pinned_notes joined into one string, oldest
  first. Kept for older integrations; use pinned_notes instead."; in the POST/PUT bodies it is "Saved as a single
  note on the exercise. Ignored when pinned_notes is sent." No end date is given. All four functions store
  `notes` (the shared block), and `routineForm.formToPayload` / `hevy-api` send it. Read from the spec's words,
  not tested: a routine saved from here whose exercise has several notes in the Hevy app comes back as one
  joined note.
- **The webhook is removed after failed deliveries** (https://developers.hevy.com/api-key, 22.12.2026): "Respond
  with 200 OK within 5 seconds. Redirects aren't followed"; "Anything else, including other 2xx codes, is retried
  3 times (after 1, 5 and 15 minutes). If the last retry fails too, we remove the webhook and email you." So the
  same `workoutId` can arrive more than once (our upsert is idempotent). Until 22.12.2026 `hevy-sync` answered
  only after it had fetched the workout, stored it and checked the exercise templates, with a 502 when the fetch
  failed and a 500 when the store failed, so it could lose its webhook during an outage or a slow fetch.
  **Since 22.12.2026 it answers 200 first:** as soon as the secret has matched (constant time, `sameSecret`) and
  the body holds a `workoutId` of an id's shape, it answers `{ ok: true, workoutId }` with 200 and does the work
  after the answer (`syncWorkout`, handed to `EdgeRuntime.waitUntil`, Supabase's background tasks; without that
  runtime, a local run, the work is awaited). The answers that are not 200 are the ones from before the work:
  401 (no or wrong secret), 400 (no `workoutId`, or one that is not an id), 500 (`HEVY_USER_ID` not configured),
  405. A failed read or store is never a 5xx to Hevy: failed deliveries are what removes the webhook.
  - **A failed sync retries by itself (the lead's decision, 22.12.2026 — not an owner rule).** Hevy no longer
    retries a delivery, because it always gets its 200. So inside the background work a failed read of the workout
    or a failed store is tried two more times, after 20 s and then 60 s (`RETRY_PAUSES_MS`). One read may take 10 s
    (`HEVY_FETCH_MS`), so three tries end about 110 s after the answer, inside the 150 s a function's worker lives
    on Supabase's free plan (https://supabase.com/docs/guides/functions/limits, read 22.12.2026); a try that could
    not end within 120 s of the start is not started (`WORK_BUDGET_MS`). Every failure is logged
    (`hevy-sync: try 1 of 3 failed: GET /v1/workouts/{id}: Hevy has a problem on its side (HTTP 500) — …`), and after the last one the log says
    `hevy-sync: gave up after 3 tries: the workout is NOT stored. Training → Sync reads it.` **The recovery step
    is Training → Sync:** it reads every workout changed since the last sync through the events feed, the missed
    one included. Nothing tells the owner in the app that a delivery was given up; the function's log does.
  - **The id is checked where it comes in (security review, 22.12.2026).** The `workoutId` becomes part of an
    address asked with the owner's API key, so only a text of an id's shape goes on — letters, digits, `-` and
    `_`, at most 64 (`HEVY_TEMPLATE_ID`, the file's own id pattern; a UUID fits). Anything else — a path such as
    `../exercise_templates/…`, an object, a longer text — is the 400, with nothing fetched or queued, and the
    answer does not repeat the value. The id is `encodeURIComponent`-ed where it joins the path, and the log names
    the fixed path `GET /v1/workouts/{id}`: a failure's own text is written with `{id}` in the id's place, since a
    network error can hold the address it asked. That a real workout id always has this shape is taken from
    Hevy's examples (UUIDs), not from a live delivery.
  - Checked by `verify-hevy-api` (the real handler run with a Hevy that never answers, fails once, fails three
    times, answers slowly, and a database that fails; 13 ids that are refused). **Not tried live:** a real
    delivery, and how long the runtime keeps the work alive after the answer (the worker's wall clock is shared
    with whatever else it served).
- **No Hevy request follows a redirect (security review, 22.12.2026).** Every `fetch` to `api.hevyapp.com` in the
  four functions sets `redirect: 'error'` (since 24.12.2026 they all go through one door, `askHevy` in the shared
  block; `verify-hevy-api` checks that there is no other). The key travels in a custom `api-key` header, which a followed redirect
  would carry to whatever host it points at. Hevy's API paths did not redirect when this was written (its docs
  page does: `api.hevyapp.com/docs/` → `developers.hevy.com/docs`); if one ever does, the call fails with a
  network error instead of following it, and the address in the code is the thing to change.

- **Page sizes.** `pageSize` is at most 10 everywhere except `exercise_templates` (100); more is a 400
  ("Invalid page size"). Every list is read page by page through `hevyListAll` in the shared block, up to the highest
  `page_count` any page named; an empty page or a 404 before that is an error (24.12.2026). A page in the middle that is
  short but not empty can't be noticed: Hevy names no number of rows for a list.
- **Routine folders were read as one page.** An old comment said the endpoint takes no `pageSize`; the spec
  pages it at 10, so an account with more than 10 folders never got the rest. Both syncs now read every page
  (14.10.2026).
- **Past the last page** `GET /v1/body_measurements` documents a 404 ("Page not found"); `hevyListAll` never asks
  past the last page Hevy named, and takes a 404 as the end only of a list that never said how many pages it has. A list
  in another shape stops the read — routines are only pruned after a complete listing.
- **The events `since` cursor.** `GET /v1/workouts/events?since=` lists updates and deletes since that moment,
  **newest first**. Two fixes on 14.10.2026: (1) a workout edited twice between syncs kept its *oldest*
  version (every event overwrote the previous one, and the oldest came last) — now the newest wins; (2) the
  cursor was stamped "now" after all the work, so an edit made in Hevy while a sync ran fell between the read
  and the stamp and was never read — now the cursor is the moment the read began (Import all: the moment the
  import began). Re-reading a few events next time is harmless: every upsert is idempotent.
- **PUT overwrites every field.** `PUT /v1/body_measurements/{date}`: "All fields are overwritten; omitted
  fields are set to null" — the save merges with the stored day first (a partial save once wiped a day).
  `PUT /v1/routines/{id}` replaces the whole exercise list; `PUT /v1/workouts/{id}` the whole workout.
- **409 on POST body_measurements** for a date that already has an entry: the save PUTs first and POSTs only
  when the PUT answers 404.
- **Null fields are a 400** on the body-measurement PUT ("Expected number, received null", live-verified):
  empty fields are omitted, never sent as null.
- **Empty bodies.** The body-measurement PUT (200, live-verified) and POST (201, the spec: "The response body is
  empty") answer nothing; `hevyRequest` parses tolerantly (empty or non-JSON → null).
- **Wrapped and bare shapes.** `POST /v1/workouts` answers `{ workout: [Workout] }` (a one-element array);
  `GET`/`PUT /v1/workouts/{id}` the Workout bare; routines `{ routine }`; `GET /v1/user/info` `{ data }`; an
  exercise template, a routine folder and a body measurement by id bare; history `{ exercise_history }`; the
  count `{ workout_count }`. `unwrapEntity` (hevy-api) accepts direct, `{ key: … }` and `{ key: [ … ] }`; the
  shared block's readers accept the bare and the wrapped form too.
- **Strict payloads** (each a real 400): `rep_range: null` ("must be of type object") — omit it; `folder_id` on
  a routine PUT ("not allowed"); `index`/`title`/`routine_id` in a workout or routine body.
- **The create enum is not the stored one.** POST `exercise_type` takes `bodyweight_assisted_reps`, while the
  library's templates say `bodyweight_assisted`, `bodyweight_weighted`, `floors_duration`, `steps_duration`
  (the spec's `ExerciseTemplate.type` is a free string). The form offers exactly the spec's 8.
- **A number for a text id.** `POST /v1/exercise_templates` answers `{ id }` with an integer in the spec's
  example, while template ids are text elsewhere ("D04AC939", a UUID). It is turned into text and read back by
  id; when that read fails, the exercise comes with the next Sync (the toast says so).
- **Custom exercises made in the Hevy app** used to reach the app only with Import all: a workout naming one
  showed an unknown exercise. The library is now re-read on every Sync, and a workout naming a template not
  stored here fetches it by id (the webhook too).
- **Body-measurement names.** The spec's `BodyMeasurement` and `PutBodyMeasurement` name seven circumferences
  **without** `_cm` (`abdomen`, `waist`, `hips`, `left_thigh`, `right_thigh`, `left_calf`, `right_calf`); the
  other ten keep it (`neck_cm`, `chest_cm`, `left_bicep_cm` …). Until 14.10.2026 the code read and wrote
  `waist_cm` etc., so those seven never arrived from Hevy and were probably never sent. Now both syncs read either
  name (the spec's first) and `hevy-api` sends the spec's names (`HEVY_NAME`); our columns keep `_cm`. The spec
  is the confirmation; the deploy checklist has the first real check (save a waist value, Sync, it stays).
- **No delete, except a pinned note.** The API cannot delete a workout, routine, folder, custom exercise or
  body measurement (the one DELETE in the spec, new on 22.12.2026, is `/v1/pinned_notes/{noteId}`, which we
  don't call).
  Delete in the Hevy app: routines disappear here on the next Sync (pruned); workouts through the events feed;
  folders and custom exercises are not pruned.
- **Limits**: 403 on POST routines (routine limit; the spec's body is `{ error: "routine-limit-exceeded",
  message }`) and POST exercise templates (custom exercise limit, `exceeds-custom-exercise-limit`).
- **Rate limits are documented since the 22.12.2026 check** (https://developers.hevy.com/rate-limits; until
  then none was, and the spec only asked for no requests at exactly xx:00). Every request counts for the
  caller's IP address: 1,000 per 5 minutes. Writes also count for the Hevy account: `POST /v1/workouts` 1,000
  per 24 hours, `POST /v1/routines` 40 per 5 minutes, `PUT /v1/routines/{routineId}` 20 per 5 minutes,
  `POST /v1/routine_folders` 20 per 5 minutes (and, not called here, `POST /v1/pinned_notes` 100 per 5 minutes
  and the two image uploads 100 per 24 hours together). Over a limit the answer is 429 "with an empty body and
  no Retry-After header"; each limit is "a fixed window that starts with your first request". "The IP address
  limit covers every request from that address" — ours leave from Supabase's addresses. None of the four
  functions waits and retries on a 429: it is an error like any other non-2xx answer. For a scheduled job:
  "Pick a random minute instead of running exactly on the hour" (ours are manual or the webhook).
- **The count check** compares `workout_count` with the workouts stored here that Hevy created up to the check
  (`hevy_created_at ≤ count_checked_at`), so a workout the webhook brought in afterwards is no mismatch. Any gap
  has one button ("Fetch missing workouts" when Hevy has more, "Check workouts with Hevy" when the app has more):
  it reads every page of `GET /v1/workouts`, stores what's missing, and — only after a complete listing — offers
  the stored workouts Hevy no longer lists for deletion (the question, then "N workouts deleted · Undo").
- **A failed account read says so.** `refreshHevyAccount` stores why in `hevy_account.last_error` /
  `last_error_at` ("user info: Hevy answered 404", "count: unexpected shape"; a status or a shape, never a
  header) and keeps the facts it already had; the Hevy card shows the line, the Sync toast adds " · Hevy
  account not read (…)". A good read clears it.
- **The exercise library never fails a Sync.** It is read after routines and body measurements, on its own;
  when it fails, Sync answers `exercise_templates: null` and the toast says "exercise library not read".
- `superset_id` is the spec's name; an older `supersets_id` is still read. Routine responses carry no `rpe`
  (stored NULL) and, in the spec, no routine-level `notes` (still so on 22.12.2026; the exercises' `notes` are
  there, deprecated).
- Exercise history entries have no set index: sets are shown in the order Hevy sends them. Dates are sent in the
  spec's own format, whole seconds (`2024-01-01T00:00:00Z`).

## Log

### 26.12.2026 — a short version of a session, and one change to a routine
- `hevy-api` `send_short` and `change_routine`, migration 249 (`training_short_sends`, `hevy_workouts.is_short`,
  `hevy_routines.is_short`). `send_targets` reads and writes through the same two helpers now; what it sends is unchanged.
- Checks: `verify-short-session` (the real function against a made-up Hevy), `verify-db-short-sessions`.
- Not tried live: how Hevy shows a routine that was written over, and whether a workout started from it names it in `routine_id`
  as one started from any routine does.

### 24.12.2026 — limits, plain words, and an empty list
- Limits and second tries: `limits.md`. "Hevy API 500: GET /v1/…" is now "Hevy has a problem on its side (HTTP 500) — try
  again in a few minutes"; a refused key says so; what Hevy didn't accept (400) keeps Hevy's own short reason, no address.
- A new workout, routine, exercise or folder whose answer is lost says to press Sync before saving it again.
- A list with a page missing in the middle (an empty one, a 404, or a page that suddenly names fewer pages) is an error
  for every list: nothing is pruned after it and the events cursor stays, in Import all too. Until now an empty second
  page of the events moved the cursor past a deletion on the third.
- Routines and pinned notes: a whole but empty list while 3 or more are here deletes nothing. The answer names what was
  kept (`routines_kept`, `pinned_notes_kept`), and Sync and Import all ask "Remove your 4 routines here too?": routines go
  through the app's own delete with Undo, notes through one more Sync with `accept_no_notes: true` in its body (the browser
  may not delete them). An answer without its list fails the Sync (before, a `{}` for the events moved the cursor past
  edits nobody read, and without `page_count` the read never ended).
- `hevy-api`: a workout's or routine's id and a measurement's day are checked before they join Hevy's address.
- Import all may take 140 s (it was going to be cut at 120).
- Not tried live.

### 22.12.2026 — pinned notes and workout pictures (migration 243)

- `GET /v1/pinned_notes` is called (21 of 28 operations): `hevy_pinned_notes`, read-only, shown in the exercise
  popup ("Pinned in Hevy"); a note deleted in Hevy is deleted here after a complete listing.
- Workout `media[]` → `hevy_workout_pictures` (service role only: an image's address, a video's still) +
  `hevy_workouts.media_kinds`; shown in the session popup, fetched through `hevy-api` `workout_pictures` when the
  popup opens for a workout that has pictures. **Behind the wall by the lead's decision, 22.12.2026** ("Security >
  Feature"; the first build had the addresses on the workout row, readable by the assistant's database tool).
- **No progress pictures (the owner's decision, 22.12.2026):** asked about this work's pictures the owner answered
  "No hevy body pics", and asked which pictures to take out, "No progress pics". BodyMeasurement `picture_url` is
  not read; what had been built for it the same day (a service-role-only table, a mark on the measurement row, a
  camera button on Health → Body, a `hevy-api` read, a warning in the edit popup) was taken out before it shipped.
- `hevy-api`'s `workout_pictures` answer carries `Cache-Control: no-store` (security review, 22.12.2026).
- Picture addresses: https on `d2l9nsnmtah87f.cloudfront.net` only (the spec's examples), checked by the functions,
  the database and the app. The Sync answers gained `pinned_notes` and `pictures_refused`.
- Not built: progress pictures (above), the two picture uploads, creating / changing / deleting a pinned note,
  playing a video.
- **Not verified live** (no key): the two shapes, the picture host, whether a note's `id` is always a UUID,
  whether the events feed's workouts carry `media`, whether the body-measurement PUT keeps the picture, what Hevy
  answers for an account with no pinned notes, whether a picture's address really opens without a sign-in.
- Checks: `verify-hevy-notes-pictures`, `verify-db-hevy-notes-pictures`, `verify-hevy-api`.

### 22.12.2026 — re-checked against the provider

Docs only (no call with a key). Built the same day: `hevy-sync` meets the webhook delivery rule (Traps), and the
pinned notes and workout pictures are read (the entry above). The operations still not called and the fields still not read
are listed under "Not called" and "Fields we deliberately don't use"; the other new traps are the exercise `notes`
deprecation, the webhook's removal and the rate limits.

- **Moved** (some time after our read of 25.10.2026): https://api.hevyapp.com/docs/ answers 301 to
  https://developers.hevy.com/docs, the old
  `swagger-ui-init.js` is a 404, and the spec is https://developers.hevy.com/openapi.json (OpenAPI 3.0.0,
  version "0.0.1", server `https://api.hevyapp.com`). The key page https://hevy.com/settings?developer redirects
  to https://developers.hevy.com/api-key. A call without a key answers 401 `InvalidApiKey`.
- **Confirmed:** all 22 operations of 14.10.2026 are in the spec with the same paths, page sizes (10; exercise
  templates 100) and answer shapes; the `api-key` header; the body-measurement names (seven without `_cm`); the
  events feed newest first; the three enums of the New exercise form (8 / 9 / 20 values); `thumbnail_url`;
  UserInfo; the webhook body `{ "workoutId" }` with an optional Authorization header.
- **Changed — the exercise `notes` field is deprecated** in workouts and routines, read and written, in favour
  of `pinned_notes[]`. No end date. We read and write `notes` (Traps).
- **Changed — the spec and our live results disagree, not re-tested:** `PutRoutinesRequestBody` lists `folder_id`
  (nullable) and the request sets' `rep_range` is nullable, while Traps records a real 400 for `folder_id` on a
  routine PUT and for `rep_range: null`. The code still omits both; test with the key before relying on either.
- **New — rate limits** (https://developers.hevy.com/rate-limits) and **webhook delivery rules**
  (https://developers.hevy.com/api-key): Traps. The delivery rules were met in code the same day (`hevy-sync`
  answers 200 before it works, and retries a failed sync itself).
- **New — 6 operations (28 in all):** a workout picture upload, a body-measurement progress picture, and
  the pinned notes of an exercise template (list, create, update, delete); the list is called since the same day,
  the other five are not. **New — fields:** Workout `media[]` (read since the same day), BodyMeasurement
  `picture_url` (not read: the owner's decision, 22.12.2026) and exercise `pinned_notes[]` (not read). Whether `PUT /v1/body_measurements/{date}`
  ("omitted fields are set to null") keeps the picture is not stated — not verified.
- **New, unused — OAuth apps** (https://developers.hevy.com/authentication): authorize at
  `https://hevy.com/oauth/authorize`, tokens at `https://hevy.com/api/token`, an access token lasts one hour and
  "Each refresh token works once"; nine scopes (`read-workout`, `modify-workout`, `read-routine`,
  `modify-routine`, `read-exercise`, `modify-exercise`, `read-body-measurement`, `modify-body-measurement`,
  `read-profile`); an app works "for up to 10 accounts straight away" and is reviewed before it opens to
  everyone. An app's webhook is signed — `Hevy-Signature: sha256=` + the HMAC-SHA256 of the raw body keyed with
  the client secret — and carries `{ "type": "workout.created", "workoutId", "userId" }`. The personal-key
  webhook we use is documented without a signature, only the optional Authorization header.
- **New — Developer terms** (https://developers.hevy.com/terms) govern Integrations and OAuth apps; they "do not
  apply to personal API keys that only access data in the account that generated them". For an Integration they
  rule out, among other things, using the data "to train, fine-tune or improve AI models" and say continuous
  sync that mirrors Hevy workouts is "generally less likely to receive Approval" — a reason to stay on the
  personal key.
- **Not verified:** anything that needs the key (live shapes of `media`, `pinned_notes`, `picture_url`; the two
  400s above); Hevy's changelog page (https://www.hevyapp.com/community-updates/ answered 403 to this session),
  so none of the changes above has a date from Hevy.

### 25.10.2026 — no animation in the spec

- Checked against the published swagger (https://api.hevyapp.com/docs/): an exercise template has no
  animation or video field — only the still `thumbnail_url`. The exercise popup's animation comes from the
  ExerciseGymGifsDB GIF (on top since 25.10.2026); Hevy's still sits small below it.

### 14.10.2026 — review fixes (migration 154, before its merge)

- Body measurements: the seven circumferences are read under the spec's names (`waist`, …) or ours, and sent to
  Hevy under the spec's names.
- `hevy_account.last_error` / `last_error_at`: a failed user-info or count read is stored, shown on the Hevy card
  and named in the Sync toasts.
- The count check's button shows for any gap; stored workouts Hevy's complete list no longer has are offered for
  deletion with Undo.
- Sync reads the exercise library last and on its own (`exercise_templates: null` when it fails).
- The exercise popup: Hevy's picture on top, History from Hevy open on 3 months, the GIF below as a small
  labelled "Animated demo"; Fix GIF says it sets that demo.

### 14.10.2026 — the whole public API (migration 154)

- This page, checked against the published OpenAPI (22 operations). No live sample of the new fields.
- `GET /v1/user/info` and `GET /v1/workouts/count` after every Sync / Import all → `hevy_account`; the Hevy card
  shows "@username · Hevy Pro · kg · km" and, when the counts differ, "Hevy has N workouts, the app has M"
  with **Fetch missing workouts** (`hevy-api` `sync_missing_workouts`, every page of `GET /v1/workouts`).
- `thumbnail_url` stored on `hevy_exercise_templates`; exercise pictures show Hevy's first, the
  ExerciseGymGifsDB GIF stays the fallback and the animated demo in the new exercise popup.
- Sync re-reads the exercise library (100 per page); a workout naming a template not stored here fetches it
  with `GET /v1/exercise_templates/{id}` (webhook, both syncs, hevy-api).
- `GET /v1/exercise_history/{id}` → **History from Hevy** in the exercise popup.
- `POST /v1/exercise_templates` (+ read-back) → Exercises → New exercise; `POST /v1/routine_folders`
  (+ `GET /v1/routine_folders/{id}`) → Routines → New folder.
- Fixed: routine folders read past page 1; the events feed keeps a workout's newest edit; the events cursor is
  the moment reading began.

### 27.09.2026 — payloads checked

- Workout and routine write payloads checked against the published OpenAPI: `sanitizeWorkoutBody`'s whitelist,
  no `rep_range: null`, no `folder_id` on a routine PUT; no routine DELETE exists (a routine deleted in the Hevy
  app leaves on Sync).
