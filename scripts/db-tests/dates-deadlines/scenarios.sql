-- Migration 254's scenarios (deadline warnings, important dates), run by scripts/verify-db-dates-deadlines.mjs on a database
-- built from every migration, in one transaction that is rolled back. "Now" is always an argument: 24.12.2026 05:42 UTC
-- (the job's time) unless a line says otherwise. Account 1 is the owner, 2 a second app account, 3 is outside the owner
-- lock. Made-up data only.
\set u1 '00000000-0000-0000-0000-000000000001'
\set u2 '00000000-0000-0000-0000-000000000002'
\set u3 '00000000-0000-0000-0000-000000000003'

create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAIL  %', p_name; end if;
  raise notice 'ok  %', p_name;
end $$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlstate; end $$;
create function pg_temp.at(p_day date) returns timestamptz language sql as $$ select (p_day::text || ' 05:42:00+00')::timestamptz $$;
-- The job on a day; how many notices it wrote.
create function pg_temp.run(p_day date) returns integer language sql as $$ select public.deadlines_daily(pg_temp.at(p_day)) $$;
-- An account's notices of a kind by day: "Netflix 27.12:3 unread | …" (the thing's name, its day, the mark).
create function pg_temp.told(p_kind text, p_user uuid default '00000000-0000-0000-0000-000000000001') returns text language sql as $$
  select coalesce(string_agg(coalesce(public.notification_label(n.user_id, n.kind, n.link_kind, n.link_id, n.dedupe_key), '?') || ' ' || to_char(n.due_on, 'DD.MM.YY') || ':'
           || split_part(n.dedupe_key, ':', 4) || case when n.read_at is null then '' else ' read' end, ' | ' order by n.due_on, split_part(n.dedupe_key, ':', 4), n.dedupe_key), '')
    from public.notifications n where n.user_id = p_user and n.kind = p_kind
$$;
create function pg_temp.extra(p_kind text) returns text language sql as $$
  select string_agg(coalesce(public.notification_extra(n.user_id, n.kind, n.link_id, n.dedupe_key), '-'), ' | ' order by n.due_on, n.dedupe_key)
    from public.notifications n where n.user_id = '00000000-0000-0000-0000-000000000001' and n.kind = p_kind
$$;
delete from public.notifications;

-- ════ 1. The days ════════════════════════════════════════════════════════════════════
select pg_temp.ok(public.subscription_next_renewal('2027-01-15', 'monthly', '2026-12-24') = '2027-01-15', 'a renewal ahead is the stored day');
select pg_temp.ok(public.subscription_next_renewal('2026-12-24', 'monthly', '2026-12-24') = '2026-12-24', 'one today is today');
select pg_temp.ok(public.subscription_next_renewal('2026-01-31', 'monthly', '2026-02-01') = '2026-02-28'
  and public.subscription_next_renewal('2026-01-31', 'monthly', '2026-03-01') = '2026-03-31', 'monthly from 31.01: 28.02, then 31.03 again');
select pg_temp.ok(public.subscription_next_renewal('2026-09-10', 'monthly', '2026-12-10') = '2026-12-10'
  and public.subscription_next_renewal('2026-09-10', 'monthly', '2026-12-11') = '2027-01-10', 'monthly over the year''s end');
select pg_temp.ok(public.subscription_next_renewal('2026-12-01', 'weekly', '2026-12-08') = '2026-12-08'
  and public.subscription_next_renewal('2026-12-01', 'weekly', '2026-12-09') = '2026-12-15', 'weekly');
select pg_temp.ok(public.subscription_next_renewal('2024-02-29', 'yearly', '2026-12-24') = '2027-02-28'
  and public.subscription_next_renewal('2024-02-29', 'yearly', '2027-03-01') = '2028-02-29', 'yearly from 29.02');
