-- Before migration 220 (scripts/verify-db-icloud-import.mjs). Made-up data only (Ola Nordmann, example.com).
-- User 1 (the owner): iCloud connected (its calendar home on a partition host); one app item already in Apple
-- Calendar's Personal area; an old slot labelled 'calendar' from the Google era (no mapping: never an iPhone event).
-- User 2: another allowed account, connected to its own home. User 3: kept out by the owner lock.
insert into public.icloud_credentials (user_id, apple_id, app_password, calendar_home_url) values
  ('00000000-0000-0000-0000-000000000001', 'ola.nordmann@example.com', 'sealed:example', 'https://p42-caldav.icloud.com/1234567/calendars/'),
  ('00000000-0000-0000-0000-000000000002', 'kari.nordmann@example.com', 'sealed:example', 'https://p07-caldav.icloud.com/7654321/calendars/');
insert into public.tasks (id, user_id, title, domain, google_target, source_type, due_date) values
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Area dentist', 'personal', 'calendar', 'manual', current_date + 3),
  ('a0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Old Google meeting', 'personal', 'none', 'calendar', current_date - 3);
insert into public.time_blocks (id, user_id, date, title, start_time, duration_minutes, category, task_id, source_type, icloud_area) values
  ('b0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', current_date + 3, 'Area dentist', '09:00', 60, 'daily',
   'a0000000-0000-0000-0000-000000000001', null, 'personal'),
  ('b0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', current_date - 3, 'Old Google meeting', '10:00', 1440, 'other',
   'a0000000-0000-0000-0000-000000000002', 'calendar', null);
insert into public.calendar_prefs (user_id, prefs) values
  ('00000000-0000-0000-0000-000000000001', '{"areas": {"personal": {"name": "Lasci · Personal", "enabled": true}}}');
delete from public.icloud_outbox;
