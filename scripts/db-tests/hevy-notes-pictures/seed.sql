-- What a live database has before migration 243: account 1's synced workout and two body measurements, and one of
-- account 2, written the way the syncs wrote them before 243. scenarios.sql checks 243 left them untouched.
insert into public.hevy_workouts (id, user_id, title, description, start_time, end_time, hevy_updated_at, hevy_created_at) values
  ('w-1', '00000000-0000-0000-0000-000000000001', 'Lower B', 'Felt strong', '2026-12-20 16:00+00', '2026-12-20 17:05+00', now(), now()),
  ('w-2', '00000000-0000-0000-0000-000000000002', 'Upper A', null, '2026-12-20 08:00+00', '2026-12-20 09:00+00', now(), now());
insert into public.hevy_body_measurements (user_id, date, weight_kg, waist_cm) values
  ('00000000-0000-0000-0000-000000000001', '2026-12-01', 80.5, 84),
  ('00000000-0000-0000-0000-000000000001', '2026-12-15', 80.1, 83.5),
  ('00000000-0000-0000-0000-000000000002', '2026-12-15', 70, null);
create table public.t_before_workouts as select id as k, to_jsonb(t) as v from public.hevy_workouts t;
create table public.t_before_measurements as select id as k, to_jsonb(t) as v from public.hevy_body_measurements t;
