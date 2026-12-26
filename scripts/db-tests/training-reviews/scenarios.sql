-- Migration 250 (the training review every 8 weeks): what a row may hold, the outcome written later, audited and
-- undoable from Developer → Activity, closed to other accounts by row level security and the owner lock, nothing for
-- anon. Setup and checks run as the superuser; writes run as `authenticated`, like the app. Caller: test.uid unset = the
-- owner (…01), …02 another allowed account, …03 an account the owner lock doesn't let in. Made-up data only.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
grant execute on function public.t_ok(boolean, text) to authenticated, anon;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_err(text) to authenticated, anon;
-- One review with some fields replaced: '' when the database takes it (and it is put back), else the error's code.
create or replace function public.t_review(p jsonb) returns text language plpgsql as $$
declare v jsonb := '{"from_date":"2026-11-02","to_date":"2026-12-27","sessions_done":31,"sessions_planned":32,"decision":"accepted","check_on":"2027-01-25",
  "change":{"kind":"rest","exercise_template_id":"A1B2C306","routine_id":"r-1","exercise":"Bent Over Row","routine":"Upper A","from":90,"to":120}}'::jsonb || p;
begin
  begin
    insert into public.training_reviews (from_date, to_date, sessions_done, sessions_planned, decision, change, check_on, outcome, outcome_at)
    values ((v->>'from_date')::date, (v->>'to_date')::date, (v->>'sessions_done')::int, (v->>'sessions_planned')::int, v->>'decision',
            nullif(v->'change', 'null'::jsonb), (v->>'check_on')::date, v->>'outcome', (v->>'outcome_at')::timestamptz);
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then return '';
            when others then return sqlstate;
  end;
end $$;
grant execute on function public.t_review(jsonb) to authenticated;
create or replace function public.t_last_tx() returns bigint language sql stable as $$
  select tx_id from public.audit_logs where table_name = 'training_reviews' order by created_at desc, tx_id desc limit 1
$$;
create or replace function public.t_undo(p_tx bigint) returns jsonb language plpgsql as $$
declare p jsonb;
begin
  p := public.app_undo_transaction(p_tx);
  if p ->> 'error' is not null then return p; end if;
  return public.app_undo_transaction(p_tx, true, p ->> 'confirm');
end $$;
grant execute on function public.t_last_tx(), public.t_undo(bigint) to authenticated;

-- ═══ 1. The table as the migration leaves it ═══════════════════════════════
select public.t_ok((select relrowsecurity from pg_class where oid = 'public.training_reviews'::regclass), 'row level security is on');
select public.t_ok((select count(*) = 2 and count(*) filter (where policyname = 'app_owner_lock') = 1 from pg_policies where tablename = 'training_reviews'),
  'two policies: the owner''s own rows and the owner lock');
