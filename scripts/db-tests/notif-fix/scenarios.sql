-- Migration 223 (push devices; a repeat dose reminder re-opens its notice; the next-day archive) after it ran twice
-- (scripts/verify-db-notif-fix.mjs), on the notification chain and 068/140's push_subscriptions with the rows of
-- before.sql, after 217's own scenarios ran on it. Setup runs as the superuser; the app's calls run as `authenticated`
-- (test.uid picks the account: unset = the owner, …02 = another allowed account, …03 = one outside the owner lock;
-- test.session = the login session the JWT carries).
create or replace function public.t_ok(c boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(c, false) then raise exception 'FAIL  %', msg; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function public.t_refused(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'written';
exception when others then
  return sqlstate;
end $$;
grant usage on schema public to anon;
grant execute on function public.t_ok(boolean, text), public.t_refused(text) to anon, authenticated;

-- ── The migration: every row has its kind, read from its user agent ──────────
select public.t_ok((select count(*) from public.push_subscriptions where device_kind = 'mobile') = 5
  and (select device_kind from public.push_subscriptions where id = 'a1000000-0000-0000-0000-000000000004') = 'desktop',
  'the stored rows got their kind: the five iPhone rows mobile, the Mac desktop');
select public.t_ok(public.push_device_kind(ua, touch) = kind and public.push_device_name(ua, touch) = name,
  format('%s → %s, "%s"', coalesce(left(ua, 40), 'no user agent'), kind, name))
  from (values
    ('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', false, 'mobile', 'iPhone'),
    ('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', false, 'mobile', 'iPhone'),
    ('Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1', false, 'mobile', 'iPad'),
    ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', true, 'mobile', 'iPad'),
    ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', false, 'desktop', 'Mac · Safari'),
    ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', false, 'desktop', 'Mac · Chrome'),
    ('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', false, 'mobile', 'Android phone · Chrome'),
    ('Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0', true, 'mobile', 'Android phone · Firefox'),
    ('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', true, 'desktop', 'Android tablet · Chrome'),
    ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', true, 'desktop', 'Windows PC · Edge'),
    ('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0', false, 'desktop', 'Linux · Firefox'),
    (null, false, 'desktop', 'Unknown device')
  ) t(ua, touch, kind, name);
set test.uid = 'none';
update public.push_subscriptions set device_kind = 'mobile' where id = 'a1000000-0000-0000-0000-000000000004';
reset test.uid;
select public.t_ok((select device_kind from public.push_subscriptions where id = 'a1000000-0000-0000-0000-000000000004') = 'desktop',
  'no writer sets the kind: a write of "mobile" on the Mac is read again from its user agent');
select public.t_ok(exists (select 1 from pg_constraint where conname = 'push_subscriptions_device_kind_check'
                            and pg_get_constraintdef(oid) like '%mobile%desktop%'),
  'the kind is one of two words (a check)');

-- ── Push only to mobile; the three pushes came from three live rows ─────────
select public.t_ok((select array_agg(id order by id) from public.push_live_subscriptions('00000000-0000-0000-0000-000000000001'))
  = array['a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000003']::uuid[],
  'before the app''s first save on 223: the iPhone''s three endpoints of one login are live (the three pushes); not the Mac (desktop), not the ended login');

-- ── One subscription per install ─────────────────────────────────────────────
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.t_ok(public.push_subscription_save('d1000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QCURRENT',
  repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1') = 'saved',
  'the iPhone''s start saves its subscription with its install id');
reset test.session;
reset role;
select public.t_ok((select device_id from public.push_subscriptions where id = 'a1000000-0000-0000-0000-000000000003') = 'd1000000-0000-0000-0000-000000000001'
  and not exists (select 1 from public.push_subscriptions where id in ('a1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002')),
  'the same install: its current row got the install id, and the two older endpoints its login saved are gone');
select public.t_ok(exists (select 1 from public.push_subscriptions where id = 'a1000000-0000-0000-0000-000000000005')
  and exists (select 1 from public.push_subscriptions where id = 'a1000000-0000-0000-0000-000000000004'),
  'a row of another login (the ended one) and the Mac''s row stay');
select public.t_ok((select array_agg(id) from public.push_live_subscriptions('00000000-0000-0000-0000-000000000001'))
  = array['a1000000-0000-0000-0000-000000000003']::uuid[], 'one send, one push: only the current iPhone row is live');

set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.push_subscription_save('d1000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QROTATED',
  repeat('C', 87), repeat('b', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1');
reset test.session;
reset role;
select public.t_ok((select count(*) from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000001') = 1
  and exists (select 1 from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000001'
               and endpoint = 'https://web.push.apple.com/QROTATED' and p256dh = repeat('C', 87)),
  'the browser replaced its endpoint: the install keeps one row, the new one');
select public.t_ok((select session_id = '5e000000-0000-0000-0000-000000000001' and last_seen_at > now() - interval '1 minute'
                      from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000001'),
  'the save stamps the login and the time (140''s rule)');

-- An iPad that asks for the desktop site, and the Mac.
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000005';
select public.t_ok(public.push_subscription_save('d1000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QIPAD',
  repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  true, true) = 'saved', 'the iPad turns notifications on');
set test.session = '5e000000-0000-0000-0000-000000000002';
select public.push_subscription_save('d1000000-0000-0000-0000-000000000003', 'https://fcm.googleapis.com/fcm/send/mac-chrome',
  repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
reset test.session;
reset role;
select public.t_ok((select device_kind from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002') = 'mobile'
  and (select device_kind from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000003') = 'desktop'
  and (select id from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000003') = 'a1000000-0000-0000-0000-000000000004',
  'the iPad (a Mac user agent with a touch screen) is mobile; the Mac (its row adopted by its install) is desktop');
select public.t_ok((select array_agg(endpoint order by endpoint) from public.push_live_subscriptions('00000000-0000-0000-0000-000000000001'))
  = array['https://web.push.apple.com/QIPAD', 'https://web.push.apple.com/QROTATED'],
  'push only to mobile: the iPhone and the iPad get the push; the Mac is stored, signed in and gets none');

-- What the browser hands over is checked where it enters.
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.t_ok(bool_and(public.t_refused(format($q$select public.push_subscription_save('d1000000-0000-0000-0000-000000000001', %L, repeat('B', 87), repeat('a', 22))$q$, e)) = '22023'),
  'only a browser push service''s address is saved: another host, a port, a longer host, plain http, a user part, a space, a path-less host, too long')
  from unnest(array['https://evil.example/x', 'https://web.push.apple.com:8443/x', 'https://web.push.apple.com.evil.example/x',
                    'http://web.push.apple.com/x', 'https://user@web.push.apple.com/x', 'https://web.push.apple.com/a b',
                    'https://web.push.apple.com', 'https://web.push.apple.com/' || repeat('x', 1100), 'javascript:alert(1)']) e;
select public.t_ok(public.t_refused($q$select public.push_subscription_save('d1000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QROTATED', 'not base64!', repeat('a', 22))$q$) = '22023'
  and public.t_refused($q$select public.push_subscription_save('d1000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QROTATED', repeat('B', 87), 'short')$q$) = '22023'
  and public.t_refused($q$select public.push_subscription_save(null, 'https://web.push.apple.com/QROTATED', repeat('B', 87), repeat('a', 22))$q$) = '22023'
  and public.t_refused($q$select public.push_subscription_save('not-a-uuid', 'https://web.push.apple.com/QROTATED', repeat('B', 87), repeat('a', 22))$q$) = '22P02',
  'the keys must be base64url of their size, and the install id a uuid');
select public.push_subscription_save('d1000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QROTATED', repeat('C', 87), repeat('b', 22),
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1)' || chr(10) || chr(7) || chr(27) || repeat('x', 900));
reset test.session;
reset role;
select public.t_ok((select user_agent !~ '[[:cntrl:]]' and char_length(user_agent) = 512 and device_kind = 'mobile'
                      from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000001'),
  'the user agent is kept as printable text, at most 512 characters');
set role anon;
select public.t_ok(public.t_refused($q$select public.push_subscription_save('d1000000-0000-0000-0000-000000000009', 'https://web.push.apple.com/QANON', repeat('B', 87), repeat('a', 22))$q$) = '42501'
  and public.t_refused($q$select * from public.push_devices(null)$q$) = '42501'
  and public.t_refused($q$select public.push_devices_remove(array['a1000000-0000-0000-0000-000000000004']::uuid[])$q$) = '42501',
  'signed out, nothing: no save, no list, no removal');
reset role;
set role authenticated;
set test.uid = 'none';
select public.t_ok(public.t_refused($q$select public.push_subscription_save('d1000000-0000-0000-0000-000000000009', 'https://web.push.apple.com/QNONE', repeat('B', 87), repeat('a', 22))$q$) = '28000',
  'a call with no account (no auth.uid()) is refused');
reset test.uid;
reset role;

-- ── Another account ──────────────────────────────────────────────────────────
-- Account 2 signs in on the owner's install (the install id stays across a sign-out: it names the install).
set role authenticated;
set test.uid = '00000000-0000-0000-0000-000000000002';
set test.session = '5e000000-0000-0000-0000-000000000004';
select public.push_subscription_save('d1000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QACCOUNT-TWO-NEW',
  repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1');
select public.t_ok((select count(*) from public.push_devices('d1000000-0000-0000-0000-000000000001')) = 1
  and (select bool_and(this_device) from public.push_devices('d1000000-0000-0000-0000-000000000001')),
  'account 2 lists only its own device');
select public.t_ok(public.push_devices_remove(array[(select id from public.push_devices(null) limit 1), 'a1000000-0000-0000-0000-000000000004']::uuid[])
  = array[(select s.id from public.push_subscriptions s where s.endpoint = 'https://web.push.apple.com/QACCOUNT-TWO-NEW')]::uuid[],
  'account 2 removes its own device; the owner''s Mac in the same call is not touched');
select public.t_ok(public.push_devices_restore(array[(select s.id from public.push_subscriptions s where s.endpoint = 'https://web.push.apple.com/QACCOUNT-TWO-NEW'),
                                                     'a1000000-0000-0000-0000-000000000004']::uuid[]) = 1,
  'and puts back only its own');
select public.t_ok(public.push_subscription_forget('d1000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QIPAD') = 0,
  'account 2 can''t forget the owner''s iPad by its install id or its address');
reset test.session;
reset test.uid;
reset role;
select public.t_ok((select count(*) from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000001'
                     and user_id = '00000000-0000-0000-0000-000000000001' and removed_at is null) = 1
  and exists (select 1 from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002')
  and (select removed_at from public.push_subscriptions where id = 'a1000000-0000-0000-0000-000000000004') is null
  and (select array_agg(endpoint) from public.push_subscriptions where user_id = '00000000-0000-0000-0000-000000000002')
      = array['https://web.push.apple.com/QACCOUNT-TWO-NEW'],
  'rows are per account: the owner''s row of the same install, the iPad and the Mac are untouched; account 2''s older row of its login went');
set role authenticated;
set test.uid = '00000000-0000-0000-0000-000000000003';
select public.t_ok(public.t_refused($q$select public.push_subscription_save('d1000000-0000-0000-0000-000000000007', 'https://web.push.apple.com/QOUTSIDER', repeat('B', 87), repeat('a', 22))$q$) = '42501'
  and (select count(*) from public.push_devices(null)) = 0,
  'an account outside the owner lock can''t save a subscription and lists nothing');
reset test.uid;
reset role;

-- ── The list ─────────────────────────────────────────────────────────────────
set role authenticated;
select public.t_ok((select string_agg(device_name || ' ' || device_kind || ' ' || this_device || ' ' || signed_in, ' / ' order by device_name collate "C", signed_in)
                      from public.push_devices('d1000000-0000-0000-0000-000000000001'))
  = 'Mac · Chrome desktop false true / iPad mobile false true / iPhone mobile false false / iPhone mobile true true',
  'the owner''s list: this iPhone (marked), the iPad, the Mac (desktop) and the iPhone of a login that ended (signed out)');
select public.t_ok((select this_device from public.push_devices('d1000000-0000-0000-0000-000000000001') limit 1),
  'this device comes first');
select public.t_ok((select bool_and(to_jsonb(d)::text !~ '(push\.apple\.com|googleapis|Mozilla|BBBB|CCCC|aaaa|bbbb|5e000000|d1000000)')
                      from public.push_devices('d1000000-0000-0000-0000-000000000001') d),
  'no row of the list carries an address, a key, the user agent''s text, a login or the install id');
reset role;
select public.t_ok(pg_get_function_result('public.push_devices(uuid)'::regprocedure) !~* '(endpoint|p256dh|auth|user_agent|session|device_id)',
  'the list''s columns: no endpoint, keys, user agent, login or install id');
select public.t_ok(p.prosecdef and p.proconfig @> array['search_path=""'], format('%s: SECURITY DEFINER with an empty search_path', p.oid::regprocedure))
  from pg_proc p where p.oid in ('public.push_devices(uuid)'::regprocedure, 'public.push_live_subscriptions(uuid)'::regprocedure,
                                 'public.push_session_live(uuid, uuid, timestamptz)'::regprocedure);
select public.t_ok(not p.prosecdef and p.proconfig @> array['search_path=""'], format('%s: SECURITY INVOKER with an empty search_path', p.oid::regprocedure))
  from pg_proc p where p.oid in ('public.push_subscription_save(uuid, text, text, text, text, boolean, boolean)'::regprocedure,
                                 'public.push_subscription_forget(uuid, text)'::regprocedure, 'public.push_devices_remove(uuid[])'::regprocedure,
                                 'public.push_devices_restore(uuid[])'::regprocedure);
select public.t_ok(not has_function_privilege('authenticated', 'public.push_live_subscriptions(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.push_session_live(uuid, uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.push_device_name(text, boolean)', 'execute')
  and has_function_privilege('service_role', 'public.push_live_subscriptions(uuid)', 'execute'),
  'the browser can''t read the live subscriptions or the login check; push-send (the service role) can');

-- ── Remove and Undo ──────────────────────────────────────────────────────────
create temp table t_before as
  select id, session_id, last_seen_at from public.push_subscriptions where user_id = '00000000-0000-0000-0000-000000000001';
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.t_ok(public.push_devices_remove(array['a1000000-0000-0000-0000-000000000004']::uuid[]) = array['a1000000-0000-0000-0000-000000000004']::uuid[],
  'removing the Mac answers its id');
select public.t_ok(not exists (select 1 from public.push_devices(null) where id = 'a1000000-0000-0000-0000-000000000004'),
  'a removed device leaves the list');
select public.t_ok(public.push_devices_remove(array['a1000000-0000-0000-0000-000000000004']::uuid[]) = '{}',
  'removing it again: nothing (it is gone already)');
reset test.session;
reset role;
select public.t_ok((select s.session_id = b.session_id and s.last_seen_at = b.last_seen_at
                      from public.push_subscriptions s join t_before b using (id) where s.id = 'a1000000-0000-0000-0000-000000000004'),
  'the removal keeps the Mac''s own login and time (the iPhone removed it)');

set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.push_devices_remove(array[(select id from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002')]);
reset test.session;
reset role;
select public.t_ok((select array_agg(endpoint) from public.push_live_subscriptions('00000000-0000-0000-0000-000000000001'))
  = array['https://web.push.apple.com/QROTATED'], 'a removed iPad gets no push');
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.t_ok(public.push_devices_restore(array[(select id from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002')]) = 1,
  'Undo puts the iPad back');
select public.t_ok(public.push_devices_restore(array[(select id from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002')]) = 0,
  'a second Undo finds nothing to put back');
reset test.session;
reset role;
select public.t_ok((select array_agg(endpoint order by endpoint) from public.push_live_subscriptions('00000000-0000-0000-0000-000000000001'))
  = array['https://web.push.apple.com/QIPAD', 'https://web.push.apple.com/QROTATED']
  and (select s.session_id = b.session_id and s.last_seen_at = b.last_seen_at
         from public.push_subscriptions s join t_before b using (id) where s.device_id = 'd1000000-0000-0000-0000-000000000002'),
  'after Undo the iPad gets pushes again, with its own login and time');

-- A removed install that opens the app is told; only turning notifications on there brings it back.
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000001';
select public.push_devices_remove(array[(select id from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002')]);
set test.session = '5e000000-0000-0000-0000-000000000005';
select public.t_ok(public.push_subscription_save('d1000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QIPAD', repeat('B', 87), repeat('a', 22),
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', true, false) = 'removed'
  and public.push_subscription_save('d1000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QIPAD-NEW', repeat('B', 87), repeat('a', 22),
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', true, false) = 'removed',
  'the removed iPad''s next start is answered "removed" (by its address, or by its install id with a new address)');
reset test.session;
reset role;
select public.t_ok((select count(*) from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002') = 1
  and (select removed_at is not null and endpoint = 'https://web.push.apple.com/QIPAD' from public.push_subscriptions
        where device_id = 'd1000000-0000-0000-0000-000000000002'),
  'and nothing was written: the iPad stays removed');
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000005';
select public.t_ok(public.push_subscription_save('d1000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QIPAD-NEW', repeat('B', 87), repeat('a', 22),
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', true, true) = 'saved',
  'turning notifications on there saves it again');
reset test.session;
reset role;
select public.t_ok((select count(*) from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002') = 1
  and (select removed_at is null and endpoint = 'https://web.push.apple.com/QIPAD-NEW' from public.push_subscriptions
        where device_id = 'd1000000-0000-0000-0000-000000000002')
  and 'https://web.push.apple.com/QIPAD-NEW' = any (select endpoint from public.push_live_subscriptions('00000000-0000-0000-0000-000000000001')),
  'one row for the iPad, live again');
set role authenticated;
set test.session = '5e000000-0000-0000-0000-000000000005';
select public.t_ok(public.push_subscription_forget('d1000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QIPAD-NEW') = 1,
  'turning notifications off on the iPad forgets its row…');
reset test.session;
reset role;
select public.t_ok(not exists (select 1 from public.push_subscriptions where device_id = 'd1000000-0000-0000-0000-000000000002'), '…and it is gone');

-- ── D. A repeat dose reminder re-opens its notice ────────────────────────────
-- "Today" is 09.12.2026 in Oslo; the owner's Kreatin (51…01, 217's seed) is due at 17:15.
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-09', time '17:15', timestamptz '2026-12-09 16:15+00') = 'push_now', 'the first reminder makes the notice');
set role authenticated;
update public.notifications set read_at = now(), acted_at = now()
 where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-09:1715';
reset role;
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-09', time '17:15', timestamptz '2026-12-09 16:45+00');
select public.t_ok((select count(*) = 1 and bool_and(read_at is null and acted_at is null and pushed_at = timestamptz '2026-12-09 16:45+00')
                      from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-09:1715'),
  'the owner opened it; the repeat reminder (the dose still open) makes the same notice unread again — the push and the bell agree');
insert into public.food_log_entries (user_id, date, status, supplement_schedule_id, dose_time)
values ('00000000-0000-0000-0000-000000000001', date '2026-12-09', 'eaten', '51000000-0000-0000-0000-000000000001', time '17:15');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-09', time '17:15', timestamptz '2026-12-09 17:15+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-09:1715') is not null,
  'taken: the notice is archived, and a reminder racing the take never re-opens it');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-09', time '21:00', timestamptz '2026-12-09 20:00+00');
set role authenticated;
update public.notifications set read_at = now() where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-09:2100';
insert into public.supplement_dose_state (user_id, schedule_id, dose_date, dose_time, skipped_at)
values ('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', date '2026-12-09', time '21:00', now());
reset role;
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-09', time '21:00', timestamptz '2026-12-09 20:30+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-09:2100') is not null,
  'skipped: a reminder never re-opens it');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-08', time '08:00', timestamptz '2026-12-08 07:15+00');
update public.notifications set read_at = timestamptz '2026-12-09 05:40+00'
 where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-08:0800';
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001',
  date '2026-12-08', time '08:00', timestamptz '2026-12-09 07:15+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000001:2026-12-08:0800') is not null,
  'a dose of a past day stays archived (the next-day archive is final)');
select public.t_ok(public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002',
  date '2026-12-09', time '17:15', timestamptz '2026-12-09 16:45+00') is null
  and not exists (select 1 from public.notifications where dedupe_key like 'supplement_due:51000000-0000-0000-0000-000000000002:%'),
  'another account''s schedule makes and re-opens nothing');

-- ── E. The next-day archive ──────────────────────────────────────────────────
insert into public.supplement_schedules (id, user_id, title, dose_amount, dose_unit)
values ('51000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Magnesium', 200, 'mg');
-- Now (the default): yesterday's and today's, both pushed by the reminder; In app: never pushed.
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', date '2026-12-10', time '08:00', timestamptz '2026-12-10 07:15+00');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', date '2026-12-11', time '08:00', timestamptz '2026-12-11 05:15+00');
insert into public.notification_prefs (user_id, kind, channel) values ('00000000-0000-0000-0000-000000000001', 'supplement_due', 'in_app');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', date '2026-12-10', time '13:00', timestamptz '2026-12-10 12:15+00');
select public.notify_row('00000000-0000-0000-0000-000000000001', 'sign_in_failed', null, null, 'trakt', null, 'sign_in_failed:trakt:2026-12-10');
create temp table t_others as select id from public.notifications where read_at is null and kind <> 'supplement_due';
create temp table t_doses as select count(*) as n from public.notifications where kind = 'supplement_due';

select public.notifications_daily(timestamptz '2026-12-11 05:40+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-10:0800') = timestamptz '2026-12-11 05:40+00'
  and (select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-10:1300') = timestamptz '2026-12-11 05:40+00',
  'the nightly job archives yesterday''s unread dose notices (one the reminder pushed; one In app)');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-11:0800') is null,
  'today''s dose notice stays unread');
select public.t_ok((select count(*) from public.notifications where kind = 'supplement_due') = (select n from t_doses)
  and not exists (select 1 from public.notifications n join t_others o using (id) where n.read_at is not null),
  'archived, never deleted; no other kind is archived');

-- Morning: one still waiting for the morning push, one whose push window passed.
update public.notification_prefs set channel = 'push_morning' where kind = 'supplement_due';
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', date '2026-12-11', time '18:00', timestamptz '2026-12-11 17:15+00');
select public.notify_supplement_due('00000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', date '2026-12-02', time '18:00', timestamptz '2026-12-02 17:15+00');
update public.notifications set created_at = timestamptz '2026-12-11 17:15+00' where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-11:1800';
update public.notifications set created_at = timestamptz '2026-12-02 17:15+00' where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-02:1800';
select public.notifications_daily(timestamptz '2026-12-12 05:40+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-11:1800') is null
  and (select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-02:1800') = timestamptz '2026-12-12 05:40+00'
  and (select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-11:0800') = timestamptz '2026-12-12 05:40+00',
  'a Morning notice still waiting for this morning''s push stays for it; one whose push window passed is archived, and so is the day''s pushed one');
select public.t_ok(exists (select 1 from public.notifications_claim('00000000-0000-0000-0000-000000000001', 'push_morning', timestamptz '2026-12-12 07:00+00') c
                            where c.kind = 'supplement_due' and c.due_on = date '2026-12-11'),
  'the morning push carries it');
select public.notifications_daily(timestamptz '2026-12-13 05:40+00');
select public.t_ok((select read_at from public.notifications where dedupe_key = 'supplement_due:51000000-0000-0000-0000-000000000003:2026-12-11:1800') = timestamptz '2026-12-13 05:40+00',
  'the next night archives it');
delete from public.notification_prefs where kind = 'supplement_due';

-- ── The owner's one-off SQL for the duplicate rows already stored (the report's text, verbatim) ──
set test.uid = 'none';
delete from public.push_subscriptions;
insert into public.push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, last_seen_at, created_at) values
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/Q1', repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', '2026-12-01 08:00+00', '2026-11-01 08:00+00'),
  ('b1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/Q2', repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', '2026-12-09 07:00+00', '2026-11-20 08:00+00'),
  ('b1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/Q3', repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', '2026-12-05 08:00+00', '2026-12-01 08:00+00'),
  ('b1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'https://fcm.googleapis.com/fcm/send/m', repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36', '2026-11-01 08:00+00', '2026-10-01 08:00+00'),
  ('b1000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/Q5', repeat('B', 87), repeat('a', 22), null, '2026-11-01 08:00+00', '2026-10-01 08:00+00'),
  ('b1000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/Q6', repeat('B', 87), repeat('a', 22), null, '2026-11-02 08:00+00', '2026-10-01 08:00+00'),
  ('b1000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/Q7', repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', '2026-11-01 08:00+00', '2026-10-01 08:00+00');
reset test.uid;
select public.t_ok((select array_agg(s.id order by s.id)
    from public.push_subscriptions s
   where exists (select 1 from public.push_subscriptions newer
                  where newer.user_id = s.user_id
                    and newer.user_agent is not distinct from s.user_agent
                    and (newer.last_seen_at, newer.created_at, newer.id) > (s.last_seen_at, s.created_at, s.id)))
  = array['b1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000005']::uuid[],
  'the one-off''s check lists the older rows per account and user agent (two iPhone rows, one of two rows without a user agent)');
delete from public.push_subscriptions old
 using public.push_subscriptions newer
 where newer.user_id = old.user_id
   and newer.user_agent is not distinct from old.user_agent
   and (newer.last_seen_at, newer.created_at, newer.id) > (old.last_seen_at, old.created_at, old.id);
select public.t_ok((select array_agg(id order by id) from public.push_subscriptions)
  = array['b1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000004', 'b1000000-0000-0000-0000-000000000006',
          'b1000000-0000-0000-0000-000000000007']::uuid[],
  'the one-off keeps the newest row per account and user agent: the iPhone''s last opened, the Mac, the newer unnamed one, account 2''s own');
