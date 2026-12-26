-- ═══════════════════════════════════════════════════════════════════════════
-- 251 — a new item is made once, however often it is sent (owner, 26.12.2026:
-- "Go 1", the lead's "Changes you make without a connection should never get
-- lost").
--
-- A quick add made without a connection waits on the device and is sent later
-- (src/shared/outbox). An answer can get lost on the way back, and then the
-- device sends the same tap again. app_save_item makes an item on every call;
-- app_save_item_once(key, item) is the same save with the tap's own id: the
-- first call saves and writes down its answer, every later one with that key
-- gets that answer and writes nothing — also when the item was deleted or
-- undone since. Only for a new item: one that names a task, a slot or a repeat
-- is refused (an edit sent twice stores the same thing twice, and needs none
-- of this).
--
-- Two calls at the same moment: the second waits (an advisory lock on the
-- account and the key, held to the end of the transaction) and then reads the
-- first one's answer. Should it ever not see it, the primary key refuses its
-- row, and its item goes with it: one transaction.
--
-- item_save_keys holds the key, the account, the answer (ids and yes/no, no
-- words of the owner) and when. The function takes away the account's rows
-- older than 60 days: a device never sends a tap older than 30
-- (shared/outbox/rules.ts, KEEP_MS). The caller's own rights are enough —
-- app_save_item runs as the caller, and its triggers tell writers apart by
-- that — so the browser may read, add and delete its own rows here. A row
-- forged by a script that holds the owner's session can make an add come to
-- nothing, or name another of the owner's own items for what follows a save
-- (its Google Tasks sync): never more than that session can do by itself. The
-- app blanks the answer's "drop" and "replace" ids (saveItemOnce), and an id
-- is a row the caller can reach already, never an address.
--
-- No trg_audit: a key is no change of the owner's. With it every quick add
-- would show a second change in Developer → Activity, and "Undo this save"
-- would take the key away with the item: the same tap, sent again, would make
-- it anew. Re-runnable: IF NOT EXISTS, the pg_policies guard, CREATE OR REPLACE.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.item_save_keys (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key        uuid not null,
  answer     jsonb not null check (jsonb_typeof(answer) = 'object' and char_length(answer::text) <= 2000),
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.item_save_keys enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'item_save_keys'
                 and policyname = 'Users manage own item save keys') then
    create policy "Users manage own item save keys" on public.item_save_keys for all
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
  end if;
end $$;
-- The sweep of old rows.
create index if not exists item_save_keys_user_created_idx on public.item_save_keys (user_id, created_at);

revoke all on public.item_save_keys from anon, authenticated;
-- Not created_at: a key dated in the future would never be swept.
grant select, delete, insert (user_id, key, answer) on public.item_save_keys to authenticated;
grant select, insert, update, delete on public.item_save_keys to service_role;

select public.owner_lock_apply('public.item_save_keys');

create or replace function public.app_save_item_once(p_key uuid, p_item jsonb, p_user uuid default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_answer jsonb;
begin
  if v_user is null then
    raise exception 'app_save_item_once: not signed in' using errcode = '28000';
  end if;
  -- The account the tap was made in: one that waited while somebody else signed in is never theirs.
  if p_user is not null and p_user <> v_user then
    raise exception 'app_save_item_once: made in another account' using errcode = '42501';
  end if;
  if p_key is null then
    raise exception 'app_save_item_once: a key is needed' using errcode = '22023';
  end if;
  if concat(p_item ->> 'taskId', p_item ->> 'blockId', p_item ->> 'scheduleBlockId') <> '' then
    raise exception 'app_save_item_once: only a new item is saved by its key' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('app_save_item_once:' || v_user::text || ':' || p_key::text, 0));
  select k.answer into v_answer from public.item_save_keys k where k.user_id = v_user and k.key = p_key;
  if found then
    return v_answer;
  end if;

  v_answer := public.app_save_item(p_item);
  insert into public.item_save_keys (user_id, key, answer) values (v_user, p_key, v_answer);
  delete from public.item_save_keys k where k.user_id = v_user and k.created_at < now() - interval '60 days';
  return v_answer;
end
$$;
revoke all on function public.app_save_item_once(uuid, jsonb, uuid) from public, anon, service_role;
grant execute on function public.app_save_item_once(uuid, jsonb, uuid) to authenticated;
comment on function public.app_save_item_once(uuid, jsonb, uuid) is
  'A new item saved once per key (251): app_save_item(p_item) and its answer kept under the caller''s key; the same key again answers the same and writes nothing; p_user, when given, must be the caller. Edit the save itself in app_save_item(jsonb).';
