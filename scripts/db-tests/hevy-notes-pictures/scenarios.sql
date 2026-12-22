-- Migration 243's scenarios (Hevy's pinned notes and pictures), after 243 ran twice on the real 024, 026, 154 and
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
select t_ok((select provolatile = 'i' and proconfig @> array['search_path=""'] and not prosecdef from pg_proc where proname = 'hevy_picture_url_ok'),
            'U1 the check is immutable with an empty search_path, and not SECURITY DEFINER');
select t_ok(not has_function_privilege('anon', 'public.hevy_picture_url_ok(text)', 'EXECUTE')
        and not has_function_privilege('authenticated', 'public.hevy_picture_url_ok(text)', 'EXECUTE')
        and has_function_privilege('service_role', 'public.hevy_picture_url_ok(text)', 'EXECUTE'),
            'U1 only the service role may call it (only its writes run the check)');
select t_ok(not exists (select 1 from pg_proc where proname = 'hevy_workout_media_ok'), 'U1 no check for a browser-writable picture list exists: there is no such list');

-- ── 2. A workout's pictures ────────────────────────────────────────────────
-- What the browser reads: the kinds only.
select t_ok(exists (select 1 from information_schema.columns where table_name = 'hevy_workouts' and column_name = 'media_kinds'
                     and data_type = 'ARRAY' and udt_name = '_text' and is_nullable = 'YES'), 'M2 hevy_workouts.media_kinds is a nullable text[] column');
select t_ok((select count(*) from pg_constraint where conrelid = 'public.hevy_workouts'::regclass and conname = 'hevy_workouts_media_kinds_check') = 1,
            'M2 one check after two runs');
select t_ok(not exists (select 1 from information_schema.columns where table_name = 'hevy_workouts'
                         and (column_name ilike '%url%' or column_name = 'media' or data_type in ('json', 'jsonb'))),
            'M2 no address column — and no free-form column — on the workout row the browser reads and may insert');
select t_ok((select count(*) from public.hevy_workouts) = 2
        and not exists (select 1 from public.hevy_workouts t join public.t_before_workouts b on b.k = t.id
                         where to_jsonb(t) - 'media_kinds' is distinct from b.v or t.media_kinds is not null),
            'M2 the synced workouts are untouched (no pictures until a sync reads them)');

-- The table of addresses: service role only.
select t_ok((select relrowsecurity from pg_class where oid = 'public.hevy_workout_pictures'::regclass), 'M2 hevy_workout_pictures: row level security is on');
select t_ok((select count(*) from pg_policies where tablename = 'hevy_workout_pictures') = 1
        and exists (select 1 from pg_policies where tablename = 'hevy_workout_pictures' and policyname = 'app_owner_lock' and permissive = 'RESTRICTIVE'),
            'M2 its only policy is the owner lock: no policy lets the browser in');
select t_ok(not has_table_privilege('authenticated', 'public.hevy_workout_pictures', 'SELECT')
        and not has_table_privilege('authenticated', 'public.hevy_workout_pictures', 'INSERT')
        and not has_table_privilege('authenticated', 'public.hevy_workout_pictures', 'UPDATE')
        and not has_table_privilege('authenticated', 'public.hevy_workout_pictures', 'DELETE')
        and not has_any_column_privilege('authenticated', 'public.hevy_workout_pictures', 'SELECT'),
            'M2 the browser has no right at all on it, not on one column (Supabase''s default grant taken back)');
select t_ok(not has_table_privilege('anon', 'public.hevy_workout_pictures', 'SELECT')
        and not has_any_column_privilege('anon', 'public.hevy_workout_pictures', 'SELECT'), 'M2 nor has a visitor');
select t_ok(has_table_privilege('service_role', 'public.hevy_workout_pictures', 'SELECT') and has_table_privilege('service_role', 'public.hevy_workout_pictures', 'INSERT')
        and has_table_privilege('service_role', 'public.hevy_workout_pictures', 'UPDATE') and has_table_privilege('service_role', 'public.hevy_workout_pictures', 'DELETE'),
            'M2 the service role (the Hevy syncs and hevy-api) reads and writes');
select t_ok((select count(*) from pg_trigger where tgrelid = 'public.hevy_workout_pictures'::regclass and not tgisinternal) = 0,
            'M2 no trigger: nothing copies an address into the activity log');
select t_ok(exists (select 1 from pg_constraint where conrelid = 'public.hevy_workout_pictures'::regclass and contype = 'f'
                     and confrelid = 'public.hevy_workouts'::regclass and confdeltype = 'c'),
            'M2 a picture belongs to its workout (ON DELETE CASCADE)');

