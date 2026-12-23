-- Migration 245 (health_metric_points): whose rows, who may call it, and its bounds. The rows themselves are compared
-- with the paged read's by scripts/verify-db-health-points.mjs.
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function public.t_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end $$;
grant execute on function public.t_ok(boolean, text), public.t_err(text) to authenticated, anon, service_role;

select public.t_ok((select not p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] from pg_proc p
                    where p.oid = 'public.health_metric_points(text[],date,date)'::regprocedure),
  'it runs with the caller''s rights, reads only, and has an empty search_path');
select public.t_ok((select count(*) = 2 and bool_and(a.grantee in ('authenticated'::regrole, p.proowner))
                    from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.health_metric_points(text[],date,date)'::regprocedure),
  'only authenticated (and its owner) may run it: not public, not anon, not the service role');

set role anon;
select public.t_ok(public.t_err($$select public.health_metric_points('{step_count}', '2026-06-01', '2026-06-02')$$) = '42501', 'anon can''t call it');
reset role;
set role service_role;
select public.t_ok(public.t_err($$select public.health_metric_points('{step_count}', '2026-06-01', '2026-06-02')$$) = '42501', 'the service role can''t call it');
reset role;

-- ── Whose rows ──
set role authenticated;
create temp table mine as
  select json_array_elements_text(public.health_metric_points('{step_count,active_energy}', '2026-06-01', '2026-06-10') #> '{step_count,id}')::uuid as id;
select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false);
create temp table theirs as
  select json_array_elements_text(public.health_metric_points('{step_count,active_energy}', '2026-06-01', '2026-06-10') #> '{step_count,id}')::uuid as id;
select public.t_ok(public.health_metric_points('{odd,ties}', '2026-06-01', '2026-06-10')::text = '{}', 'a metric only the owner has is empty for the other account');
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
select public.t_ok(public.health_metric_points('{step_count}', '2026-06-01', '2026-06-10')::text = '{}', 'an account the owner lock doesn''t let in gets nothing');
select set_config('test.uid', 'none', false);
select public.t_ok(public.health_metric_points('{step_count}', '2026-06-01', '2026-06-10')::text = '{}', 'without an account there is nothing');
select set_config('test.uid', '', false);
reset role;
select public.t_ok((select count(*) = 720 and bool_and(h.user_id = '00000000-0000-0000-0000-000000000001') from mine m join public.health_metrics h using (id)),
  'the owner gets their own 720 rows and nobody else''s');
select public.t_ok((select count(*) = 720 and bool_and(h.user_id = '00000000-0000-0000-0000-000000000002') from theirs m join public.health_metrics h using (id)),
  'the other account gets their own 720 rows and nobody else''s');

-- A row filed for user 3 by the server stays shut to user 3 (the owner lock), also through the function.
insert into public.health_metrics (user_id, metric_name, date, unit, source, value, recorded_at)
values ('00000000-0000-0000-0000-000000000003', 'step_count', '2026-06-01', 'count', 'w', '{"qty": 1}', '2026-06-01T06:00:00Z');
set role authenticated;
select set_config('test.uid', '00000000-0000-0000-0000-000000000003', false);
select public.t_ok(public.health_metric_points('{step_count}', '2026-06-01', '2026-06-10')::text = '{}', 'an account outside the owner lock doesn''t get even its own rows, as on the table');
select set_config('test.uid', '', false);

-- ── Bounds and input ──
select public.t_ok(public.t_err($$select public.health_metric_points('{dense}', '2026-01-01', '2026-04-01')$$) = '54000', '100,001 points: refused, never a cut answer');
select public.t_ok(json_array_length(public.health_metric_points('{dense}', '2026-01-01', '2026-03-10') #> '{dense,id}') = 99360, '99,360 points: answered whole');
select public.t_ok(public.t_err($$select public.health_metric_points('{step_count}', '2020-01-01', '2026-01-01')$$) = '54000', 'more than 1,100 days: refused');
select public.t_ok(public.t_err($$select public.health_metric_points('{odd}', '2024-01-01', '2026-06-03')$$) is null, 'two and a half years: answered');
select public.t_ok(public.t_err($$select public.health_metric_points(array(select 'm' || n from generate_series(1, 41) n), '2026-06-01', '2026-06-02')$$) = '54000', '41 metrics: refused');
select public.t_ok(public.t_err($$select public.health_metric_points(array(select 'm' || n from generate_series(1, 40) n), '2026-06-01', '2026-06-02')$$) is null, '40 metrics: answered');
select public.t_ok(public.t_err($$select public.health_metric_points('{odd}', '-infinity', 'infinity')$$) = '22023', 'endless dates: refused');
select public.t_ok(public.t_err($$select public.health_metric_points('{odd}', null, '2026-06-02')$$) = '22023' and public.t_err($$select public.health_metric_points(null, '2026-06-01', '2026-06-02')$$) = '22023', 'a missing date or list: refused');
select public.t_ok(public.health_metric_points(array['x'' or true --', 'step_count''; select 1', null], '2026-06-01', '2026-06-10')::text = '{}', 'a name with SQL in it is only a name that finds nothing');
select public.t_ok(public.health_metric_points('{step_count}', '2026-06-10', '2026-06-01')::text = '{}' and public.health_metric_points('{}', '2026-06-01', '2026-06-10')::text = '{}', 'days the wrong way round, or no metric: nothing');
reset role;
