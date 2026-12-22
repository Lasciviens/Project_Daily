-- 243 · Hevy's pinned notes and pictures (docs/integrations/hevy.md, Log 22.12.2026).
--
-- The owner's words this answers (22.12.2026): "Also do a check for api and integrations if there some sort of updates
-- or New features we can use add them and update the files". From the list that check gave, the owner picked "Hevy
-- notes + pictures" (the option's wording was the lead's) and later said: "You can go for rest."
--
-- Shapes are Hevy's published OpenAPI as read on 22.12.2026 (PinnedNote, WorkoutMedia, BodyMeasurement.picture_url).
-- No live sample: a development session has no Hevy key.
--
-- 1. hevy_pinned_notes — the notes pinned to an exercise template in Hevy (GET /v1/pinned_notes), one row per note.
--    Read-only here: the Hevy syncs write (service role), the browser reads its own rows and does nothing else. The
--    words are the owner's own, saved as typed (at most Hevy's own 10,000 characters). No foreign key to
--    hevy_exercise_templates: a note can name an exercise the library here doesn't have yet.
--
-- 2. hevy_workout_pictures — the pictures of a workout (Workout.media), one row per picture in Hevy's order: an
--    image's own address; for a video only its still (WorkoutMedia.thumbnail_url) — the video itself is not stored.
--    hevy_workouts.media_kinds says how many there are and which are video stills ({image,video}; NULL = never
--    read, a workout synced before 243) — enough for the app to draw the frames, and no address.
--
-- 3. hevy_progress_pictures — the progress picture of a body measurement (BodyMeasurement.picture_url), one row per
--    day. hevy_body_measurements.has_picture only says that a day has one.
--
-- Both picture tables are readable by the service role ONLY (the lead's decision for workout pictures, 22.12.2026,
-- by the owner's rule "Security > Feature": a workout photo can show the owner's body, and its address opens the
-- picture for anyone who holds it). The browser's own database rights are also the assistant's (its read query,
-- ai_run_read_query, runs with the caller's rights), so a column the browser could select is one the assistant
-- could read, the AI call log would keep and the device copy of answers would hold. The app gets a workout's or one
-- day's addresses from the hevy-api function (`workout_pictures`, `progress_picture`; the owner's token), never
-- from the database. No address sits in a column the browser can write either: the workout row it may insert
-- (182, "Check workouts with Hevy" and its Undo) carries only the kinds.
--
-- A picture address is input from an outside service and ends up in an <img src>: hevy_picture_url_ok() accepts only
-- https on the one host Hevy's spec shows its pictures on, plain URL characters, at most 2,048 — for every writer.
--
-- A workout's pictures go with their workout (ON DELETE CASCADE). "Check workouts with Hevy" deletes as the caller,
-- who has no right on the pictures: they are deleted with the workout and its Undo says they are not brought back
-- (app_delete_rows names the table in `hidden`). Such a workout is one Hevy no longer has, so no sync brings them
-- back either.
--
-- No trg_audit on the new tables: bulk-synced Hevy data (like every hevy_* table), neither user-authored nor
-- undoable from Developer → Activity — and a picture's address must not enter the activity log.
-- Re-runnable: IF NOT EXISTS, CREATE OR REPLACE, the pg_constraint / pg_policies guards. No BEGIN/COMMIT: the deploy
-- runs it as one transaction.