set role service_role;
do $$
begin
  -- A sync: the kinds on the row, the addresses in the table.
  update public.hevy_workouts set media_kinds = '{image,video}' where id = 'w-1';
  insert into public.hevy_workout_pictures (user_id, workout_id, index, type, picture_url) values
    ('00000000-0000-0000-0000-000000000001', 'w-1', 0, 'image', 'https://d2l9nsnmtah87f.cloudfront.net/profile-images/olanordmann-a.jpg'),
    ('00000000-0000-0000-0000-000000000001', 'w-1', 1, 'video', 'https://d2l9nsnmtah87f.cloudfront.net/workout-videos/olanordmann-b.jpg'),
    ('00000000-0000-0000-0000-000000000002', 'w-2', 0, 'image', 'https://d2l9nsnmtah87f.cloudfront.net/profile-images/karinordmann-a.jpg');
  update public.hevy_workouts set media_kinds = '{image}' where id = 'w-2';
  perform t_ok((select count(*) from public.hevy_workout_pictures where workout_id = 'w-1') = 2, 'M2 a sync stores a workout''s pictures, in order');
  begin
    insert into public.hevy_workout_pictures (user_id, workout_id, index, type, picture_url)
    values ('00000000-0000-0000-0000-000000000001', 'w-1', 2, 'image', 'https://evil.example/a.jpg');
    perform t_ok(false, 'M2 the table refuses a picture on another host, from the service role too');
  exception when check_violation then perform t_ok(true, 'M2 the table refuses a picture on another host, from the service role too'); end;
  begin
    insert into public.hevy_workout_pictures (user_id, workout_id, index, type, picture_url)
    values ('00000000-0000-0000-0000-000000000001', 'w-1', 2, 'gif', 'https://d2l9nsnmtah87f.cloudfront.net/a.jpg');
    perform t_ok(false, 'M2 …another type');
  exception when check_violation then perform t_ok(true, 'M2 …another type'); end;
  begin
    insert into public.hevy_workout_pictures (user_id, workout_id, index, type, picture_url)
    values ('00000000-0000-0000-0000-000000000001', 'w-1', 10, 'image', 'https://d2l9nsnmtah87f.cloudfront.net/a.jpg');
    perform t_ok(false, 'M2 …an eleventh picture');
  exception when check_violation then perform t_ok(true, 'M2 …an eleventh picture'); end;
  begin
    insert into public.hevy_workout_pictures (user_id, workout_id, index, type, picture_url)
    values ('00000000-0000-0000-0000-000000000001', 'w-none', 0, 'image', 'https://d2l9nsnmtah87f.cloudfront.net/a.jpg');
    perform t_ok(false, 'M2 …a picture of a workout that is not stored');
  exception when foreign_key_violation then perform t_ok(true, 'M2 …a picture of a workout that is not stored'); end;
  -- The kinds' own check.
  begin
    update public.hevy_workouts set media_kinds = '{image,gif}' where id = 'w-1';
    perform t_ok(false, 'M2 media_kinds refuses another kind');
  exception when check_violation then perform t_ok(true, 'M2 media_kinds refuses another kind'); end;
  begin
    update public.hevy_workouts set media_kinds = array['https://evil.example/a.jpg'] where id = 'w-1';
    perform t_ok(false, 'M2 …an address in place of a kind');
  exception when check_violation then perform t_ok(true, 'M2 …an address in place of a kind'); end;
  begin
    update public.hevy_workouts set media_kinds = array[null::text] where id = 'w-1';
    perform t_ok(false, 'M2 …an empty entry');
  exception when check_violation then perform t_ok(true, 'M2 …an empty entry'); end;
  begin
    update public.hevy_workouts set media_kinds = array_fill('image'::text, array[11]) where id = 'w-1';
    perform t_ok(false, 'M2 …more than 10');
  exception when check_violation then perform t_ok(true, 'M2 …more than 10'); end;
  begin
    update public.hevy_workouts set media_kinds = array[['image', 'video']] where id = 'w-1';
    perform t_ok(false, 'M2 …a list of lists');
  exception when check_violation then perform t_ok(true, 'M2 …a list of lists'); end;
  update public.hevy_workouts set media_kinds = '{}' where id = 'w-1';
  perform t_ok((select media_kinds = '{}'::text[] from public.hevy_workouts where id = 'w-1'), 'M2 an empty list is kept (pictures removed in Hevy)');
  update public.hevy_workouts set media_kinds = '{image,video}' where id = 'w-1';
end $$;
reset role;