select public.t_ok(exists (select 1 from pg_trigger where tgname = 'trg_audit' and tgrelid = 'public.training_reviews'::regclass), 'audited');
select public.t_ok((select bool_and(has_table_privilege(r, 'public.training_reviews', p))
                    from unnest(array['authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p), 'the app and the service role may read and write it');
select public.t_ok((select not bool_or(has_table_privilege('authenticated', 'public.training_reviews', p)) from unnest(array['truncate','references','trigger']) p),
  'the app reads and writes rows and nothing else: it can''t empty the table past row security');
select public.t_ok((select not bool_or(has_table_privilege('anon', 'public.training_reviews', p))
                    from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p), 'anon has no right on it');

-- ═══ 2. What a row may hold ════════════════════════════════════════════════
set role authenticated;
select public.t_ok(public.t_review('{}') = '', 'a change taken, with its day to check');
select public.t_ok(public.t_review('{"decision":"declined","check_on":null}') = '', 'a change not taken');
select public.t_ok(public.t_review('{"decision":"none","change":null,"check_on":null}') = '' and public.t_review('{"decision":"none","change":null}') = '',
  'nothing to decide, with or without a day to look again');
select public.t_ok(public.t_review('{"check_on":null,"change":{"kind":"drop","exercise_template_id":"A1B2C310","routine_id":"r-2","exercise":"Plank","routine":"Lower A","from":null,"to":null}}') = '',
  'an exercise dropped has nothing to check');
select public.t_ok(public.t_review('{"decision":"maybe"}') = '23514' and public.t_review('{"decision":null}') = '23502', 'another decision, or none, is refused');
select public.t_ok(public.t_review('{"change":null}') = '23514' and public.t_review('{"decision":"declined","change":null,"check_on":null}') = '23514'
                   and public.t_review('{"decision":"none","check_on":null}') = '23514', 'a decision about a change names it, and "none" names none');
select public.t_ok(public.t_review('{"change":"rest 2 min"}') = '23514' and public.t_review('{"change":[1]}') = '23514' and public.t_review('{"change":{}}') = '23514'
                   and public.t_review('{"change":{"kind":"rest"}}') = '23514'
                   and public.t_review('{"change":{"kind":"delete","exercise_template_id":"a","routine_id":"b","exercise":"c","routine":"d"}}') = '23514'
                   and public.t_review('{"change":{"kind":"rest","exercise_template_id":7,"routine_id":"b","exercise":"c","routine":"d"}}') = '23514',
  'a change of another shape or kind is refused (a missing key too: a null check would pass)');
select public.t_ok(public.t_review(jsonb_build_object('change', jsonb_build_object('kind', 'rest', 'exercise_template_id', 'a', 'routine_id', 'b', 'exercise', repeat('x', 1500), 'routine', 'd'))) = '23514',
  'a long one is refused');
select public.t_ok(public.t_review('{"sessions_done":33}') = '23514' and public.t_review('{"sessions_done":-1}') = '23514' and public.t_review('{"sessions_planned":501}') = '23514',
  'more sessions done than planned, fewer than none, or an absurd number is refused');
select public.t_ok(public.t_review('{"from_date":"2026-12-28"}') = '23514' and public.t_review('{"from_date":"2019-11-02"}') = '23514' and public.t_review('{"from_date":"2026-01-05"}') = '23514',
  'weeks the wrong way round, before 2020 or far too many are refused');
select public.t_ok(public.t_review('{"check_on":"2026-12-27"}') = '23514' and public.t_review('{"check_on":"2027-12-01"}') = '23514'
                   and public.t_review('{"decision":"declined"}') = '23514', 'a day to check is after the weeks, within reach, and never for a change not taken');
select public.t_ok(public.t_review('{"outcome":"helped","outcome_at":"2027-01-25 08:00+00"}') = '' and public.t_review('{"outcome":"not_done","outcome_at":"2027-01-25 08:00+00"}') = '' and public.t_review('{"outcome":"great","outcome_at":"2027-01-25 08:00+00"}') = '23514',
  'an outcome is one of the four');
select public.t_ok(public.t_review('{"outcome":"helped"}') = '23514' and public.t_review('{"outcome_at":"2027-01-25 08:00+00"}') = '23514'
                   and public.t_review('{"outcome":"helped","outcome_at":"2027-01-25 08:00+00","check_on":null}') = '23514'
                   and public.t_review('{"decision":"none","change":null,"outcome":"helped","outcome_at":"2027-01-25 08:00+00"}') = '23514',
  'an outcome has its time, and only a change that was to be checked has one');

-- ═══ 3. As the app writes it: Do it, the check four weeks later, and Undo ══
insert into public.training_reviews (from_date, to_date, sessions_done, sessions_planned, decision, change, check_on)
  values ('2026-11-02', '2026-12-27', 31, 32, 'accepted', '{"kind":"rest","exercise_template_id":"A1B2C306","routine_id":"r-1","exercise":"Bent Over Row","routine":"Upper A","from":90,"to":120}', '2027-01-25');
select public.t_ok((select user_id = '00000000-0000-0000-0000-000000000001' and outcome is null and created_at is not null from public.training_reviews), 'stored for the caller');
update public.training_reviews set outcome = 'helped', outcome_at = now();
do $$ begin
  perform public.t_ok((public.t_undo(public.t_last_tx()) ->> 'error') is null, 'Activity''s Undo of the outcome runs');
  perform public.t_ok((select outcome is null and outcome_at is null and decision = 'accepted' from public.training_reviews), 'Activity''s Undo opens the check again');
end $$;
create temp table t_before as select * from public.training_reviews;
delete from public.training_reviews;
select public.t_ok(not exists (select 1 from public.training_reviews), 'the app''s Undo (a delete by id) takes the review away');
do $$ begin
  perform public.t_ok((public.t_undo(public.t_last_tx()) ->> 'error') is null, 'Activity''s Undo of that delete runs');
  perform public.t_ok((select r.id = b.id and r.change = b.change and r.created_at = b.created_at from public.training_reviews r, t_before b), 'Activity''s Undo of that delete puts the same row back');
end $$;

-- ═══ 4. Another account, and the owner lock ════════════════════════════════
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
select public.t_ok((select count(*) from public.training_reviews) = 0, 'another account sees none of the owner''s reviews');
update public.training_reviews set sessions_done = 0;
delete from public.training_reviews;
select public.t_ok(public.t_err($$insert into public.training_reviews (user_id, from_date, to_date, sessions_done, sessions_planned, decision)
  values ('00000000-0000-0000-0000-000000000001', '2026-11-02', '2026-12-27', 1, 1, 'none')$$) = '42501', 'another account can''t write in the owner''s name');
insert into public.training_reviews (from_date, to_date, sessions_done, sessions_planned, decision) values ('2026-11-02', '2026-12-27', 1, 1, 'none');
select public.t_ok((select count(*) from public.training_reviews) = 1, 'another account has its own');
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
select public.t_ok((select count(*) from public.training_reviews) = 0, 'an account the owner lock doesn''t let in reads nothing');
select public.t_ok(public.t_review('{}') = '42501', 'an account the owner lock doesn''t let in can''t write');
select set_config('test.uid', '', false);
reset role;
set role anon;
select public.t_ok(public.t_err($$select count(*) from public.training_reviews$$) = '42501', 'anon reading it is refused');
reset role;
select public.t_ok((select count(*) = 1 and max(sessions_done) = 31 from public.training_reviews where user_id = '00000000-0000-0000-0000-000000000001'),
  'the other account''s update and delete left the owner''s review as it was');

-- ═══ 5. A deleted account ══════════════════════════════════════════════════
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select public.t_ok(not exists (select 1 from public.training_reviews where user_id = '00000000-0000-0000-0000-000000000002'), 'deleting an account takes its reviews with it');
