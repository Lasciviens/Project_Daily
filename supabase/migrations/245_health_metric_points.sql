-- 245: one or several Apple Health metrics over a span of days, whole, in ONE answer.
--
-- The app draws its health numbers from the raw points (healthAggregate.ts is the one copy of the counting rules) and
-- downloaded them 1,000 rows a request: a half-year of steps was 5-14 requests in two rounds. This function answers
-- the same rows in the same order as that read, as one compact JSON value, so there is no row limit, no count and no
-- second round. It adds nothing up and leaves nothing out: the counting stays in the app.
--
--   { "<metric>": { "id": [...], "day": [days after p_from], "at": [...], "units": [...], "unit": [place in units],
--                   "sources": [...], "source": [place in sources], "value": [...] }, ... }
--
-- Every list of a metric is as long as its rows, ordered by recorded_at then id. A metric with no rows is left out.
-- Unpacked by src/features/health/api/metricPoints.ts.
--
-- What a caller controlling each input could do, and why it can't:
--   * p_metrics  - text compared with a column, never put into a statement (no dynamic SQL): an unknown name finds
--                  nothing. At most 40 names (the longest list the app asks is about 20).
--   * p_from/p_to - typed dates: at most 1,100 days (the app asks two years at most), finite, never null.
--   * the size   - at most 100,000 points, counted before anything is built; more is refused (54000) and the app
--                  reads page by page as before.
--   * whose rows - no account is passed in. SECURITY INVOKER: row level security and the owner lock (139) apply as they
--                  do on the table, and the caller's own id is asked for as well. anon can't call it.
--   * writes     - none: STABLE, one SELECT.
-- Additive: no table, index, policy or stored row changes. Safe to run again.

create or replace function public.health_metric_points(p_metrics text[], p_from date, p_to date)
returns json
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_max_points constant integer := 100000;
  v_user uuid := (select auth.uid());
  v_points integer;
  v_answer json;
begin
  if p_metrics is null or p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) then
    raise exception 'health_metric_points needs metrics and two dates' using errcode = '22023';
  end if;
  if cardinality(p_metrics) > 40 or p_to - p_from > 1100 then
    raise exception 'health_metric_points: more metrics or days than one answer holds' using errcode = '54000';
  end if;

  select count(*) into v_points from (
    select 1 from public.health_metrics h
    where h.user_id = v_user and h.metric_name = any (p_metrics) and h.date between p_from and p_to
    limit v_max_points + 1
  ) c;
  if v_points > v_max_points then
    raise exception 'health_metric_points: more points than one answer holds' using errcode = '54000';
  end if;

  -- One metric at a time: a plain aggregate over one ordered list keeps that order in every column.
  select json_object_agg(m.name, a.answer) into v_answer
  from (select distinct n as name from unnest(p_metrics) n where n is not null) m
  cross join lateral (
    with points as materialized (
      select h.id, h.date, h.recorded_at, h.unit, h.source, h.value
      from public.health_metrics h
      where h.user_id = v_user and h.metric_name = m.name and h.date between p_from and p_to
      order by h.recorded_at, h.id
    ),
    -- Repeated text is sent once (a missing unit is a null in `units`).
    texts as (select array_agg(distinct p.unit) as units, array_agg(distinct p.source) as sources from points p)
    select json_build_object(
      'id',      json_agg(p.id),
      'day',     json_agg(p.date - p_from),
      'at',      json_agg(p.recorded_at),
      'units',   (select t.units from texts t),
      'unit',    json_agg(array_position((select t.units from texts t), p.unit) - 1),
      'sources', (select t.sources from texts t),
      'source',  json_agg(array_position((select t.sources from texts t), p.source) - 1),
      'value',   json_agg(p.value)
    ) as answer
    from points p
    having count(*) > 0
  ) a;

  return coalesce(v_answer, '{}'::json);
end
$$;

revoke all on function public.health_metric_points(text[], date, date) from public, anon, service_role;
grant execute on function public.health_metric_points(text[], date, date) to authenticated;

comment on function public.health_metric_points(text[], date, date) is
  'The caller''s own raw health_metrics rows of some metrics over some days, in one compact answer (245). Nothing is added up here.';