select pg_temp.ok(public.subscription_next_renewal('2026-01-01', 'once', '2026-12-24') is null and public.subscription_next_renewal('2026-01-01', 'free', '2026-12-24') is null
  and public.subscription_next_renewal(null, 'monthly', '2026-12-24') is null, 'none for one paid once, a free one or one with no day');
select pg_temp.ok(public.subscription_next_renewal('infinity', 'monthly', '2026-12-24') is null and public.subscription_next_renewal('-infinity', 'weekly', '2026-12-24') is null
  and public.subscription_next_renewal('0001-01-01', 'monthly', '2026-12-24') is null and public.subscription_next_renewal('9999-01-01', 'yearly', '2026-12-24') is null,
  'a day that can''t be true is no renewal, never an error');
select pg_temp.ok(public.important_date_next(2, 29, '2026-12-24') = '2027-02-28' and public.important_date_next(2, 29, '2028-01-01') = '2028-02-29'
  and public.important_date_next(2, 29, '2028-02-28') = '2028-02-29' and public.important_date_next(2, 29, '2027-02-28') = '2027-02-28', 'a 29.02 is kept on 28.02 in the other years');
select pg_temp.ok(public.important_date_next(12, 24, '2026-12-24') = '2026-12-24' and public.important_date_next(12, 23, '2026-12-24') = '2027-12-23', 'today counts, yesterday is next year');

-- ════ 2. The table ═══════════════════════════════════════════════════════════════════
create function pg_temp.add(p_cols text) returns text language sql as $$
  select pg_temp.err('insert into public.important_dates (user_id, name, month, day, year, remind_days, note) values (''00000000-0000-0000-0000-000000000001'', ' || p_cols || ')')
