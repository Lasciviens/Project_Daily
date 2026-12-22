-- Migration 242's scenarios (Hevy's pinned notes and pictures), after 242 ran twice on the real 024, 026, 154 and
-- 182, with the real 185 and 189 (the assistant's read query) after it (scripts/verify-db-hevy-notes-pictures.mjs).
-- Setup and the catalogue checks run as the superuser; the Hevy syncs write as service_role; the app — and the
-- assistant's read query — as `authenticated` under row level security and the owner lock. Each `ok` raises on a
-- mismatch. Addresses are made up (the host is the one Hevy's spec shows).
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated, service_role, anon;

-- ── 1. A picture address ───────────────────────────────────────────────────
select t_ok(public.hevy_picture_url_ok('https://d2l9nsnmtah87f.cloudfront.net/profile-images/olanordmann-0b9f4d6e-6a0f-4c8e-9f5d-2a1b3c4d5e6f.jpg'),
            'U1 a picture as Hevy''s spec shows it passes');
select t_ok(public.hevy_picture_url_ok('https://d2l9nsnmtah87f.cloudfront.net/a/b.jpg?Expires=1&Signature=a-b_c~d&Key-Pair-Id=K2'),
            'U1 …with a query too');
select t_ok(not public.hevy_picture_url_ok(u), 'U1 refused: ' || what)
  from (values
    ('http://d2l9nsnmtah87f.cloudfront.net/a.jpg', 'http, not https'),
    ('https://evil.example/a.jpg', 'another host'),
    ('https://d2l9nsnmtah87f.cloudfront.net.evil.example/a.jpg', 'the host as the start of another host'),
    ('https://d2l9nsnmtah87f.cloudfront.net@evil.example/a.jpg', 'the host as a user name'),
    ('https://evil.example/https://d2l9nsnmtah87f.cloudfront.net/a.jpg', 'the host inside a path'),
    ('https://other.cloudfront.net/a.jpg', 'someone else''s CloudFront address'),
    ('https://D2L9NSNMTAH87F.cloudfront.net/a.jpg', 'the host in capitals (not the text the functions build)'),
    ('https://d2l9nsnmtah87f.cloudfront.net:8443/a.jpg', 'a port'),
    ('https://d2l9nsnmtah87f.cloudfront.net', 'no path'),
    ('https://d2l9nsnmtah87f.cloudfront.net/', 'an empty path'),
    ('https://d2l9nsnmtah87f.cloudfront.net/a b.jpg', 'a space'),
    ('https://d2l9nsnmtah87f.cloudfront.net/a.jpg#x', 'a fragment'),
    ('https://d2l9nsnmtah87f.cloudfront.net/a"onerror="x', 'a quote'),
    ('https://d2l9nsnmtah87f.cloudfront.net/a<b>', 'angle brackets'),
    ('https://d2l9nsnmtah87f.cloudfront.net/a\b', 'a backslash'),
    (E'https://d2l9nsnmtah87f.cloudfront.net/a.jpg\nhttps://evil.example/', 'a second line'),
    ('javascript:alert(1)', 'a script'),
    ('data:image/png;base64,AAAA', 'a data address'),
    ('', 'an empty text'),
    ('https://d2l9nsnmtah87f.cloudfront.net/' || repeat('a', 2100), 'over 2,048 characters')
  ) as t(u, what);
select t_ok(not public.hevy_picture_url_ok(null), 'U1 refused: no address');
select t_ok((select provolatile = 'i' and proconfig @> array['search_path=""'] from pg_proc where proname = 'hevy_picture_url_ok')
        and (select provolatile = 'i' and proconfig @> array['search_path=""'] from pg_proc where proname = 'hevy_workout_media_ok'),
            'U1 both checks are immutable with an empty search_path');
select t_ok(not has_function_privilege('anon', 'public.hevy_picture_url_ok(text)', 'EXECUTE')
        and not has_function_privilege('anon', 'public.hevy_workout_media_ok(jsonb)', 'EXECUTE')
        and has_function_privilege('authenticated', 'public.hevy_workout_media_ok(jsonb)', 'EXECUTE')
        and has_function_privilege('service_role', 'public.hevy_picture_url_ok(text)', 'EXECUTE'),
            'U1 a visitor may not call them; the app and the syncs may (their writes run the checks)');

-- ── 2. A workout's pictures ────────────────────────────────────────────────
select t_ok(exists (select 1 from information_schema.columns where table_name = 'hevy_workouts' and column_name = 'media'
                     and data_type = 'jsonb' and is_nullable = 'YES'), 'M2 hevy_workouts.media is a nullable jsonb column');
select t_ok((select count(*) from pg_constraint where conrelid = 'public.hevy_workouts'::regclass and conname = 'hevy_workouts_media_check') = 1,
            'M2 one check after two runs');
select t_ok((select count(*) from public.hevy_workouts) = 2
        and not exists (select 1 from public.hevy_workouts t join public.t_before_workouts b on b.k = t.id
                         where to_jsonb(t) - 'media' is distinct from b.v or t.media is not null),
            'M2 the synced workouts are untouched (no pictures until a sync reads them)');
select t_ok(public.hevy_workout_media_ok(m), 'M2 accepted: ' || what)
  from (values
    (null::jsonb, 'never read (NULL)'),
    ('[]'::jsonb, 'no pictures'),
    ('[{"type":"image","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/profile-images/a.jpg"},{"type":"video","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/workout-videos/b.jpg"}]'::jsonb, 'an image and a video''s still')
  ) as t(m, what);
select t_ok(not public.hevy_workout_media_ok(m), 'M2 refused: ' || what)
  from (values
    ('{}'::jsonb, 'an object, not a list'),
    ('"https://d2l9nsnmtah87f.cloudfront.net/a.jpg"'::jsonb, 'a bare text'),
    ('[1]'::jsonb, 'a list of numbers'),
    ('["https://d2l9nsnmtah87f.cloudfront.net/a.jpg"]'::jsonb, 'a list of bare addresses'),
    ('[{"type":"image"}]'::jsonb, 'an entry without an address'),
    ('[{"picture_url":"https://d2l9nsnmtah87f.cloudfront.net/a.jpg"}]'::jsonb, 'an entry without a type'),
    ('[{"type":"gif","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/a.jpg"}]'::jsonb, 'another type'),
    ('[{"type":"image","picture_url":"https://evil.example/a.jpg"}]'::jsonb, 'an address on another host'),
    ('[{"type":"image","picture_url":"javascript:alert(1)"}]'::jsonb, 'a script as the address'),
    ('[{"type":"image","picture_url":12}]'::jsonb, 'a number as the address'),
    ('[{"type":"image","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/a.jpg","url":"https://evil.example/v.mp4"}]'::jsonb, 'an extra key (a video''s own address is not stored)'),
    ('[{"type":"image","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/a.jpg"},{"type":"image","picture_url":"https://evil.example/b.jpg"}]'::jsonb, 'one good entry and one bad')
  ) as t(m, what);
select t_ok(not public.hevy_workout_media_ok(
  (select jsonb_agg(jsonb_build_object('type', 'image', 'picture_url', 'https://d2l9nsnmtah87f.cloudfront.net/p' || n || '.jpg')) from generate_series(1, 11) n)),
  'M2 refused: more than 10 pictures');

set role service_role;
do $$
begin
  update public.hevy_workouts set media = '[{"type":"image","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/profile-images/a.jpg"}]' where id = 'w-1';
  perform t_ok((select jsonb_array_length(media) = 1 from public.hevy_workouts where id = 'w-1'), 'M2 a sync stores a workout''s picture');
  begin
    update public.hevy_workouts set media = '[{"type":"image","picture_url":"https://evil.example/a.jpg"}]' where id = 'w-1';
    perform t_ok(false, 'M2 the table refuses a picture on another host, from the service role too');
  exception when check_violation then perform t_ok(true, 'M2 the table refuses a picture on another host, from the service role too'); end;
  update public.hevy_workouts set media = '[]' where id = 'w-1';
  perform t_ok((select media = '[]'::jsonb from public.hevy_workouts where id = 'w-1'), 'M2 an empty list clears them (pictures removed in Hevy)');
  update public.hevy_workouts set media = '[{"type":"image","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/profile-images/a.jpg"}]' where id = 'w-1';
end $$;
reset role;

-- The browser: reads its own workout's pictures; may still insert a workout (182, Check workouts with Hevy's Undo) —
-- and that insert cannot carry a picture from anywhere else; it still cannot update.
set role authenticated;
do $$
begin
  perform t_ok((select media -> 0 ->> 'picture_url' from public.hevy_workouts where id = 'w-1') = 'https://d2l9nsnmtah87f.cloudfront.net/profile-images/a.jpg',
               'M2 the app reads its own workout''s pictures');
  perform t_ok(not exists (select 1 from public.hevy_workouts where id = 'w-2'), 'M2 …and never another account''s workout');
  begin
    insert into public.hevy_workouts (id, user_id, title, hevy_updated_at, hevy_created_at, media)
    values ('w-forged', '00000000-0000-0000-0000-000000000001', 'Forged', now(), now(), '[{"type":"image","picture_url":"https://evil.example/track.gif"}]');
    perform t_ok(false, 'M2 a workout inserted from the browser cannot carry a picture on another host');
  exception when check_violation then perform t_ok(true, 'M2 a workout inserted from the browser cannot carry a picture on another host'); end;
  insert into public.hevy_workouts (id, user_id, title, hevy_updated_at, hevy_created_at, media)
  values ('w-back', '00000000-0000-0000-0000-000000000001', 'Put back', now(), now(), '[{"type":"image","picture_url":"https://d2l9nsnmtah87f.cloudfront.net/profile-images/c.jpg"}]');
  perform t_ok(exists (select 1 from public.hevy_workouts where id = 'w-back' and jsonb_array_length(media) = 1),
               'M2 a workout put back by Undo keeps its pictures');
  begin
    update public.hevy_workouts set media = '[]' where id = 'w-1';
    perform t_ok(false, 'M2 the browser still cannot update a workout (182)');
  exception when insufficient_privilege then perform t_ok(true, 'M2 the browser still cannot update a workout (182)'); end;
end $$;
reset role;

-- ── 3. Pinned notes ────────────────────────────────────────────────────────
select t_ok((select relrowsecurity from pg_class where oid = 'public.hevy_pinned_notes'::regclass), 'N3 row level security is on');
select t_ok(exists (select 1 from pg_policies where tablename = 'hevy_pinned_notes' and policyname = 'Users read own hevy pinned notes'
                     and cmd = 'SELECT' and qual ilike '%( SELECT auth.uid()%'), 'N3 a select-own policy with (select auth.uid())');
select t_ok(exists (select 1 from pg_policies where tablename = 'hevy_pinned_notes' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'N3 the owner lock is applied');
select t_ok((select count(*) from pg_policies where tablename = 'hevy_pinned_notes') = 2, 'N3 no write policy, and a second run added none');
select t_ok(has_table_privilege('authenticated', 'public.hevy_pinned_notes', 'SELECT')
        and not has_table_privilege('authenticated', 'public.hevy_pinned_notes', 'INSERT')
        and not has_table_privilege('authenticated', 'public.hevy_pinned_notes', 'UPDATE')
        and not has_table_privilege('authenticated', 'public.hevy_pinned_notes', 'DELETE')
        and not has_table_privilege('authenticated', 'public.hevy_pinned_notes', 'TRUNCATE'),
            'N3 the app reads and nothing else (Supabase''s default grant taken back)');
select t_ok(not has_table_privilege('anon', 'public.hevy_pinned_notes', 'SELECT') and not has_table_privilege('anon', 'public.hevy_pinned_notes', 'INSERT'),
            'N3 a signed-out caller gets nothing');
select t_ok(has_table_privilege('service_role', 'public.hevy_pinned_notes', 'INSERT') and has_table_privilege('service_role', 'public.hevy_pinned_notes', 'UPDATE')
        and has_table_privilege('service_role', 'public.hevy_pinned_notes', 'DELETE') and has_table_privilege('service_role', 'public.hevy_pinned_notes', 'SELECT'),
            'N3 the service role (the Hevy syncs) writes');
select t_ok((select count(*) from pg_trigger where tgrelid = 'public.hevy_pinned_notes'::regclass and not tgisinternal) = 0,
            'N3 no trigger (no trg_audit: bulk-synced)');
select t_ok(exists (select 1 from pg_indexes where tablename = 'hevy_pinned_notes' and indexname = 'hevy_pinned_notes_template_idx'),
            'N3 an index on (user_id, exercise_template_id), the popup''s read');

set role service_role;
do $$
begin
  insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content, hevy_created_at) values
    ('00000000-0000-0000-0000-000000000001', '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5e', '79D0BB3A', E'Elbows tucked,\n  pause on the chest. Æøå — 2 s ', '2026-08-14 12:00+00'),
    ('00000000-0000-0000-0000-000000000001', '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5f', '79D0BB3A', 'Feet flat', '2026-09-01 12:00+00'),
    ('00000000-0000-0000-0000-000000000002', '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5e', '79D0BB3A', 'Another account''s note', null);
  perform t_ok((select content from public.hevy_pinned_notes where user_id = '00000000-0000-0000-0000-000000000001' and id = '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5e')
               = E'Elbows tucked,\n  pause on the chest. Æøå — 2 s ', 'N3 a note is stored as typed: line breaks, spaces and letters kept');
  perform t_ok((select count(*) from public.hevy_pinned_notes where id = '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5e') = 2,
               'N3 two accounts can hold a note with the same id (the key is the account and the id)');
  -- The same note again with new words: the sync's upsert.
  insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content) values
    ('00000000-0000-0000-0000-000000000001', '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5f', '79D0BB3A', 'Feet flat, heels down')
  on conflict (user_id, id) do update set content = excluded.content, synced_at = now();
  perform t_ok((select content from public.hevy_pinned_notes where user_id = '00000000-0000-0000-0000-000000000001' and id = '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5f') = 'Feet flat, heels down',
               'N3 a note edited in Hevy is replaced by the next sync');
  begin
    insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content) values ('00000000-0000-0000-0000-000000000001', 'n-empty', '79D0BB3A', E'  \n ');
    perform t_ok(false, 'N3 a note of only spaces is refused');
  exception when check_violation then perform t_ok(true, 'N3 a note of only spaces is refused'); end;
  begin
    insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content) values ('00000000-0000-0000-0000-000000000001', 'n-long', '79D0BB3A', repeat('a', 10001));
    perform t_ok(false, 'N3 a note over Hevy''s 10,000 characters is refused');
  exception when check_violation then perform t_ok(true, 'N3 a note over Hevy''s 10,000 characters is refused'); end;
  insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content) values ('00000000-0000-0000-0000-000000000001', 'n-max', '79D0BB3A', repeat('å', 10000));
  perform t_ok(true, 'N3 one of exactly 10,000 characters is kept (characters, not bytes)');
  delete from public.hevy_pinned_notes where id = 'n-max';
  begin
    insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content) values ('00000000-0000-0000-0000-000000000001', 'a/b', '79D0BB3A', 'x');
    perform t_ok(false, 'N3 an id that is not an id is refused');
  exception when check_violation then perform t_ok(true, 'N3 an id that is not an id is refused'); end;
  begin
    insert into public.hevy_pinned_notes (user_id, id, exercise_template_id, content) values ('00000000-0000-0000-0000-000000000001', 'n-x', '../workouts', 'x');
    perform t_ok(false, 'N3 an exercise id that is not an id is refused');
  exception when check_violation then perform t_ok(true, 'N3 an exercise id that is not an id is refused'); end;
