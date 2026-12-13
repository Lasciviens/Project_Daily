-- ═══════════════════════════════════════════════════════════════════════════
-- 224 — "Check your day": the owner's answers to the Diary's questions
-- (owner, 11.12.2026: "if something is missing are seems faulty it should ask
-- me questions with easy, short, quick answers or if wanted detailed ones").
--
-- One row per day, check and subject: an answer that changes nothing else
-- ("Fine", "Not tracked", "Not sure") and, if the owner typed one, a note
-- (owner, 12.12.2026: "Note on the question (Recommended)") — the owner's own
-- words, saved as typed. An answer that changes data goes through that
-- feature's own action and is never stored here. A stored row silences its
-- (day, check, subject) for good.
--
-- The codes and answers are diary/diaryCheckTypes.ts's lists: change the two
-- together (verify-db-diary-checks compares them).
--
-- `subject` names what the check is about within the day — '' (the day
-- itself), a uuid (a repeat, a session's task) or uuid|HH:MM (a dose). It is
-- matched by equality only and is never the target of a write.
--
-- Audit: trg_audit (the owner's own answers, undoable from Developer →
-- Activity through the single id key). Re-runnable: IF NOT EXISTS, the
-- pg_policies guard, DROP … IF EXISTS before the triggers.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.diary_checks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day         date not null check (day >= date '2020-01-01'),
  check_code  text not null check (check_code in ('sleep_missing', 'sleep_cut', 'sleep_odd', 'work_where', 'work_times',
                                                  'training_open', 'dose_open', 'food_none')),
  subject     text not null default ''
              check (subject = '' or subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\|([01][0-9]|2[0-3]):[0-5][0-9])?$'),
  answer      text not null check (answer in ('fine', 'not_tracked', 'unknown')),
  note        text check (note is null or (char_length(note) <= 1000 and note ~ '\S')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint diary_checks_once unique (user_id, day, check_code, subject)
);
alter table public.diary_checks enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'diary_checks'
                 and policyname = 'Users manage own diary checks') then
    create policy "Users manage own diary checks" on public.diary_checks for all
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
-- The unique constraint's index (user_id, day, …) serves the app's read of a range of days.
revoke all on public.diary_checks from anon;
grant select, insert, update, delete on public.diary_checks to authenticated;
grant select, insert, update, delete on public.diary_checks to service_role;

drop trigger if exists trg_diary_checks_updated_at on public.diary_checks;
create trigger trg_diary_checks_updated_at
  before update on public.diary_checks
  for each row execute function public.update_updated_at();

drop trigger if exists trg_audit on public.diary_checks;
create trigger trg_audit
  after insert or update or delete on public.diary_checks
  for each row execute function public.log_audit();

select public.owner_lock_apply('public.diary_checks');
