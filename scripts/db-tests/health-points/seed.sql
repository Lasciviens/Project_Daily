-- Made-up health points for migration 245 (scripts/verify-db-health-points.mjs), beside the real table's migrations.
-- User 2 has rows of the same metrics on the same days as the owner, so a leak would show.
grant usage on schema public, auth to anon;
grant execute on function auth.uid() to anon;
select setseed(0.245);

-- An hourly metric with re-deliveries: the closed hour, the same instant again under another source, a part-hour.
insert into public.health_metrics (user_id, metric_name, date, unit, source, value, recorded_at)
select u.id, m.name, (t.at at time zone 'Europe/Oslo')::date, m.unit, s.source, jsonb_build_object('qty', random() * 300), t.at + s.off
from (values ('00000000-0000-0000-0000-000000000001'::uuid), ('00000000-0000-0000-0000-000000000002')) u(id),
     (values ('step_count', 'count'), ('active_energy', 'kJ')) m(name, unit),
     generate_series('2026-03-01T00:00Z'::timestamptz, '2026-06-30T23:00Z', '1 hour') t(at),
     (values ('Ola''s Apple Watch|Ola''s iPhone', '0'::interval), ('Ola''s Apple Watch', '0'), ('Ola''s Apple Watch', '39 min 34 s')) s(source, off);

-- Shapes the app reads defensively: no unit, an empty source, text and null for a number, a bare value, a list, a
-- fraction of a second, letters outside ASCII, and one instant under many sources (ties settled by id).
insert into public.health_metrics (user_id, metric_name, date, unit, source, value, recorded_at) values
  ('00000000-0000-0000-0000-000000000001', 'odd', '2026-06-01', null, '', '{"qty": "12"}', '2026-06-01T06:00:00.123456Z'),
  ('00000000-0000-0000-0000-000000000001', 'odd', '2026-06-01', 'mg "x"', 'Vekt på badet, 2. etasje', '{"qty": null}', '2026-06-01T06:00:00Z'),
  ('00000000-0000-0000-0000-000000000001', 'odd', '2026-06-02', null, 'manual', '7', '2026-06-02T06:00:00Z'),
  ('00000000-0000-0000-0000-000000000001', 'odd', '2026-06-02', 'æøå', 'manual', '[1, {"a": "b"}]', '2026-06-02T07:00:00Z'),
  ('00000000-0000-0000-0000-000000000001', 'odd', '2026-06-02', '', 'manual', 'null', '2026-06-02T08:00:00Z'),
  ('00000000-0000-0000-0000-000000000001', 'odd', '2026-06-03', 'kg', 'manual', '{"qty": 80.10000000000001, "note": "veid på nytt"}', '2026-06-01T01:00:00Z');
insert into public.health_metrics (user_id, metric_name, date, unit, source, value, recorded_at)
select '00000000-0000-0000-0000-000000000001', 'ties', '2026-06-05', case when n % 3 = 0 then null else 'u' || n % 2 end, 'source ' || n,
       jsonb_build_object('Min', 50 + n, 'Avg', 60.5 + n, 'Max', 90 + n), '2026-06-05T06:00:00Z'
from generate_series(1, 300) n;

-- One point a minute for the size bound: 100,001 of them.
insert into public.health_metrics (user_id, metric_name, date, unit, source, value, recorded_at)
select '00000000-0000-0000-0000-000000000001', 'dense', (t.at at time zone 'UTC')::date, 'count/min', 'w', '{"Avg": 60}', t.at
from generate_series('2026-01-01T00:00Z'::timestamptz, '2026-01-01T00:00Z'::timestamptz + interval '100000 minutes', '1 minute') t(at);
analyze public.health_metrics;