end $$;
reset role;

set role authenticated;
do $$
begin
  perform t_ok((select count(*) from public.hevy_pinned_notes) = 2 and not exists (select 1 from public.hevy_pinned_notes where content like 'Another%'),
               'N3 the app reads its own notes and never another account''s');
  begin
    insert into public.hevy_pinned_notes (id, exercise_template_id, content) values ('n-browser', '79D0BB3A', 'typed in the browser');
    perform t_ok(false, 'N3 the browser cannot add a note');
  exception when insufficient_privilege then perform t_ok(true, 'N3 the browser cannot add a note'); end;
  begin
    update public.hevy_pinned_notes set content = 'changed';
    perform t_ok(false, 'N3 …or change one');
  exception when insufficient_privilege then perform t_ok(true, 'N3 …or change one'); end;
  begin
    delete from public.hevy_pinned_notes;
    perform t_ok(false, 'N3 …or delete one');
  exception when insufficient_privilege then perform t_ok(true, 'N3 …or delete one'); end;
end $$;
reset role;
-- An account that is not on the owner lock's list sees nothing.
set test.uid = '00000000-0000-0000-0000-000000000003';
set role authenticated;
select t_ok((select count(*) from public.hevy_pinned_notes) = 0 and (select count(*) from public.hevy_workouts) = 0,
            'N3 an account outside the owner lock reads no note and no workout');
