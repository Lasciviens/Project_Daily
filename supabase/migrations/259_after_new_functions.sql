-- ═══════════════════════════════════════════════════════════════════════════
-- 259 — Three small faults of 254 and 256, found by a second look at them (owner, 29.12.2026: "Check the last changes and
-- improve and fix").
--
-- A. A warning comes back with its thing. 254's settle triggers archive the warnings of a thing that is sold, deleted or
--    moved to another day, of a subscription switched off, of an important date. When that is undone (the toast's Undo,
--    Activity's, or by hand) the warning stayed archived, and the nightly job doesn't write it again: its key exists. A
--    warranty has only the one. Now the change that makes it true again takes it out of the archive, unread as it was,
--    and it is not pushed a second time (pushed_at stays).
--    Only what a settle archived, never what the owner did: every one of these three tables is audited, and the audit row
--    of the settling change has the very moment the settle wrote as read_at (one transaction, one now()).
-- B. A done task that repeats after done, reopened: a next one the owner had CANCELLED lets go of it, so ticking it again
--    makes a new one. Until now the cancelled row kept the only place (after_done_of is unique) and the task stopped
--    coming back without a word. One that is open or done keeps its place as before (256).
-- C. app_similar_items: a find in the middle of a word counts from three letters on, as in app_search (257). "go to" had
--    offered "Category tools".
--
-- Security: every function runs as its caller with an empty search path. A changes only read_at of the row's own user's
-- notices, which the browser may write itself; B clears a link, never sets one. No new table, grant or policy.
-- Safe to re-run. No BEGIN/COMMIT: the deploy runs it as one transaction.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── A ───────────────────────────────────────────────────────────────────────

create or replace function public.deadline_unsettle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Oslo')::date;
  v_row   jsonb := to_jsonb(new);
begin
  update public.notifications n set read_at = null
   where n.user_id = new.user_id and n.link_id = new.id and n.read_at is not null and n.acted_at is null and n.due_on >= v_today
     and case tg_table_name
           when 'service_subscriptions' then n.kind = 'subscription_renews' and (v_row ->> 'active')::boolean
             and public.subscription_next_renewal((v_row ->> 'renews_on')::date, v_row ->> 'billing_cycle', n.due_on) = n.due_on
           when 'shop_items' then n.link_kind = 'shop_item' and v_row ->> 'status' = 'bought' and v_row ->> 'disposal' is null
             and ((n.kind = 'return_ends' and n.due_on = (v_row ->> 'return_by')::date)
               or (n.kind = 'warranty_ends' and n.due_on = (v_row ->> case split_part(n.dedupe_key, ':', 4) when 'extra' then 'extra_warranty_until' else 'warranty_until' end)::date))
           when 'important_dates' then n.kind = 'important_date' and jsonb_array_length(v_row -> 'remind_days') > 0
             and public.important_date_on(extract(year from n.due_on)::integer, (v_row ->> 'month')::integer, (v_row ->> 'day')::integer) = n.due_on
           else false end
     and exists (select 1 from public.audit_logs a
                  where a.user_id = n.user_id and a.created_at = n.read_at and a.table_name = tg_table_name
                    and a.row_id = new.id::text and a.operation in ('UPDATE', 'DELETE'));
  return null;
end
$$;
revoke all on function public.deadline_unsettle() from public, anon, authenticated;
comment on function public.deadline_unsettle() is
  'Takes a warning that a settle trigger (254) archived out of the archive once the row makes it true again (259).';

-- After the settle triggers (by name), so that one change is judged as a whole.
drop trigger if exists trg_service_subscriptions_unsettle on public.service_subscriptions;
create trigger trg_service_subscriptions_unsettle after insert or update of renews_on, billing_cycle, active on public.service_subscriptions
  for each row execute function public.deadline_unsettle();
drop trigger if exists trg_shop_items_unsettle on public.shop_items;
create trigger trg_shop_items_unsettle after insert or update of status, disposal, return_by, warranty_until, extra_warranty_until on public.shop_items
  for each row execute function public.deadline_unsettle();
drop trigger if exists trg_important_dates_unsettle on public.important_dates;
create trigger trg_important_dates_unsettle after insert or update of month, day, remind_days on public.important_dates
  for each row execute function public.deadline_unsettle();

-- ── B ───────────────────────────────────────────────────────────────────────

create or replace function public.tasks_after_done_let_go()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_stack text;
begin
  -- As trg_tasks_after_done: Google's bin is no untick, and Activity's Undo puts the rows back itself.
  if new.google_deleted is distinct from old.google_deleted then return null; end if;
  get diagnostics v_stack = pg_context;
  if v_stack ~ 'function (public\.)?app_undo_(transaction|steps)\(' then return null; end if;
  update public.tasks n set after_done_of = null
   where n.after_done_of = new.id and n.user_id = new.user_id and n.status = 'cancelled';
  return null;
end
$$;
revoke all on function public.tasks_after_done_let_go() from public, anon, authenticated;
drop trigger if exists trg_tasks_after_done_let_go on public.tasks;
create trigger trg_tasks_after_done_let_go
  after update of status on public.tasks
  for each row
  -- Reopened, not cancelled: a done one thrown away keeps the series as the owner ended it, also after its Undo.
  when (old.status = 'done' and new.status in ('open', 'in_progress', 'waiting') and coalesce(new.after_done_every, old.after_done_every) is not null)
  execute function public.tasks_after_done_let_go();

-- ── C ───────────────────────────────────────────────────────────────────────

create or replace function public.app_similar_items(p_text text, p_limit integer default 5)
returns table (
  task_id uuid, title text, is_open boolean, day date, domain text, category text, priority text, labels text[],
  duration_minutes integer, google_tasklist_id uuid, after_done_every integer, after_done_unit text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with asked as materialized (
    select n.q, array_agg('%' || w || '%') as somewhere, array_agg('% ' || w || '%') as begins, max(length(w)) as longest
      from (select public.search_norm(left(p_text, 200)) as q) n, unnest((string_to_array(n.q, ' '))[1:8]) w
     where char_length(n.q) >= 3 group by n.q
  ),
  -- 256's copy with one line more (`longest`): a word in the middle of another one counts from three letters on.
  -- Each different title is made comparable once, however often it was done; the fit is search_fit's own four steps, worked out
  -- here (as 257: a call of it for each of thousands of titles took seconds; the scenarios compare the two).
  titles as materialized (
    select k.title, k.key, case when k.key = a.q then 0 when starts_with(k.key, a.q) then 1 when ' ' || k.key like all (a.begins) then 2 else 3 end as fit
      from asked a cross join (select distinct t.title from public.tasks t
                                where t.user_id = (select auth.uid()) and t.status <> 'cancelled'
                                  and t.source_type <> 'training_session' and t.hevy_routine_id is null) d
           cross join lateral (select d.title, public.search_norm(d.title) as key offset 0) k
     where k.key like all (a.somewhere) and (a.longest >= 3 or ' ' || k.key like all (a.begins))
  ),
  found as (
    select distinct on (f.key) f.fit, t.*, t.status <> 'done' as still_open
      from titles f
      join public.tasks t on t.title = f.title and t.user_id = (select auth.uid()) and t.status <> 'cancelled'
                         and t.source_type <> 'training_session' and t.hevy_routine_id is null
     order by f.key, t.status <> 'done' desc, case when t.status <> 'done' then t.due_date end asc nulls last,
              t.completed_at desc nulls last, t.created_at desc, t.id
  ),
  dated as (
    select f.*, case when f.still_open then coalesce(b.date, f.due_date) else (f.completed_at at time zone 'Europe/Oslo')::date end as shown_day,
           coalesce(b.category, f.details ->> 'category') as shown_category,
           case when b.busy and b.start_time is not null then least(b.duration_minutes, 1440) end as minutes
      from found f
      left join public.time_blocks b on b.task_id = f.id and b.user_id = f.user_id
  )
  select d.id, d.title, d.still_open, d.shown_day, d.domain, d.shown_category, d.priority, d.labels, d.minutes, d.google_tasklist_id,
         d.after_done_every, d.after_done_unit
    from dated d
   order by (d.fit = 0 and d.still_open and d.after_done_every is not null) desc, d.fit,
            coalesce(d.shown_day, (d.created_at at time zone 'Europe/Oslo')::date) desc, d.title, d.id
   limit least(greatest(coalesce(p_limit, 5), 1), 10)
$$;
revoke all on function public.app_similar_items(text, integer) from public, anon, service_role;
grant execute on function public.app_similar_items(text, integer) to authenticated;
comment on function public.app_similar_items(text, integer) is
  'Earlier items of the caller that fit the words typed so far (256, 259), each title once: open, or when it was last done.';
