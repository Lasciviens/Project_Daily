-- ═══════════════════════════════════════════════════════════════════════════
-- 250 — the training review every 8 weeks (owner, 26.12.2026: "Do rest as
-- well", with the picture of it).
--
-- One row per review the owner closed: the weeks it read, the sessions done of
-- the ones planned, and what was decided — the one change taken ('accepted',
-- "Do it"), not taken ('declined', "Not now"), or nothing to decide ('none',
-- "OK"). `check_on` is the day to look again: for an accepted change the day
-- the app checks if it helped (28 days on), for 'none' a next look sooner than
-- the next block. `outcome` is what the check said, when the owner closed it
-- ('not_done': an easy week that never came).
-- Opening the screen writes nothing.
--
-- `change` is a copy for the screen: what was changed, by name and id. It is
-- only shown and compared with later workouts. It is never the target of a
-- write: a change reaches Hevy through hevy-api from the review on the screen,
-- and Undo takes back Hevy's own answer to that write. A forged row could show
-- a wrong sentence, nothing more. Its shape is reviewChange.ts's ReviewChange
-- (the app checks it again when it reads one): change the two together.
--
-- Audit: trg_audit (the owner's own decisions, undoable from Developer →
-- Activity through the single id key). No updated_at: the only change to a row
-- is its outcome, which has its own time. Re-runnable: IF NOT EXISTS, the
-- pg_policies guard, DROP … IF EXISTS before the trigger.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.training_reviews (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  from_date        date not null check (from_date >= date '2020-01-01'),
  to_date          date not null,
  sessions_done    integer not null check (sessions_done >= 0),
  sessions_planned integer not null check (sessions_planned <= 500),
  decision         text not null check (decision in ('accepted', 'declined', 'none')),
  change           jsonb,
  check_on         date,
  outcome          text check (outcome in ('helped', 'no_difference', 'worse', 'not_done')),
  outcome_at       timestamptz,
  created_at       timestamptz not null default now(),
  constraint training_reviews_weeks check (to_date - from_date between 6 and 111),
  constraint training_reviews_sessions check (sessions_done <= sessions_planned),
  constraint training_reviews_change check (change is null or coalesce(
    jsonb_typeof(change) = 'object' and char_length(change::text) <= 1500
    and change->>'kind' in ('rest', 'move', 'set', 'easy', 'drop')
    and jsonb_typeof(change->'exercise_template_id') = 'string' and jsonb_typeof(change->'routine_id') = 'string'
    and jsonb_typeof(change->'exercise') = 'string' and jsonb_typeof(change->'routine') = 'string', false)),
  constraint training_reviews_decision check ((decision = 'none') = (change is null)),
  constraint training_reviews_check_on check (check_on is null or (decision <> 'declined' and check_on - to_date between 1 and 120)),
  constraint training_reviews_outcome check ((outcome is null) = (outcome_at is null)
    and (outcome is null or (decision = 'accepted' and check_on is not null)))
);
alter table public.training_reviews enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'training_reviews'
                 and policyname = 'Users manage own training reviews') then
    create policy "Users manage own training reviews" on public.training_reviews for all
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;

-- The app reads the newest one.
create index if not exists training_reviews_user_created_idx on public.training_reviews (user_id, created_at desc);

-- `authenticated` too: Supabase's default grants also hold TRUNCATE, which row security and the audit don't see.
revoke all on public.training_reviews from anon, authenticated;
grant select, insert, update, delete on public.training_reviews to authenticated;
grant select, insert, update, delete on public.training_reviews to service_role;

drop trigger if exists trg_audit on public.training_reviews;
create trigger trg_audit
  after insert or update or delete on public.training_reviews
  for each row execute function public.log_audit();

select public.owner_lock_apply('public.training_reviews');