$$;
select pg_temp.ok(pg_temp.add('repeat(''a'', 81), 1, 1, null, ''{0}'', null') = '23514' and pg_temp.add('''   '', 1, 1, null, ''{0}'', null') = '23514', 'a name of 1 to 80 characters');
select pg_temp.ok(pg_temp.add('''A'', 4, 31, null, ''{0}'', null') = '23514' and pg_temp.add('''A'', 13, 1, null, ''{0}'', null') = '23514' and pg_temp.add('''A'', 2, 30, null, ''{0}'', null') = '23514'
  and pg_temp.add('''A'', 2, 29, 2023, ''{0}'', null') = '23514' and pg_temp.add('''A'', 2, 29, 1900, ''{0}'', null') = '23514', 'only real days: no 31.04, no 29.02.2023 or 29.02.1900');
select pg_temp.ok(pg_temp.add('''A'', 1, 1, 3000, ''{0}'', null') = '23514' and pg_temp.add('''A'', 1, 1, null, ''{2}'', null') = '23514'
  and pg_temp.add('''A'', 1, 1, null, ''{0,null}'', null') = '23514' and pg_temp.add('''A'', 1, 1, null, ''{0,0,0,0,0,0}'', null') = '23514', 'the year, and only the offered reminders');
select pg_temp.ok(pg_temp.add('''A'', 1, 1, null, ''{0}'', repeat(''a'', 501)') = '23514', 'a note of at most 500 characters');
select pg_temp.ok(pg_temp.add('''Leap'', 2, 29, 2000, ''{}'', null') is null and pg_temp.add('''Leap'', 2, 29, null, ''{0,1,3,7,14}'', null') is null, 'a 29.02 with a leap year or none, any of the reminders or none');
delete from public.important_dates;
select pg_temp.ok((select count(*) = 1 from pg_trigger where tgrelid = 'public.important_dates'::regclass and tgname = 'trg_audit')
  and not has_table_privilege('anon', 'public.important_dates', 'select'), 'audited, and closed to anon');

-- ════ 3. Subscriptions ═══════════════════════════════════════════════════════════════
insert into public.service_subscriptions (id, user_id, service, name, plan, price, currency, billing_cycle, renews_on, active) values
  ('5e510000-0000-4000-8000-000000000001', :'u1', 'netflix', null, 'Standard', 129, 'NOK', 'monthly', '2026-12-27', true),
  ('5e510000-0000-4000-8000-000000000002', :'u1', 'playstation', null, null, 719.50, 'nok', 'yearly', '2027-01-07', true),
  ('5e510000-0000-4000-8000-000000000003', :'u1', 'cloud', 'Cloud storage', null, null, 'NOK', 'monthly', '2026-10-26', true),
  ('5e510000-0000-4000-8000-000000000004', :'u1', 'off', null, null, 10, 'NOK', 'monthly', '2026-12-25', false),
  ('5e510000-0000-4000-8000-000000000005', :'u1', 'lifetime', null, null, 10, 'NOK', 'once', '2026-12-25', true),
  ('5e510000-0000-4000-8000-000000000006', :'u1', 'free', null, null, null, 'NOK', 'free', '2026-12-25', true),
  ('5e510000-0000-4000-8000-000000000007', :'u1', 'later', null, null, 10, 'NOK', 'monthly', '2026-12-28', true),
  ('5e510000-0000-4000-8000-000000000008', :'u1', 'forged', repeat('x', 5000), null, 'NaN', 'https://evil.example', 'weekly', 'infinity', true),
  ('5e510000-0000-4000-8000-000000000009', :'u2', 'other account', null, null, 10, 'NOK', 'monthly', '2026-12-25', true),
  ('5e510000-0000-4000-8000-000000000010', :'u3', 'not an app account', null, null, 10, 'NOK', 'monthly', '2026-12-25', true);
select pg_temp.ok(pg_temp.run('2026-12-24') = 4, 'one run writes the four that are due (three here, one on the other account)');
select pg_temp.ok(pg_temp.told('subscription_renews') = 'Cloud storage 26.12.26:3 | Netflix 27.12.26:3 | PlayStation 07.01.27:14',
  '3 days before, 14 for a yearly one, the next month worked out for one whose day has passed; none for off, once, free, later or a day that is none');
select pg_temp.ok((select renews_on from public.service_subscriptions where id = '5e510000-0000-4000-8000-000000000003') = '2026-10-26', 'the stored day is left alone');
select pg_temp.ok(pg_temp.extra('subscription_renews') = '- | Standard · 129 NOK | 719.5 NOK', 'what renews: its plan and price');
select pg_temp.ok(pg_temp.told('subscription_renews', :'u2') = 'Other account 25.12.26:3' and pg_temp.told('subscription_renews', :'u3') = '', 'each account its own; none outside the owner lock');
select pg_temp.ok(pg_temp.run('2026-12-24') = 0 and pg_temp.run('2026-12-26') = 1, 'a second run says nothing twice; two days later only the one now due');
update public.notifications set read_at = now() where user_id = :'u1' and link_id = '5e510000-0000-4000-8000-000000000001';
select pg_temp.ok(pg_temp.run('2026-12-26') = 0, 'one the owner archived is not said again');
select pg_temp.run('2027-01-04');
select pg_temp.ok(pg_temp.told('subscription_renews') like '%PlayStation 07.01.27:14 read | PlayStation 07.01.27:3%', 'the 3-day warning archives the 14-day one still unread');
-- The forged row alone, made due: its name is cut, and a price or a currency that is none is left out.
update public.service_subscriptions set renews_on = '2027-01-05' where id = '5e510000-0000-4000-8000-000000000008';
select pg_temp.ok(char_length(public.subscription_notice_name(:'u1', '5e510000-0000-4000-8000-000000000008')) = 120
  and public.notification_extra(:'u1', 'subscription_renews', '5e510000-0000-4000-8000-000000000008', 'x') is null, 'a forged row: a cut name, no price that is no number, no currency that is a link');

-- What is no longer true goes.
delete from public.notifications;
update public.service_subscriptions set renews_on = 'infinity' where id = '5e510000-0000-4000-8000-000000000008';
select pg_temp.run('2026-12-24');
update public.service_subscriptions set price = 139 where id = '5e510000-0000-4000-8000-000000000001';
select pg_temp.ok(pg_temp.told('subscription_renews') like '%Netflix 27.12.26:3 |%', 'a new price keeps the notice');
update public.service_subscriptions set renews_on = '2026-12-26' where id = '5e510000-0000-4000-8000-000000000003';
select pg_temp.ok(pg_temp.told('subscription_renews') like 'Cloud storage 26.12.26:3 |%', 'the stored day moved to the very day it counts to: still true');
update public.service_subscriptions set renews_on = '2027-01-27' where id = '5e510000-0000-4000-8000-000000000001';
update public.service_subscriptions set active = false where id = '5e510000-0000-4000-8000-000000000003';
delete from public.service_subscriptions where id = '5e510000-0000-4000-8000-000000000002';
select pg_temp.ok(pg_temp.told('subscription_renews') = 'Cloud storage 26.12.26:3 read | Netflix 27.12.26:3 read | ? 07.01.27:14 read', 'renewed, switched off and deleted: archived, never deleted');

-- ════ 4. Things ══════════════════════════════════════════════════════════════════════
create function pg_temp.thing(p_n integer, p_title text, p_return date, p_until date, p_extra date) returns void language sql as $$
  insert into public.shop_items (id, user_id, title, status, bought_at, return_by, warranty_until, extra_warranty_until)
  values (('50000000-0000-4000-8000-00000000000' || p_n)::uuid, '00000000-0000-0000-0000-000000000001', p_title, 'bought', '2026-11-01T12:00:00Z', p_return, p_until, p_extra)
$$;
select pg_temp.thing(1, 'Camera', '2026-12-27', '2031-11-01', null);
select pg_temp.thing(2, 'Kettle', '2026-12-24', '2027-01-23', '2027-01-20');
select pg_temp.thing(3, 'Lamp', '2026-12-28', '2027-01-24', null);
select pg_temp.thing(4, 'Old chair', '2026-12-23', '2026-12-23', null);
select pg_temp.thing(5, 'Sold bike', '2026-12-25', '2027-01-01', null);
update public.shop_items set disposal = 'sold', disposed_on = '2026-12-01' where id = '50000000-0000-4000-8000-000000000005';
select pg_temp.thing(6, 'Forged', 'infinity', '-infinity', null);
insert into public.shop_items (user_id, title, status) values (:'u1', 'A wish', 'wishlist');
select pg_temp.run('2026-12-24');
select pg_temp.ok(pg_temp.told('return_ends') = 'Kettle 24.12.26:0 | Camera 27.12.26:3', 'a return: 3 days before and on the last day; none 4 days ahead, passed, sold or for a day that is none');
select pg_temp.ok(pg_temp.told('warranty_ends') = 'Kettle 20.01.27:extra | Kettle 23.01.27:complaint', 'a right 30 days ahead, the extra warranty on its own; none 31 days ahead');
select pg_temp.ok(pg_temp.extra('warranty_ends') = 'extra | complaint' and (select link_kind = 'shop_item' and service is null from public.notifications where kind = 'return_ends' limit 1), 'which right, and the thing it links to');
select pg_temp.run('2026-12-27');
select pg_temp.ok(pg_temp.told('return_ends') = 'Kettle 24.12.26:0 | Camera 27.12.26:0 | Camera 27.12.26:3 read | Lamp 28.12.26:3', 'the last day''s notice archives the earlier one');
select pg_temp.ok(pg_temp.told('warranty_ends') = 'Kettle 20.01.27:extra | Kettle 23.01.27:complaint | Lamp 24.01.27:complaint', 'one warranty warning each, both of the kettle''s still unread');
update public.shop_items set title = 'Camera body' where id = '50000000-0000-4000-8000-000000000001';
select pg_temp.ok(pg_temp.told('return_ends') like '%Camera body 27.12.26:0 |%', 'a new name keeps it');
update public.shop_items set return_by = '2027-01-10' where id = '50000000-0000-4000-8000-000000000001';
update public.shop_items set extra_warranty_until = '2028-01-20' where id = '50000000-0000-4000-8000-000000000002';
select pg_temp.ok(pg_temp.told('return_ends') like '%Camera body 27.12.26:0 read |%' and pg_temp.told('warranty_ends') like 'Kettle 20.01.27:extra read | Kettle 23.01.27:complaint |%',
  'a day that moved archives its own notice only');
update public.shop_items set disposal = 'given', disposed_on = '2026-12-27' where id = '50000000-0000-4000-8000-000000000002';
delete from public.shop_items where id = '50000000-0000-4000-8000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.notifications where kind in ('return_ends', 'warranty_ends') and read_at is null), 'given away and deleted: all archived');

-- ════ 5. Important dates ═════════════════════════════════════════════════════════════
insert into public.important_dates (id, user_id, name, kind, month, day, year, remind_days, note) values
  ('da7e0000-0000-4000-8000-000000000001', :'u1', 'Ola Nordmann', 'birthday', 12, 31, 1986, '{0,7}', 'secret note'),
  ('da7e0000-0000-4000-8000-000000000002', :'u1', 'Our wedding', 'anniversary', 12, 24, 2014, '{0}', null),
  ('da7e0000-0000-4000-8000-000000000003', :'u1', 'Name day', 'other', 12, 26, null, '{}', null),
  ('da7e0000-0000-4000-8000-000000000004', :'u1', 'New year', 'other', 1, 7, null, '{14,3}', null),
  ('da7e0000-0000-4000-8000-000000000005', :'u1', 'First time', 'anniversary', 12, 25, 2026, '{1}', null);
select pg_temp.run('2026-12-24');
select pg_temp.ok(pg_temp.told('important_date') = 'Our wedding 24.12.26:0 | First time 25.12.26:1 | Ola Nordmann 31.12.26:7 | New year 07.01.27:14', 'on the chosen days before, over the year''s end; none without a reminder');
select pg_temp.ok(pg_temp.extra('important_date') = 'anniversary:12 | anniversary | birthday:40 | other', 'its kind and its years: none without a year or the first time');
select pg_temp.run('2026-12-28');
select pg_temp.ok(pg_temp.told('important_date') like '%Ola Nordmann 31.12.26:7 |%' and (select count(*) = 4 from public.notifications where kind = 'important_date'), 'nothing between two reminders');
select pg_temp.run('2026-12-31');
select pg_temp.ok(pg_temp.told('important_date') like '%Ola Nordmann 31.12.26:0 | Ola Nordmann 31.12.26:7 read |%', 'on the day itself, and the week-before one archived');
select pg_temp.run('2027-01-05');
select pg_temp.ok(pg_temp.told('important_date') like '%New year 07.01.27:14 read | New year 07.01.27:3', 'a missed night gives the current reminder, once');
update public.important_dates set note = 'another', name = 'Ola N.' where id = 'da7e0000-0000-4000-8000-000000000001';
select pg_temp.ok(pg_temp.told('important_date') like '%Ola N. 31.12.26:0 |%', 'a new name or note keeps it');
update public.important_dates set day = 30 where id = 'da7e0000-0000-4000-8000-000000000001';
update public.important_dates set remind_days = '{}' where id = 'da7e0000-0000-4000-8000-000000000004';
delete from public.important_dates where id = 'da7e0000-0000-4000-8000-000000000002';
select pg_temp.ok(pg_temp.told('important_date') like '? 24.12.26:0 read | First time%' and pg_temp.told('important_date') like '%Ola N. 31.12.26:0 read%' and pg_temp.told('important_date') like '%New year 07.01.27:3 read',
  'another day, no reminders, deleted: archived');
select pg_temp.ok(not exists (select 1 from public.notifications n where to_jsonb(n)::text like '%secret%' or to_jsonb(n)::text like '%Nordmann%'), 'a notice holds codes and ids: no name, no note');

-- ════ 6. As the app: rights ══════════════════════════════════════════════════════════
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true), set_config('request.jwt.claim.sub', :'u1', true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('test.uid', :'u1', true);
delete from public.notifications;
insert into public.important_dates (id, user_id, name, month, day) values ('da7e0000-0000-4000-8000-000000000009', :'u2', 'Not yours', 12, 31);
select public.deadlines_daily(pg_temp.at('2026-12-28'));
set local role authenticated;
select pg_temp.ok(auth.uid() = :'u1' and (select count(*) = 4 and bool_and(user_id = :'u1') from public.important_dates), 'the app reads its own dates only');
select pg_temp.ok(pg_temp.err('select public.deadlines_daily(now())') = '42501' and pg_temp.err($$select public.deadline_notice(auth.uid(), 'return_ends', 'shop_item', gen_random_uuid(), current_date, '0')$$) = '42501'
  and pg_temp.err($$insert into public.notifications (user_id, kind, dedupe_key) values (auth.uid(), 'important_date', 'important_date:x:y:0')$$) = '42501', 'it can''t run the job or write a notice');
select pg_temp.ok(pg_temp.err($$insert into public.important_dates (user_id, name, month, day) values ('00000000-0000-0000-0000-000000000002', 'Forged', 1, 1)$$) = '42501', 'nor add a date to another account');
insert into public.important_dates (name, month, day) values ('Added in the app', 12, 29);
select pg_temp.ok((select count(*) = 1 from public.important_dates where name = 'Added in the app' and user_id = :'u1' and remind_days = '{0,7}'), 'it adds its own, reminded a week before and on the day');
select pg_temp.ok((select subject || ' ' || subject_extra from public.notification_feed(p_kinds => array['important_date']) limit 1) = 'Ola N. birthday:40', 'the bell names it');
update public.important_dates set month = 6 where id = 'da7e0000-0000-4000-8000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.notifications where kind = 'important_date' and link_id = 'da7e0000-0000-4000-8000-000000000001' and read_at is null), 'the app''s own change settles its notice (the trigger runs with its rights)');
-- Delete and its Undo (144), as the app calls them. Each is a statement of its own: the next one sees what it did.
select public.app_delete_rows('important_dates', array(select id::text from public.important_dates where name = 'Added in the app')) as gone \gset
select pg_temp.ok((select count(*) = 0 from public.important_dates where name = 'Added in the app'), 'Delete takes a date away');
select public.app_restore_rows(:'gone'::jsonb, '{}'::jsonb);
select pg_temp.ok((select count(*) = 1 from public.important_dates where name = 'Added in the app' and month = 12 and day = 29 and remind_days = '{0,7}'), 'and Undo brings it back whole');
reset role;
select pg_temp.ok((select count(*) = 1 from public.notifications where user_id = :'u2' and kind = 'important_date' and read_at is null), 'and touches no other account''s');

-- ════ 7. One account's error, a flood, the defaults ══════════════════════════════════
delete from public.notifications; delete from public.important_dates; delete from public.service_subscriptions; delete from public.shop_items;
insert into public.service_subscriptions (user_id, service, billing_cycle, renews_on) select :'u1', 'flood ' || g, 'monthly', '2026-12-25' from generate_series(1, 120) g;
insert into public.important_dates (user_id, name, month, day, remind_days) values (:'u2', 'Kari', 12, 24, '{0}');
select pg_temp.ok(pg_temp.run('2026-12-24') = 51 and pg_temp.run('2026-12-24') = 50 and pg_temp.run('2026-12-24') = 20, 'at most 50 of a kind a run, the rest with the next');
delete from public.notifications;
create function pg_temp.boom() returns trigger language plpgsql as $$ begin if new.user_id = '00000000-0000-0000-0000-000000000001' then raise exception 'boom'; end if; return new; end $$;
create trigger t_boom before insert on public.notifications for each row execute function pg_temp.boom();
select pg_temp.ok(pg_temp.run('2026-12-24') = 1 and pg_temp.told('important_date', :'u2') = 'Kari 24.12.26:0', 'one account''s error stops no other''s');
select pg_temp.ok((select count(*) = 1 from public.app_error_logs where user_id = :'u1' and context ->> 'source' = 'deadlines_daily' and message not like '%boom%'), 'and is written down by its code only');
drop trigger t_boom on public.notifications;
select pg_temp.ok((select schedule = '42 5 * * *' from cron.job where jobname = 'lascis-deadlines-daily') and (select count(*) = 1 from cron.job where jobname = 'lascis-deadlines-daily'), 'one job, 05:42 UTC');
select pg_temp.ok(public.notification_channel(:'u1', 'subscription_renews') = 'push_morning' and public.notification_channel(:'u1', 'important_date') = 'push_now', 'deadlines go with the morning push, an important date at once');
insert into public.notification_morning_lines (user_id, tasks) values (:'u1', false) on conflict (user_id) do update set tasks = false;
select pg_temp.ok((select holidays from public.notification_morning_lines where user_id = :'u1'), 'the morning push''s holiday line is on until switched off');

-- ════ 8. A deleted account takes its rows along ══════════════════════════════════════
delete from auth.users where id = :'u2';
select pg_temp.ok((select count(*) = 0 from public.important_dates where user_id = :'u2') and (select count(*) = 0 from public.notifications where user_id = :'u2'), 'a deleted account takes its dates and notices along');

-- ════ 259: a warning comes back with its thing ════════════════════════════════
reset role;
delete from public.notifications;
create function pg_temp.back(p_thing text) returns text language sql as $$
  select coalesce(string_agg(n.kind || case when n.read_at is null then ' unread' else ' archived' end, ', ' order by n.kind, n.dedupe_key), '-') from public.notifications n where n.link_id = p_thing::uuid
$$;
-- The scenarios are one transaction, so one now(): what "happened" is moved back by hand, the audit row and the notice together.
create function pg_temp.earlier(p_thing text, p_ago interval) returns void language sql as $$
  update public.notifications set read_at = read_at - p_ago where link_id = p_thing::uuid and read_at is not null;
  update public.audit_logs set created_at = created_at - p_ago where row_id = p_thing and created_at = now();
$$;
insert into public.shop_items (id, user_id, title, status, bought_at, warranty_until, return_by) values ('50000000-0000-4000-8000-000000000259', :'u1', 'Camera', 'bought', '2026-12-01',
  (now() at time zone 'Europe/Oslo')::date + 20, (now() at time zone 'Europe/Oslo')::date + 2);
insert into public.service_subscriptions (id, user_id, service, billing_cycle, renews_on, active) values ('5b000000-0000-4000-8000-000000000259', :'u1', 'Netflix', 'monthly', (now() at time zone 'Europe/Oslo')::date + 2, true);
insert into public.important_dates (id, user_id, name, month, day, remind_days) select 'da7e0000-0000-4000-8000-000000000259', :'u1', 'Tante Solveig', extract(month from d), extract(day from d), '{7}'
  from (select (now() at time zone 'Europe/Oslo')::date + 7 as d) x;
select public.deadlines_daily(now());
select pg_temp.ok(pg_temp.back('50000000-0000-4000-8000-000000000259') = 'return_ends unread, warranty_ends unread' and pg_temp.back('5b000000-0000-4000-8000-000000000259') = 'subscription_renews unread'
  and pg_temp.back('da7e0000-0000-4000-8000-000000000259') = 'important_date unread', 'three things, their warnings unread');
select pg_temp.earlier(x, interval '3 days') from (values ('50000000-0000-4000-8000-000000000259'), ('5b000000-0000-4000-8000-000000000259'), ('da7e0000-0000-4000-8000-000000000259')) v(x);

update public.shop_items set disposal = 'sold', disposed_on = '2026-12-29' where id = '50000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('50000000-0000-4000-8000-000000000259') = 'return_ends archived, warranty_ends archived', 'sold: archived');
select pg_temp.earlier('50000000-0000-4000-8000-000000000259', interval '2 hours');
update public.shop_items set notes = 'a note in between' where id = '50000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('50000000-0000-4000-8000-000000000259') = 'return_ends archived, warranty_ends archived', 'another change of the sold thing brings nothing back');
update public.notifications set pushed_at = now() - interval '1 day' where link_id = '50000000-0000-4000-8000-000000000259';
update public.shop_items set disposal = null, disposed_on = null where id = '50000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('50000000-0000-4000-8000-000000000259') = 'return_ends unread, warranty_ends unread', 'the sale undone: both back, unread');
select pg_temp.ok((select bool_and(pushed_at is not null) from public.notifications where link_id = '50000000-0000-4000-8000-000000000259'), '…and not pushed again');

update public.notifications set read_at = now() - interval '5 hours' where link_id = '50000000-0000-4000-8000-000000000259' and kind = 'return_ends';
update public.shop_items set disposal = 'sold', disposed_on = '2026-12-29' where id = '50000000-0000-4000-8000-000000000259';
update public.shop_items set disposal = null, disposed_on = null where id = '50000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('50000000-0000-4000-8000-000000000259') = 'return_ends archived, warranty_ends unread', 'one the owner had archived stays archived');

update public.shop_items set disposal = 'sold', disposed_on = '2026-12-29' where id = '50000000-0000-4000-8000-000000000259';
update public.shop_items set disposal = null, disposed_on = null, warranty_until = (now() at time zone 'Europe/Oslo')::date + 25 where id = '50000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('50000000-0000-4000-8000-000000000259') = 'return_ends archived, warranty_ends archived', 'back with another day: the old day''s warning is not true and stays away');

update public.service_subscriptions set active = false where id = '5b000000-0000-4000-8000-000000000259';
select pg_temp.earlier('5b000000-0000-4000-8000-000000000259', interval '1 hour');
update public.service_subscriptions set active = true where id = '5b000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('5b000000-0000-4000-8000-000000000259') = 'subscription_renews unread', 'a subscription switched off and on');
update public.important_dates set day = case when day > 14 then 1 else 20 end where id = 'da7e0000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('da7e0000-0000-4000-8000-000000000259') = 'important_date archived', 'a date moved away');
select pg_temp.earlier('da7e0000-0000-4000-8000-000000000259', interval '1 hour');
update public.important_dates set day = extract(day from (now() at time zone 'Europe/Oslo')::date + 7) where id = 'da7e0000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('da7e0000-0000-4000-8000-000000000259') = 'important_date unread', '…and back');
-- Deleted, and put back as Undo does it: the same row again.
create temp table gone as select * from public.important_dates where id = 'da7e0000-0000-4000-8000-000000000259';
delete from public.important_dates where id = 'da7e0000-0000-4000-8000-000000000259';
select pg_temp.earlier('da7e0000-0000-4000-8000-000000000259', interval '1 minute');
select pg_temp.ok(pg_temp.back('da7e0000-0000-4000-8000-000000000259') = 'important_date archived', 'deleted: archived');
insert into public.important_dates select * from gone;
select pg_temp.ok(pg_temp.back('da7e0000-0000-4000-8000-000000000259') = 'important_date unread', 'Undo of a delete brings its warning back');
-- The browser's own change does the same with its own rights.
select set_config('request.jwt.claim.sub', :'u1', true) \g /dev/null
set local role authenticated;
update public.service_subscriptions set active = false where id = '5b000000-0000-4000-8000-000000000259';
update public.service_subscriptions set active = true where id = '5b000000-0000-4000-8000-000000000259';
select pg_temp.ok(pg_temp.back('5b000000-0000-4000-8000-000000000259') = 'subscription_renews unread', 'the app''s own Undo, with the owner''s own rights');
reset role;