reset role;
reset test.uid;
-- A note deleted in Hevy: the sync deletes the stored row.
set role service_role;
delete from public.hevy_pinned_notes where user_id = '00000000-0000-0000-0000-000000000001' and id = '7c0e5c8e-4c2f-4a59-9b0e-0f6c2a3b4d5f';
reset role;
select t_ok((select count(*) from public.hevy_pinned_notes where user_id = '00000000-0000-0000-0000-000000000001') = 1, 'N3 a note deleted in Hevy is deleted here by the sync');

-- ── 4. Progress pictures ───────────────────────────────────────────────────
select t_ok((select relrowsecurity from pg_class where oid = 'public.hevy_progress_pictures'::regclass), 'P4 row level security is on');
select t_ok((select count(*) from pg_policies where tablename = 'hevy_progress_pictures') = 1
        and exists (select 1 from pg_policies where tablename = 'hevy_progress_pictures' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'P4 its only policy is the owner lock: no policy lets the browser in');
select t_ok(not has_table_privilege('authenticated', 'public.hevy_progress_pictures', 'SELECT')
        and not has_table_privilege('authenticated', 'public.hevy_progress_pictures', 'INSERT')
        and not has_table_privilege('authenticated', 'public.hevy_progress_pictures', 'UPDATE')
        and not has_table_privilege('authenticated', 'public.hevy_progress_pictures', 'DELETE')
        and not has_any_column_privilege('authenticated', 'public.hevy_progress_pictures', 'SELECT'),
            'P4 the browser has no right at all on it, not on one column (Supabase''s default grant taken back)');
select t_ok(not has_table_privilege('anon', 'public.hevy_progress_pictures', 'SELECT')
        and not has_any_column_privilege('anon', 'public.hevy_progress_pictures', 'SELECT'), 'P4 nor has a visitor');
select t_ok(has_table_privilege('service_role', 'public.hevy_progress_pictures', 'SELECT') and has_table_privilege('service_role', 'public.hevy_progress_pictures', 'INSERT')
        and has_table_privilege('service_role', 'public.hevy_progress_pictures', 'UPDATE') and has_table_privilege('service_role', 'public.hevy_progress_pictures', 'DELETE'),
            'P4 the service role (the Hevy syncs and hevy-api) reads and writes');
select t_ok((select count(*) from pg_trigger where tgrelid = 'public.hevy_progress_pictures'::regclass and not tgisinternal) = 0,
            'P4 no trigger: nothing copies an address into the activity log');
select t_ok(exists (select 1 from information_schema.columns where table_name = 'hevy_body_measurements' and column_name = 'has_picture'
                     and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false'),
            'P4 hevy_body_measurements.has_picture: a not-null boolean, false by default');
select t_ok((select count(*) from public.hevy_body_measurements) = 3
        and not exists (select 1 from public.hevy_body_measurements t join public.t_before_measurements b on b.k = t.id
                         where to_jsonb(t) - 'has_picture' is distinct from b.v or t.has_picture),
            'P4 the stored measurements are untouched, none marked');
select t_ok(not exists (select 1 from information_schema.columns where table_name = 'hevy_body_measurements' and column_name ilike '%url%'),
            'P4 no address column on the table the browser reads');

set role service_role;
do $$
begin
  insert into public.hevy_progress_pictures (user_id, date, picture_url) values
    ('00000000-0000-0000-0000-000000000001', '2026-12-15', 'https://d2l9nsnmtah87f.cloudfront.net/profile-images/olanordmann-1.jpg'),
    ('00000000-0000-0000-0000-000000000002', '2026-12-15', 'https://d2l9nsnmtah87f.cloudfront.net/profile-images/karinordmann-1.jpg');
  update public.hevy_body_measurements set has_picture = true where date = '2026-12-15';
  perform t_ok((select count(*) from public.hevy_progress_pictures) = 2, 'P4 a sync stores a day''s picture, per account');
  insert into public.hevy_progress_pictures (user_id, date, picture_url) values
    ('00000000-0000-0000-0000-000000000001', '2026-12-15', 'https://d2l9nsnmtah87f.cloudfront.net/profile-images/olanordmann-2.jpg')
  on conflict (user_id, date) do update set picture_url = excluded.picture_url, synced_at = now();
  perform t_ok((select picture_url like '%olanordmann-2.jpg' from public.hevy_progress_pictures where user_id = '00000000-0000-0000-0000-000000000001'),
               'P4 a picture replaced in Hevy replaces the stored one (one per day)');
  begin
    insert into public.hevy_progress_pictures (user_id, date, picture_url) values ('00000000-0000-0000-0000-000000000001', '2026-12-01', 'https://evil.example/a.jpg');
    perform t_ok(false, 'P4 an address on another host is refused, from the service role too');
  exception when check_violation then perform t_ok(true, 'P4 an address on another host is refused, from the service role too'); end;
  begin
    insert into public.hevy_progress_pictures (user_id, date, picture_url) values ('00000000-0000-0000-0000-000000000001', '2026-12-01', null);
    perform t_ok(false, 'P4 a row without an address is refused');
  exception when not_null_violation then perform t_ok(true, 'P4 a row without an address is refused'); end;
end $$;
reset role;

-- The browser, as the owner: every door to an address is shut.
set role authenticated;
do $$
declare
  v jsonb;
begin
  begin
    perform 1 from public.hevy_progress_pictures;
    perform t_ok(false, 'P4 the browser cannot read the table');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_progress_pictures%', 'P4 the browser cannot read the table'); end;
  begin
    perform count(*) from public.hevy_progress_pictures;
    perform t_ok(false, 'P4 …not even count its rows');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_progress_pictures%', 'P4 …not even count its rows'); end;
  begin
    insert into public.hevy_progress_pictures (date, picture_url) values ('2026-12-01', 'https://d2l9nsnmtah87f.cloudfront.net/a.jpg');
    perform t_ok(false, 'P4 the browser cannot write it');
  exception when insufficient_privilege then perform t_ok(true, 'P4 the browser cannot write it'); end;
  begin
    delete from public.hevy_progress_pictures;
    perform t_ok(false, 'P4 …or delete from it');
  exception when insufficient_privilege then perform t_ok(true, 'P4 …or delete from it'); end;
  perform t_ok((select count(*) from public.hevy_body_measurements where has_picture) = 1
           and (select date from public.hevy_body_measurements where has_picture) = date '2026-12-15',
               'P4 the browser sees only which of its own days has a picture');

  -- The assistant's read query (ask_database → ai_run_read_query, 185/189) runs with these same rights.
  begin
    v := public.ai_run_read_query('select * from hevy_progress_pictures');
    perform t_ok(false, 'P4 the assistant''s read query cannot read the table');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_progress_pictures%', 'P4 the assistant''s read query cannot read the table'); end;
  begin
    v := public.ai_run_read_query('select m.date, p.picture_url from hevy_body_measurements m join hevy_progress_pictures p on p.date = m.date');
    perform t_ok(false, 'P4 …nor through a join');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_progress_pictures%', 'P4 …nor through a join'); end;
  begin
    v := public.ai_run_read_query('select to_jsonb(p) from hevy_progress_pictures p');
    perform t_ok(false, 'P4 …nor as a whole row');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_progress_pictures%', 'P4 …nor as a whole row'); end;
  v := public.ai_run_read_query('select * from hevy_body_measurements order by date');
  perform t_ok(jsonb_array_length(v) = 2 and v::text not ilike '%cloudfront%' and v::text not ilike '%http%' and v -> 1 ->> 'has_picture' = 'true',
               'P4 what the assistant can read of a measurement holds no address — only that the day has a picture');
end $$;
reset role;

-- A picture removed in Hevy: the sync deletes the row and clears the mark.
set role service_role;
delete from public.hevy_progress_pictures where user_id = '00000000-0000-0000-0000-000000000001' and date = '2026-12-15';
update public.hevy_body_measurements set has_picture = false where user_id = '00000000-0000-0000-0000-000000000001' and date = '2026-12-15';
reset role;
select t_ok(not exists (select 1 from public.hevy_progress_pictures where user_id = '00000000-0000-0000-0000-000000000001')
        and not exists (select 1 from public.hevy_body_measurements where user_id = '00000000-0000-0000-0000-000000000001' and has_picture),
            'P4 a picture removed in Hevy is deleted here by the sync');

-- Deleting an account takes its notes and pictures with it.
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select t_ok(not exists (select 1 from public.hevy_progress_pictures where user_id = '00000000-0000-0000-0000-000000000002')
        and not exists (select 1 from public.hevy_pinned_notes where user_id = '00000000-0000-0000-0000-000000000002'),
            'D5 deleting an account deletes its notes and its pictures');