-- The browser, as the owner: it reads the kinds, and every door to an address is shut. It may still insert a
-- workout (182, Check workouts with Hevy's Undo) — a row that cannot carry an address — and still cannot update one.
set role authenticated;
do $$
declare
  v jsonb;
begin
  perform t_ok((select media_kinds from public.hevy_workouts where id = 'w-1') = '{image,video}'::text[],
               'M2 the app reads how many pictures its own workout has, and which are video stills');
  perform t_ok(not exists (select 1 from public.hevy_workouts where id = 'w-2'), 'M2 …and never another account''s workout');
  begin
    perform 1 from public.hevy_workout_pictures;
    perform t_ok(false, 'M2 the browser cannot read the pictures table');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_workout_pictures%', 'M2 the browser cannot read the pictures table'); end;
  begin
    insert into public.hevy_workout_pictures (workout_id, index, type, picture_url) values ('w-1', 5, 'image', 'https://d2l9nsnmtah87f.cloudfront.net/a.jpg');
    perform t_ok(false, 'M2 …or write it');
  exception when insufficient_privilege then perform t_ok(true, 'M2 …or write it'); end;
  begin
    delete from public.hevy_workout_pictures;
    perform t_ok(false, 'M2 …or delete from it');
  exception when insufficient_privilege then perform t_ok(true, 'M2 …or delete from it'); end;
  begin
    insert into public.hevy_workouts (id, user_id, title, hevy_updated_at, hevy_created_at, media_kinds)
    values ('w-forged', '00000000-0000-0000-0000-000000000001', 'Forged', now(), now(), array['https://evil.example/track.gif']);
    perform t_ok(false, 'M2 a workout inserted from the browser cannot carry an address');
  exception when check_violation then perform t_ok(true, 'M2 a workout inserted from the browser cannot carry an address'); end;
  insert into public.hevy_workouts (id, user_id, title, hevy_updated_at, hevy_created_at, media_kinds)
  values ('w-back', '00000000-0000-0000-0000-000000000001', 'Put back', now(), now(), '{image}');
  perform t_ok(exists (select 1 from public.hevy_workouts where id = 'w-back' and media_kinds = '{image}'::text[]),
               'M2 a workout put back by Undo keeps its kinds (its pictures are not brought back: the popup then shows none)');
  begin
    update public.hevy_workouts set media_kinds = '{}' where id = 'w-1';
    perform t_ok(false, 'M2 the browser still cannot update a workout (182)');
  exception when insufficient_privilege then perform t_ok(true, 'M2 the browser still cannot update a workout (182)'); end;

  -- The assistant's read query (ask_database → ai_run_read_query, 185/189) runs with these same rights.
  begin
    v := public.ai_run_read_query('select * from hevy_workout_pictures');
    perform t_ok(false, 'M2 the assistant''s read query cannot read the pictures table');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_workout_pictures%', 'M2 the assistant''s read query cannot read the pictures table'); end;
  begin
    v := public.ai_run_read_query('select w.title, p.picture_url from hevy_workouts w join hevy_workout_pictures p on p.workout_id = w.id');
    perform t_ok(false, 'M2 …nor through a join');
  exception when insufficient_privilege then perform t_ok(sqlerrm ilike '%permission denied for table hevy_workout_pictures%', 'M2 …nor through a join'); end;
  begin
    v := public.ai_run_read_query('select hevy_picture_url_ok(''https://d2l9nsnmtah87f.cloudfront.net/a.jpg'')');
    perform t_ok(false, 'M2 …nor call the address check');
  exception when insufficient_privilege then perform t_ok(true, 'M2 …nor call the address check'); end;
  v := public.ai_run_read_query('select * from hevy_workouts order by id');
  perform t_ok(jsonb_array_length(v) = 2 and v::text not ilike '%cloudfront%' and v::text not ilike '%http%' and (v -> 0 -> 'media_kinds') = '["image", "video"]'::jsonb,
               'M2 what the assistant can read of a workout holds no address — only the kinds of its pictures');
end $$;
reset role;

-- A workout deleted from the browser (Check workouts with Hevy): its pictures go with it, though the browser has no
-- right on them.
set role authenticated;
delete from public.hevy_workouts where id = 'w-1';
reset role;
select t_ok(not exists (select 1 from public.hevy_workout_pictures where workout_id = 'w-1')
        and exists (select 1 from public.hevy_workout_pictures where workout_id = 'w-2'),
            'M2 a workout the browser deletes takes its pictures with it (no address is left behind), and no other workout''s');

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
        and not exists (select 1 from public.hevy_workout_pictures where user_id = '00000000-0000-0000-0000-000000000002')
        and not exists (select 1 from public.hevy_pinned_notes where user_id = '00000000-0000-0000-0000-000000000002'),
            'D5 deleting an account deletes its notes and its pictures');