-- ── The one check for a picture address ─────────────────────────────────────
-- The host is compared whole (the pattern is anchored and ends the host with "/"): never a prefix test on a URL.
create or replace function public.hevy_picture_url_ok(p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_url is not null
     and char_length(p_url) <= 2048
     and p_url ~ '^https://d2l9nsnmtah87f\.cloudfront\.net/[A-Za-z0-9._~%/+=&?-]+$'
$$;

comment on function public.hevy_picture_url_ok(text) is
  'Whether a text is a picture address the app may store and show: https on Hevy''s own picture host (the one its '
  'OpenAPI shows), plain URL characters, at most 2,048. Used by the checks of hevy_workout_pictures and '
  'hevy_progress_pictures (243).';

-- Only the service role writes a row that this checks; nobody else needs to call it.
revoke all on function public.hevy_picture_url_ok(text) from public, anon, authenticated;
grant execute on function public.hevy_picture_url_ok(text) to service_role;

-- ── 1. Pinned notes ─────────────────────────────────────────────────────────
create table if not exists public.hevy_pinned_notes (
  user_id              uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Hevy's own id of the note (a UUID in its spec).
  id                   text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  exercise_template_id text not null check (exercise_template_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- The owner's own words, as typed in Hevy (its limit: 10,000 characters).
  content              text not null check (char_length(content) <= 10000 and content ~ '\S'),
  -- PinnedNote.created_at; the notes of an exercise are shown oldest first, as Hevy lists them.
  hevy_created_at      timestamptz,
  synced_at            timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.hevy_pinned_notes enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'hevy_pinned_notes' and policyname = 'Users read own hevy pinned notes'
  ) then
    create policy "Users read own hevy pinned notes" on public.hevy_pinned_notes
      for select using ((select auth.uid()) = user_id);
  end if;
end $$;

create index if not exists hevy_pinned_notes_template_idx
  on public.hevy_pinned_notes (user_id, exercise_template_id);

-- Read-only for the browser: only the service role (the Hevy syncs) writes.
revoke all on public.hevy_pinned_notes from anon, authenticated;
grant select on public.hevy_pinned_notes to authenticated;
grant select, insert, update, delete on public.hevy_pinned_notes to service_role;

comment on table public.hevy_pinned_notes is
  'The notes pinned to an exercise template in Hevy (GET /v1/pinned_notes), refreshed by the Hevy syncs; a note Hevy '
  'no longer lists is deleted after a complete listing. Read-only for the browser (243).';

select public.owner_lock_apply('public.hevy_pinned_notes');

-- ── 2. A workout's pictures ─────────────────────────────────────────────────
-- What the browser may know: how many pictures, and which are video stills. Never an address.
alter table public.hevy_workouts
  add column if not exists media_kinds text[] null;

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.hevy_workouts'::regclass and conname = 'hevy_workouts_media_kinds_check'
  ) then
    alter table public.hevy_workouts
      add constraint hevy_workouts_media_kinds_check
      check (media_kinds is null or (media_kinds <@ array['image', 'video']
                                     and coalesce(array_ndims(media_kinds), 1) = 1
                                     and cardinality(media_kinds) <= 10));
  end if;
end $$;

comment on column public.hevy_workouts.media_kinds is
  'The kinds of the workout''s pictures in Hevy''s order (image, or video for a video''s still); NULL = never read. '
  'The addresses are in hevy_workout_pictures, which only the service role reads (243).';

create table if not exists public.hevy_workout_pictures (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  workout_id  text not null references public.hevy_workouts(id) on delete cascade,
  -- The picture's place in Workout.media ("in display order").
  index       smallint not null check (index between 0 and 9),
  type        text not null check (type in ('image', 'video')),
  -- An image's own address; a video's still.
  picture_url text not null check (public.hevy_picture_url_ok(picture_url)),
  synced_at   timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  primary key (user_id, workout_id, index)
);
alter table public.hevy_workout_pictures enable row level security;

-- The cascade from hevy_workouts looks its rows up by workout_id.
create index if not exists hevy_workout_pictures_workout_idx
  on public.hevy_workout_pictures (workout_id);

-- Service role only, like a token table: no browser policy and no browser grant, so neither the app's own reads nor
-- the assistant's read query (which runs with the browser's rights) can reach an address.
revoke all on public.hevy_workout_pictures from anon, authenticated;
grant select, insert, update, delete on public.hevy_workout_pictures to service_role;

comment on table public.hevy_workout_pictures is
  'The pictures of a Hevy workout, one address per picture (Workout.media: an image, or a video''s still). Service '
  'role only: the app gets one workout''s addresses from hevy-api (workout_pictures), never from the database, and no '
  'assistant tool may read it (243).';

select public.owner_lock_apply('public.hevy_workout_pictures');

-- ── 3. Progress pictures ────────────────────────────────────────────────────
create table if not exists public.hevy_progress_pictures (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- The measurement's day (BodyMeasurement.date).
  date        date not null,
  picture_url text not null check (public.hevy_picture_url_ok(picture_url)),
  synced_at   timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  primary key (user_id, date)
);
alter table public.hevy_progress_pictures enable row level security;

-- Service role only, for the same reason.
revoke all on public.hevy_progress_pictures from anon, authenticated;
grant select, insert, update, delete on public.hevy_progress_pictures to service_role;

comment on table public.hevy_progress_pictures is
  'The progress picture of a Hevy body measurement, one address per day (BodyMeasurement.picture_url). Service role '
  'only: the app gets one day''s address from hevy-api (progress_picture), never from the database, and no assistant '
  'tool may read it (243).';

select public.owner_lock_apply('public.hevy_progress_pictures');

-- Which days have a picture — all the browser (and so the assistant) can know. Written by the Hevy syncs.
alter table public.hevy_body_measurements
  add column if not exists has_picture boolean not null default false;

comment on column public.hevy_body_measurements.has_picture is
  'Whether Hevy holds a progress picture for this day. The address itself is in hevy_progress_pictures, which only '
  'the service role reads (243).';
