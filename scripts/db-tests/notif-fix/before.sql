-- The rows migration 223 meets (run after 140's section C, before 223). The owner's iPhone holds four live rows — one
-- like the case of 09.12.2026, three identical pushes at once: an older endpoint of its current login, one saved under
-- another login that is still active, one of that login with an older iOS user agent, and the current one — plus a Mac
-- in Chrome, an older Mac row (the owner removes it from the list once 223 is there), an iPhone row of a login that ended, and another account's
-- iPhone. Written as the service role (no login stamped), with the sessions as auth.sessions holds them.
set test.uid = 'none';
insert into auth.sessions (id, user_id, not_after) values
  ('5e000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', null),                    -- the iPhone's login
  ('5e000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', null),                    -- the Mac's
  ('5e000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', now() - interval '1 day'), -- ended
  ('5e000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002', null),                    -- account 2's
  ('5e000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', null),                    -- the iPad's
  ('5e000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', null);                    -- an earlier sign-in on the iPhone, still active
insert into public.push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, session_id, last_seen_at, created_at) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QOLDER-ONE',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
   '5e000000-0000-0000-0000-000000000001', '2026-12-01 08:00+00', '2026-11-01 08:00+00'),
  ('a1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QOTHER-LOGIN',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
   '5e000000-0000-0000-0000-000000000006', '2026-12-05 08:00+00', '2026-11-20 08:00+00'),
  ('a1000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QOLDER-IOS',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
   '5e000000-0000-0000-0000-000000000006', '2026-11-10 08:00+00', '2026-10-20 08:00+00'),
  ('a1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QCURRENT',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
   '5e000000-0000-0000-0000-000000000001', '2026-12-08 08:00+00', '2026-12-01 08:00+00'),
  ('a1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'https://fcm.googleapis.com/fcm/send/mac-chrome',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
   '5e000000-0000-0000-0000-000000000002', '2026-12-08 09:00+00', '2026-11-15 08:00+00'),
  ('a1000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000001', 'https://fcm.googleapis.com/fcm/send/mac-chrome-removed',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
   '5e000000-0000-0000-0000-000000000002', '2026-11-01 09:00+00', '2026-10-15 08:00+00'),
  ('a1000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'https://web.push.apple.com/QENDED',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
   '5e000000-0000-0000-0000-000000000003', '2026-10-01 08:00+00', '2026-09-01 08:00+00'),
  ('a1000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000002', 'https://web.push.apple.com/QACCOUNT-TWO',
   repeat('B', 87), repeat('a', 22), 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
   '5e000000-0000-0000-0000-000000000004', '2026-12-08 08:00+00', '2026-12-01 08:00+00');
reset test.uid;
